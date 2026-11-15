import { cardToInt, RANKS, type Card } from "./cards";
import { categoryOf, evaluateInts } from "./evaluator";
import calibrationData from "./calibration.json";
import { HAND_CLASS_RANKING } from "./handRanks";

/**
 * Bayesian opponent model (see docs/strategy-model.md §2).
 *
 * Prior: a preflop "top X% of hands" range that depends on the action, the
 * seat, and (optionally) the player's observed tendencies.
 * Likelihood: each postflop action re-weights hands by how well they
 * connect with the board and by the bet size (big bets are polarized).
 */

export type Street = "preflop" | "flop" | "turn" | "river";
export type HistoryType = "post" | "fold" | "check" | "call" | "bet" | "raise";

/** One entry of the hand's action log (same shape as the tracker's log). */
export interface HistoryEntry {
  seat: number;
  street: Street;
  type: HistoryType;
  /** Player's street total after the action. */
  to: number;
}

/** Seats at the table, so positions can be worked out. */
export interface TableContext {
  buttonSeat: number;
  /** Seats dealt into this hand, in any order. */
  liveSeats: number[];
}

/** Session counts for one player (hands dealt, voluntarily played, raised preflop). */
export interface PlayerStat {
  seat: number;
  hands: number;
  vpip: number;
  pfr: number;
  /** Optional postflop counts: bets + raises, and calls. */
  postBets?: number;
  postCalls?: number;
  /** Optional: times the player faced a postflop bet or raise, and times they folded to it. */
  postFaced?: number;
  postFolds?: number;
}

export type PostAction = "check" | "call" | "bet" | "raise";

export interface StreetRead {
  street: Exclude<Street, "preflop">;
  action: PostAction;
  /**
   * Bet size as a fraction of the pot: for bet/raise the size they chose;
   * for call the size they faced. 0 for check.
   */
  size: number;
}

/**
 * One postflop decision, described the same way by the live app and the
 * simulator so calibrated tables line up exactly.
 *  - context: "<street>|open|<hu|mw>|<role>" or "<street>|facing<priceBucket>|<hu|mw>|<role>"
 *    where role = A/C (was / wasn't the last preflop raiser) + i/o/x (acts last / not / unknown)
 *  - outcome: "check" | "bet<sizeBucket>" | "fold" | "call" | "raise<sizeBucket>"
 */
export interface PostDecision {
  street: Exclude<Street, "preflop">;
  context: string;
  outcome: string;
}

export interface OpponentRead {
  seat: number;
  /** Calibration keys for each voluntary preflop action (e.g. "open:co", "call1:bb:late"). */
  preflopKeys?: string[];
  /** Every postflop decision in order (check-raises included). */
  decisions?: PostDecision[];
  /** Looseness vs a typical player from session stats (1 = typical). */
  style?: { vpip: number; pfr: number };
  /** Fraction of starting hands their preflop action allows (1 = any two cards). */
  preflopTop: number;
  /** The best hands in this fraction usually would have re-raised: kept at low weight. */
  excludeTop: number;
  preflopLabel: string;
  streets: StreetRead[];
}

export interface WeightedRange {
  c1: Int32Array;
  c2: Int32Array;
  /** Cumulative weights for sampling. */
  cum: Float64Array;
  total: number;
  /** Effective share of all possible hands still in the range, 0..1. */
  share: number;
}

const BOARD_SIZE = { flop: 3, turn: 4, river: 5 } as const;

// ─────────────────────────── calibration ───────────────────────────

/** Tables fitted from simulated hands (see sim/ and docs/training-report.md). */
export interface Calibration {
  version: number;
  /** Number of percentile bins in each preflop density. */
  bins: number;
  /** Hand groups the postflop tables are indexed by (must match POST_CLASSES). */
  classes: string[];
  /** Preflop action key → density over hand percentile (mean 1). */
  preflop: Record<string, number[]>;
  /** Decision context → outcome → P(outcome | hand group), indexed like POST_CLASSES. */
  post: Record<string, Record<string, number[]>>;
  meta: Record<string, unknown>;
}

/** Only use tables fitted for the current hand groups. */
function compatible(c: Partial<Calibration> | null): Calibration | null {
  if (!c || !c.version || !c.classes) return null;
  return c.classes.join() === POST_CLASSES.join() ? (c as Calibration) : null;
}

let CAL: Calibration | null = null;
let calLoaded = false;
function activeCalibration(): Calibration | null {
  if (!calLoaded) {
    CAL = compatible(calibrationData as Partial<Calibration>);
    calLoaded = true;
  }
  return CAL;
}

/** Swap the active calibration (null = hand-written defaults). Used by the simulator. */
export function setCalibration(c: Calibration | null): void {
  CAL = compatible(c);
  calLoaded = true;
}

export function getCalibration(): Calibration | null {
  return activeCalibration();
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// ─────────────────────────── hand percentiles ───────────────────────────

export interface Combo {
  c1: number;
  c2: number;
  /** Fraction of all 1326 combos that rank above this combo's class. */
  start: number;
  /** Fraction at the middle of this combo's class (its percentile). */
  mid: number;
}

export const ALL_COMBOS: readonly Combo[] = (() => {
  const out: Combo[] = [];
  let before = 0;
  for (const name of HAND_CLASS_RANKING) {
    const r1 = RANKS.indexOf(name[0]);
    const r2 = RANKS.indexOf(name[1]);
    const combos: [number, number][] = [];
    for (let s1 = 0; s1 < 4; s1++) {
      for (let s2 = 0; s2 < 4; s2++) {
        if (r1 === r2 && s2 <= s1) continue;
        if (name[2] === "s" && s1 !== s2) continue;
        if (name[2] === "o" && s1 === s2) continue;
        combos.push([r1 * 4 + s1, r2 * 4 + s2]);
      }
    }
    const start = before / 1326;
    const mid = (before + combos.length / 2) / 1326;
    for (const [c1, c2] of combos) out.push({ c1, c2, start, mid });
    before += combos.length;
  }
  return out;
})();

const PERCENTILE = new Map<string, number>();
for (const c of ALL_COMBOS) PERCENTILE.set(`${Math.max(c.c1, c.c2)}-${Math.min(c.c1, c.c2)}`, c.mid);

/** Percentile for two cards in integer form (see handPercentile). */
export function handPercentileInts(a: number, b: number): number {
  return PERCENTILE.get(`${Math.max(a, b)}-${Math.min(a, b)}`) ?? 1;
}

/** Where a starting hand ranks: 0.02 = top 2% of hands, 0.9 = bottom 10%. */
export function handPercentile(hole: Card[]): number {
  const a = cardToInt(hole[0]);
  const b = cardToInt(hole[1]);
  return PERCENTILE.get(`${Math.max(a, b)}-${Math.min(a, b)}`) ?? 1;
}

/**
 * Weight of a combo inside a preflop range: 1 inside, fading to 0 over the
 * next half-range of hands; hands better than `excludeTop` keep 0.25
 * (they'd usually have re-raised, but not always).
 */
function preflopWeight(start: number, top: number, excludeTop: number): number {
  if (start < excludeTop) return 0.25;
  if (top >= 1 || start < top) return 1;
  const fade = top * 0.5;
  return start < top + fade ? 1 - (start - top) / fade : 0;
}

// ─────────────────────────── positions ───────────────────────────

/** Typical first-in raising range by number of players still to act behind. */
const OPEN_BY_BEHIND = [0, 0.4, 0.45, 0.28, 0.22, 0.18, 0.15, 0.13, 0.12, 0.11];

export function openRange(playersBehind: number): number {
  return OPEN_BY_BEHIND[clamp(playersBehind, 1, 9)];
}

function clockwise(ctx: TableContext, from: number): number[] {
  const seats = [...new Set(ctx.liveSeats)].sort((a, b) => a - b);
  const after = seats.filter((s) => s > from);
  const before = seats.filter((s) => s <= from);
  return [...after, ...before];
}

/** Postflop acting order: first seat after the button acts first. */
export function postflopOrder(ctx: TableContext): number[] {
  return clockwise(ctx, ctx.buttonSeat);
}

export function blindSeats(ctx: TableContext): { sb: number; bb: number } {
  const order = postflopOrder(ctx);
  if (order.length === 2) return { sb: ctx.buttonSeat, bb: order[0] === ctx.buttonSeat ? order[1] : order[0] };
  return { sb: order[0], bb: order[1] };
}

/** Preflop acting order: first seat after the big blind acts first. */
export function preflopOrder(ctx: TableContext): number[] {
  return clockwise(ctx, blindSeats(ctx).bb);
}

/** Players who act after `seat` in an unopened preflop pot (blinds included). */
export function playersBehind(ctx: TableContext, seat: number): number {
  const order = preflopOrder(ctx);
  const i = order.indexOf(seat);
  return i < 0 ? 0 : order.length - 1 - i;
}

/**
 * Decision role used by the calibrated tables: A/C = was/wasn't the last
 * preflop raiser, i/o = acts last / not among `remaining`, x = unknown.
 */
export function roleFor(ctx: TableContext | null, seat: number, remaining: number[], preflopRaiser: number | null): string {
  const aggressor = seat === preflopRaiser ? "A" : "C";
  if (!ctx) return `${aggressor}x`;
  return `${aggressor}${actsLast(ctx, seat, remaining) ? "i" : "o"}`;
}

/** Whether `seat` acts after every other seat in `remaining` on later streets. */
export function actsLast(ctx: TableContext, seat: number, remaining: number[]): boolean {
  const order = postflopOrder(ctx).filter((s) => remaining.includes(s) || s === seat);
  return order[order.length - 1] === seat;
}

// ─────────────────────────── player tendencies ───────────────────────────

const PRIOR_HANDS = 15;
const TYPICAL_VPIP = 0.25;
const TYPICAL_PFR = 0.17;

/**
 * Beta-Binomial shrinkage: blend a player's observed rate with a typical
 * player, weighted as if the typical player had been seen for 15 hands.
 * Returns how much looser (>1) or tighter (<1) than typical they are.
 */
export function styleMultipliers(stat: PlayerStat | undefined): { vpip: number; pfr: number } {
  if (!stat || stat.hands <= 0) return { vpip: 1, pfr: 1 };
  const vpip = (stat.vpip + TYPICAL_VPIP * PRIOR_HANDS) / (stat.hands + PRIOR_HANDS);
  const pfr = (stat.pfr + TYPICAL_PFR * PRIOR_HANDS) / (stat.hands + PRIOR_HANDS);
  return { vpip: clamp(vpip / TYPICAL_VPIP, 0.4, 2.5), pfr: clamp(pfr / TYPICAL_PFR, 0.4, 2.5) };
}

// ─────────────────────────── decision features ───────────────────────────

/** Bet size as a fraction of the pot → 0: under 40%, 1: under 80%, 2: under 125%, 3: bigger. */
export function sizeBucket(fractionOfPot: number): number {
  return fractionOfPot < 0.4 ? 0 : fractionOfPot < 0.8 ? 1 : fractionOfPot < 1.25 ? 2 : 3;
}

/** Price of a call, toCall / (pot + toCall) → the same four buckets as bet sizes. */
export function priceBucket(price: number): number {
  return price < 0.22 ? 0 : price < 0.29 ? 1 : price < 0.35 ? 2 : 3;
}

function seatBucket(behind: number): string {
  return behind <= 1 ? "sb" : behind === 2 ? "btn" : behind === 3 ? "co" : behind === 4 ? "hj" : behind <= 6 ? "mp" : "ep";
}

// ─────────────────────────── reading actions ───────────────────────────

const NO_ACTION = "Hasn't acted yet";
const POST_STRENGTH: Record<PostAction, number> = { check: 0, call: 1, bet: 2, raise: 3 };

export interface HandReading {
  reads: OpponentRead[];
  /** Range of the last preflop raiser (opponent or hero), for sizing up re-raises. */
  lastRaiseTop: number | null;
  lastRaiserSeat: number | null;
  /** Preflop raises so far (anyone). */
  preflopRaises: number;
  /** Players who just called the big blind before any raise. */
  limpers: number;
  /** Hero's street total so far on the latest street in the log. */
  heroStreetTo: number;
}

export function readOpponents(
  history: HistoryEntry[],
  heroSeat: number,
  ctx?: TableContext,
  stats: PlayerStat[] = [],
): HandReading {
  const scan = scanHistory(history, heroSeat, ctx, stats);
  return { ...scan, reads: scan.all.filter((r) => !scan.folded.has(r.seat)) };
}

/**
 * Read every non-hero seat's decisions (folded seats included). The
 * simulator uses this with heroSeat = -1 to label training data.
 */
export function scanHistory(
  history: HistoryEntry[],
  heroSeat: number,
  ctx?: TableContext,
  stats: PlayerStat[] = [],
): Omit<HandReading, "reads"> & { all: OpponentRead[]; folded: Set<number> } {
  const reads = new Map<number, OpponentRead>();
  const folded = new Set<number>();
  const seen = new Set<number>(ctx?.liveSeats ?? []);
  const get = (seat: number) => {
    let r = reads.get(seat);
    if (!r) {
      r = { seat, preflopTop: 1, excludeTop: 0, preflopLabel: NO_ACTION, streets: [], preflopKeys: [], decisions: [] };
      reads.set(seat, r);
    }
    return r;
  };
  const sbSeat = ctx ? blindSeats(ctx).sb : -1;
  const bucketOf = (seat: number) => (ctx ? seatBucket(playersBehind(ctx, seat)) : "na");
  const lateOrEarly = (seat: number | null) =>
    ctx && seat !== null ? (playersBehind(ctx, seat) <= 3 ? "late" : "early") : "na";
  const order = ctx ? postflopOrder(ctx) : null;
  const role = (seat: number) => {
    const aggressor = seat === lastRaiserSeat ? "A" : "C";
    if (!order) return `${aggressor}x`;
    const others = [...seen].filter((s) => s !== seat && !folded.has(s));
    const last = others.every((s) => order.indexOf(s) < order.indexOf(seat));
    return `${aggressor}${last ? "i" : "o"}`;
  };
  const style = (seat: number) => styleMultipliers(stats.find((s) => s.seat === seat));
  const bbSeat = ctx ? blindSeats(ctx).bb : -1;
  const behind = (seat: number) => (ctx ? openRange(playersBehind(ctx, seat)) : 0.18);

  let raises = 0;
  let limpers = 0;
  let lastRaiseTop: number | null = null;
  let lastRaiserSeat: number | null = null;
  let pot = 0;
  let street: Street = "preflop";
  let streetTo = new Map<number, number>();
  let currentBet = 0;

  for (const e of history) {
    if (e.street !== street) {
      street = e.street;
      streetTo = new Map();
      currentBet = 0;
    }
    const prevTo = streetTo.get(e.seat) ?? 0;
    const potBefore = pot;
    const adds = e.type === "post" || e.type === "call" || e.type === "bet" || e.type === "raise";
    const added = adds ? Math.max(0, e.to - prevTo) : 0;
    const isHero = e.seat === heroSeat;
    seen.add(e.seat);
    const toCall = Math.max(0, currentBet - prevTo);
    const inHand = [...seen].filter((x) => !folded.has(x)).length;
    const mw = inHand >= 3 ? "mw" : "hu";

    if (e.type === "fold") {
      if (!isHero && e.street !== "preflop") {
        const price = toCall / Math.max(1, potBefore + toCall);
        get(e.seat).decisions!.push({
          street: e.street,
          context: `${e.street}|facing${priceBucket(price)}|${mw}|${role(e.seat)}`,
          outcome: "fold",
        });
      }
      folded.add(e.seat);
    } else if (e.street === "preflop") {
      if (!isHero && e.type !== "post") {
        const isBB = e.seat === bbSeat;
        const pos = isBB ? "bb" : e.seat === sbSeat ? "sb" : "other";
        let key: string;
        if (e.type === "check") key = "bbcheck";
        else if (e.type === "call")
          key =
            raises === 0
              ? e.seat === sbSeat
                ? "complete"
                : "limp"
              : raises === 1
                ? `call1:${pos}:${lateOrEarly(lastRaiserSeat)}`
                : raises === 2
                  ? "call2"
                  : "call3";
        else
          key =
            raises === 0
              ? limpers > 0
                ? "iso"
                : `open:${bucketOf(e.seat)}`
              : raises === 1
                ? `3bet:${lateOrEarly(lastRaiserSeat)}`
                : "4bet";
        const r = get(e.seat);
        r.preflopKeys!.push(key);
        if (!r.style && stats.length) r.style = style(e.seat);
      }
      if (e.type === "call" && raises === 0) limpers++;
      if (e.type === "raise" || e.type === "bet") {
        const top =
          raises === 0
            ? behind(e.seat) * (isHero ? 1 : style(e.seat).pfr)
            : raises === 1
              ? Math.max(0.035, (lastRaiseTop ?? 0.18) * 0.3)
              : Math.max(0.02, (lastRaiseTop ?? 0.06) * 0.4);
        if (!isHero) {
          const r = get(e.seat);
          const label =
            raises === 0 ? "Raised before the flop" : raises === 1 ? "Re-raised before the flop" : "Re-raised a re-raise";
          if (top < r.preflopTop) {
            r.preflopTop = clamp(top, 0.02, 0.7);
            r.excludeTop = 0;
            r.preflopLabel = label;
          }
        }
        lastRaiseTop = clamp(top, 0.02, 0.7);
        lastRaiserSeat = e.seat;
        raises++;
      } else if (!isHero && (e.type === "call" || e.type === "check" || e.type === "post")) {
        const r = get(e.seat);
        if (e.type === "call") {
          const loose = style(e.seat).vpip;
          let top: number;
          let exclude: number;
          let label: string;
          if (raises === 0) {
            [top, exclude, label] = [0.5 * loose, 0.08, "Just called the big blind"];
          } else if (raises === 1) {
            const opener = lastRaiseTop ?? 0.18;
            top = e.seat === bbSeat ? Math.min(0.45, opener * 0.9 + 0.08) : Math.min(0.3, opener * 0.6);
            top *= loose;
            exclude = Math.max(0.035, opener * 0.3);
            label = "Called a raise";
          } else {
            const reraiser = lastRaiseTop ?? 0.06;
            [top, exclude, label] = [Math.max(0.05, reraiser * 1.5) * loose, reraiser * 0.4, "Called a re-raise"];
          }
          if (top < r.preflopTop) {
            r.preflopTop = clamp(top, 0.03, 0.8);
            r.excludeTop = exclude;
            r.preflopLabel = label;
          }
        } else if (e.type === "check" && r.preflopLabel === NO_ACTION) {
          r.preflopLabel = "Checked in the big blind";
        }
      }
    } else if (!isHero && e.type !== "post") {
      const action = e.type as PostAction;
      const facing = toCall > 0;
      const price = toCall / Math.max(1, potBefore + toCall);
      const context = facing
        ? `${e.street}|facing${priceBucket(price)}|${mw}|${role(e.seat)}`
        : `${e.street}|open|${mw}|${role(e.seat)}`;
      const outcome =
        action === "bet" || (action === "raise" && !facing)
          ? `bet${sizeBucket(added / Math.max(1, potBefore))}`
          : action === "raise"
            ? `raise${sizeBucket((e.to - currentBet) / Math.max(1, potBefore + toCall))}`
            : action;
      get(e.seat).decisions!.push({ street: e.street as PostDecision["street"], context, outcome });
      let size = 0;
      if (action === "bet") size = added / Math.max(1, potBefore);
      else if (action === "raise") size = (e.to - currentBet) / Math.max(1, potBefore + (currentBet - prevTo));
      else if (action === "call") {
        const faced = currentBet - prevTo;
        size = faced / Math.max(1, potBefore - faced);
      }
      const r = get(e.seat);
      const existing = r.streets.find((s) => s.street === e.street);
      if (!existing) r.streets.push({ street: e.street as StreetRead["street"], action, size });
      else if (
        POST_STRENGTH[action] > POST_STRENGTH[existing.action] ||
        (action === existing.action && size > existing.size)
      ) {
        existing.action = action;
        existing.size = size;
      }
    }

    if (adds) {
      pot += added;
      streetTo.set(e.seat, e.to);
      currentBet = Math.max(currentBet, e.to);
    }
  }

  return {
    all: [...reads.values()],
    folded,
    lastRaiseTop,
    lastRaiserSeat,
    preflopRaises: raises,
    limpers,
    heroStreetTo: streetTo.get(heroSeat) ?? 0,
  };
}

export function describeRead(r: OpponentRead): string {
  const parts = [r.preflopLabel];
  const verb: Record<PostAction, string> = { check: "checked", call: "called", bet: "bet", raise: "raised" };
  for (const s of r.streets) {
    const big = (s.action === "bet" || s.action === "raise") && s.size >= 0.9 ? " big" : "";
    parts.push(`${verb[s.action]}${big} on the ${s.street}`);
  }
  return parts.join(" · ");
}

/** A read for a player we know nothing about: any two cards. */
export function unknownRead(seat = -1): OpponentRead {
  return { seat, preflopTop: 1, excludeTop: 0, preflopLabel: NO_ACTION, streets: [], preflopKeys: [], decisions: [] };
}

// ─────────────────────────── postflop strength ───────────────────────────

/**
 * Seven strength groups after the flop:
 * monster (trips or better using your cards), twoPair, topPair (or an
 * overpair), weakPair, draw (flush draw or open-ended straight draw),
 * highCard (no pair, but a card above the board, e.g. ace-high), air.
 */
export type PostClass = "monster" | "twoPair" | "topPair" | "weakPair" | "draw" | "highCard" | "air";
export const POST_CLASSES: PostClass[] = ["monster", "twoPair", "topPair", "weakPair", "draw", "highCard", "air"];

type Table = Record<PostClass, number>;

/**
 * How likely a hand in each class is to take an action. Bets and raises
 * interpolate between a small-bet table (wide, "merged": medium hands bet
 * too) and a big-bet table ("polarized": strong hands and bluffs).
 */
const CHECK: Table = { monster: 0.45, twoPair: 0.55, topPair: 0.9, weakPair: 1, draw: 0.9, highCard: 1, air: 1 };
const SMALL: Record<"call" | "bet" | "raise", Table> = {
  call: { monster: 1, twoPair: 1, topPair: 1, weakPair: 0.75, draw: 0.85, highCard: 0.45, air: 0.25 },
  bet: { monster: 1, twoPair: 1, topPair: 0.9, weakPair: 0.45, draw: 0.5, highCard: 0.3, air: 0.3 },
  raise: { monster: 1, twoPair: 0.9, topPair: 0.5, weakPair: 0.1, draw: 0.35, highCard: 0.08, air: 0.1 },
};
const BIG: Record<"call" | "bet" | "raise", Table> = {
  call: { monster: 1, twoPair: 1, topPair: 0.85, weakPair: 0.3, draw: 0.5, highCard: 0.12, air: 0.05 },
  bet: { monster: 1, twoPair: 0.9, topPair: 0.45, weakPair: 0.12, draw: 0.5, highCard: 0.25, air: 0.35 },
  raise: { monster: 1, twoPair: 0.7, topPair: 0.25, weakPair: 0.05, draw: 0.3, highCard: 0.08, air: 0.12 },
};

export function likelihood(action: PostAction, size: number, cls: PostClass): number {
  if (action === "check") return CHECK[cls];
  const t = clamp((size - 0.33) / (1 - 0.33), 0, 1);
  return SMALL[action][cls] * (1 - t) + BIG[action][cls] * t;
}

/**
 * Chance a hand in each class folds to a bet of `size` × pot. Strong hands
 * never fold; hands with nothing usually do; bigger bets get more folds.
 */
export function foldChance(cls: PostClass, size: number, river: boolean): number {
  const t = clamp(size, 0, 1.5) / 1.5;
  switch (cls) {
    case "monster":
      return 0;
    case "twoPair":
      return 0.02 * t;
    case "topPair":
      return 0.05 + 0.25 * t;
    case "weakPair":
      return 0.3 + 0.45 * t;
    case "draw":
      return river ? 0.8 + 0.15 * t : 0.2 + 0.35 * t;
    case "highCard":
      return 0.55 + 0.35 * t;
    default:
      return 0.75 + 0.2 * t;
  }
}

function hasStraight(mask: number): boolean {
  // Bit 0 = ace playing low, bits 1..13 = Two..Ace.
  const full = (mask << 1) | ((mask >> 12) & 1);
  for (let lo = 0; lo <= 9; lo++) if (((full >> lo) & 0b11111) === 0b11111) return true;
  return false;
}

export function hasDraw(h1: number, h2: number, board: number[]): boolean {
  return flushDraw(h1, h2, board) || straightDraw(h1, h2, board);
}

/** Four cards of one suit, including at least one of yours. */
export function flushDraw(h1: number, h2: number, board: number[]): boolean {
  for (let s = 0; s < 4; s++) {
    const holes = Number((h1 & 3) === s) + Number((h2 & 3) === s);
    if (holes === 0) continue;
    const onBoard = board.filter((c) => (c & 3) === s).length;
    if (holes + onBoard === 4) return true;
  }
  return false;
}

/** At least two ranks would complete a straight that the board alone can't make. */
export function straightDraw(h1: number, h2: number, board: number[]): boolean {
  let boardMask = 0;
  for (const c of board) boardMask |= 1 << (c >> 2);
  const mask = boardMask | (1 << (h1 >> 2)) | (1 << (h2 >> 2));
  if (hasStraight(mask)) return false;
  let completions = 0;
  for (let r = 0; r < 13; r++) {
    if (mask & (1 << r)) continue;
    if (hasStraight(mask | (1 << r)) && !hasStraight(boardMask | (1 << r))) completions++;
  }
  return completions >= 2;
}

export function postflopClass(h1: number, h2: number, board: number[]): PostClass {
  const made = categoryOf(evaluateInts([h1, h2, ...board]));
  const boardCat = categoryOf(evaluateInts(board));
  if (made > boardCat) {
    if (made >= 3) return "monster";
    const r1 = h1 >> 2;
    const r2 = h2 >> 2;
    const boardRanks = new Set(board.map((c) => c >> 2));
    // Two pair made from two of your cards (not one pair plus a paired board).
    if (made === 2 && boardCat === 0) return "twoPair";
    const top = Math.max(...board.map((c) => c >> 2));
    const pairRank = r1 === r2 ? r1 : boardRanks.has(r1) ? r1 : r2;
    if (pairRank >= top) return "topPair";
    return board.length < 5 && hasDraw(h1, h2, board) ? "draw" : "weakPair";
  }
  if (board.length < 5 && hasDraw(h1, h2, board)) return "draw";
  const topBoard = Math.max(...board.map((c) => c >> 2));
  return Math.max(h1 >> 2, h2 >> 2) > topBoard ? "highCard" : "air";
}

// ─────────────────────────── building ranges ───────────────────────────

export function buildRange(read: OpponentRead, board: Card[], dead: Card[]): WeightedRange | null {
  const cal = activeCalibration();
  if (cal && (read.preflopKeys?.length || read.decisions?.length)) return buildCalibratedRange(read, board, dead, cal);
  const boardI = board.map(cardToInt);
  const deadSet = new Set([...dead.map(cardToInt), ...boardI]);
  const streets = read.streets.filter((s) => boardI.length >= BOARD_SIZE[s.street]);

  const c1: number[] = [];
  const c2: number[] = [];
  const cum: number[] = [];
  let total = 0;
  let live = 0;
  for (const combo of ALL_COMBOS) {
    if (deadSet.has(combo.c1) || deadSet.has(combo.c2)) continue;
    live++;
    let w = preflopWeight(combo.start, read.preflopTop, read.excludeTop);
    for (const s of streets) {
      if (w === 0) break;
      const cls = postflopClass(combo.c1, combo.c2, boardI.slice(0, BOARD_SIZE[s.street]));
      w *= likelihood(s.action, s.size, cls);
    }
    if (w <= 0) continue;
    total += w;
    c1.push(combo.c1);
    c2.push(combo.c2);
    cum.push(total);
  }
  if (total === 0) return null;
  return {
    c1: Int32Array.from(c1),
    c2: Int32Array.from(c2),
    cum: Float64Array.from(cum),
    total,
    share: total / live,
  };
}

function preflopDensity(cal: Calibration, key: string, pct: number, read: OpponentRead): number {
  const table = cal.preflop[key];
  if (!table) return 1;
  const raising = key.startsWith("open") || key.startsWith("3bet") || key === "4bet" || key === "iso";
  const m = read.style ? (raising ? read.style.pfr : read.style.vpip) : 1;
  const p = Math.min(0.9999, pct / m);
  return table[Math.min(cal.bins - 1, Math.floor(p * cal.bins))];
}

/** Heuristic stand-in for a decision the tables have never seen. */
function fallbackLikelihood(d: PostDecision, cls: PostClass): number {
  const o = d.outcome;
  const bucketSize = [0.3, 0.6, 1, 1.5];
  if (o === "check") return likelihood("check", 0, cls);
  if (o === "fold") return foldChance(cls, 0.66, d.street === "river");
  if (o === "call") return likelihood("call", 0.66, cls);
  const b = Number(o.slice(-1));
  return likelihood(o.startsWith("bet") ? "bet" : "raise", bucketSize[b] ?? 0.66, cls);
}

/**
 * Preflop weight of a combo for a read: trained densities when available
 * (falling back for unseen actions), hand-written ranges otherwise.
 */
export function preflopComboWeight(read: OpponentRead, combo: Combo): number {
  const cal = activeCalibration();
  const keys = read.preflopKeys ?? [];
  if (!cal || keys.length === 0) return preflopWeight(combo.start, read.preflopTop, read.excludeTop);
  let w = 1;
  let missing = false;
  for (const key of keys) {
    if (cal.preflop[key]) w *= preflopDensity(cal, key, combo.mid, read);
    else missing = true;
  }
  if (missing) w *= preflopWeight(combo.start, read.preflopTop, read.excludeTop);
  return w;
}

/** Upper bound of preflopComboWeight for a read, for "share of hands" display. */
export function preflopWeightBound(read: OpponentRead): number {
  const cal = activeCalibration();
  return cal && read.preflopKeys?.length ? maxPreflopWeight(cal, read.preflopKeys) : 1;
}

function buildCalibratedRange(read: OpponentRead, board: Card[], dead: Card[], cal: Calibration): WeightedRange | null {
  const boardI = board.map(cardToInt);
  const deadSet = new Set([...dead.map(cardToInt), ...boardI]);
  const decisions = (read.decisions ?? []).filter((d) => boardI.length >= BOARD_SIZE[d.street]);
  const keys = read.preflopKeys ?? [];
  const streetBoards = { flop: boardI.slice(0, 3), turn: boardI.slice(0, 4), river: boardI.slice(0, 5) };
  // A preflop action the tables never saw falls back to the hand-written range.
  const missingKey = keys.some((k) => !cal.preflop[k]);

  const c1: number[] = [];
  const c2: number[] = [];
  const cum: number[] = [];
  let total = 0;
  let live = 0;
  for (const combo of ALL_COMBOS) {
    if (deadSet.has(combo.c1) || deadSet.has(combo.c2)) continue;
    live++;
    let w = 1;
    for (const key of keys) w *= preflopDensity(cal, key, combo.mid, read);
    if (missingKey) w *= preflopWeight(combo.start, read.preflopTop, read.excludeTop);
    if (w <= 0) continue;
    const classAt: Partial<Record<string, number>> = {};
    for (const d of decisions) {
      let ci = classAt[d.street];
      if (ci === undefined) {
        ci = POST_CLASSES.indexOf(postflopClass(combo.c1, combo.c2, streetBoards[d.street]));
        classAt[d.street] = ci;
      }
      const table = cal.post[d.context]?.[d.outcome];
      w *= table ? table[ci] : fallbackLikelihood(d, POST_CLASSES[ci]);
      if (w <= 0) break;
    }
    if (w <= 0) continue;
    total += w;
    c1.push(combo.c1);
    c2.push(combo.c2);
    cum.push(total);
  }
  if (total === 0) return null;
  return {
    c1: Int32Array.from(c1),
    c2: Int32Array.from(c2),
    cum: Float64Array.from(cum),
    total,
    // Share relative to the widest possible range, for display.
    share: Math.min(1, total / (live * maxPreflopWeight(cal, keys))),
  };
}

/** Upper bound of the per-combo preflop weight, so "share" reads like "fraction of hands still possible". */
function maxPreflopWeight(cal: Calibration, keys: string[]): number {
  let m = 1;
  for (const key of keys) {
    const t = cal.preflop[key];
    if (t) m *= Math.max(...t);
  }
  return m;
}

/**
 * Chance a hand in group `cls` folds to a bet of `betFraction` × pot, with
 * `playersInHand` players in the pot. Uses calibrated tables when present.
 */
export function foldProbability(
  cls: PostClass,
  street: Exclude<Street, "preflop">,
  betFraction: number,
  playersInHand: number,
  role = "Cx",
): number {
  const cal = activeCalibration();
  if (cal) {
    const price = betFraction / (1 + 2 * betFraction);
    const base = `${street}|facing${priceBucket(price)}|${playersInHand >= 3 ? "mw" : "hu"}`;
    const t = cal.post[`${base}|${role}`]?.fold ?? cal.post[`${base}|${role[0]}o`]?.fold;
    if (t) return t[POST_CLASSES.indexOf(cls)];
  }
  return foldChance(cls, betFraction, street === "river");
}

/** Weight of combo i (from the cumulative array). */
export function comboWeight(r: WeightedRange, i: number): number {
  return i === 0 ? r.cum[0] : r.cum[i] - r.cum[i - 1];
}

/** A copy of the range with each combo's weight multiplied by `factor(i)`. */
export function reweight(r: WeightedRange, factor: (i: number) => number): WeightedRange | null {
  const c1: number[] = [];
  const c2: number[] = [];
  const cum: number[] = [];
  let total = 0;
  for (let i = 0; i < r.cum.length; i++) {
    const w = comboWeight(r, i) * factor(i);
    if (w <= 0) continue;
    total += w;
    c1.push(r.c1[i]);
    c2.push(r.c2[i]);
    cum.push(total);
  }
  if (total === 0) return null;
  return {
    c1: Int32Array.from(c1),
    c2: Int32Array.from(c2),
    cum: Float64Array.from(cum),
    total,
    share: (r.share * total) / r.total,
  };
}

/** Pick a combo index in proportion to its weight. */
export function sampleCombo(r: WeightedRange): number {
  const x = Math.random() * r.total;
  let lo = 0;
  let hi = r.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (r.cum[mid] > x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
