import type { Card } from "./cards";
import { cardToInt } from "./cards";
import { DEFEND_MIN_STACK_BB, defendChance } from "./defend";
import { shiftFold } from "./facing";
import {
  blindSeats,
  foldProbability,
  handPercentile,
  openRange,
  playersBehind,
  POST_CLASSES,
  postflopClass,
  postflopOrder,
  reweight,
  type HandReading,
  type TableContext,
  type WeightedRange,
} from "./ranges";

/**
 * Decision models (see docs/strategy-model.md §3–5).
 *  - Preflop with known seats: position-based opening and defending ranges.
 *  - Postflop: pick the option with the highest expected value, looking
 *    one betting round ahead and counting fold equity (bluffs included).
 */

export type AdviceAction = "fold" | "check" | "call" | "bet" | "raise";
export type AdviceKind = "value" | "semi-bluff" | "bluff";

export interface Advice {
  action: AdviceAction;
  label: string;
  reason: string;
  /** Suggested chips to put in now when betting or raising, capped at your stack. */
  sizeTo?: number;
  /** For bets and raises: why you're betting. */
  kind?: AdviceKind;
  /** For bets and raises: estimated chance every opponent folds. */
  foldChance?: number;
  /** For bets and raises: how often they must fold for a pure bluff to break even. */
  breakEvenFold?: number;
}

export interface EvOption {
  action: AdviceAction;
  /** Chips to put in now (0 for fold/check). */
  amount: number;
  /** Average chips won relative to folding now. */
  ev: number;
  foldChance?: number;
}

// ─────────────────────────── strategy settings ───────────────────────────

/** Tunable strategy settings (tuned by simulation; see docs/training-report.md). */
export interface StrategyParams {
  /** A bet or raise must beat checking/calling by this share of the pot. */
  evMargin: number;
  /** Equity realization when acting last / first after the flop. */
  realizeIP: number;
  realizeOOP: number;
  /** Bet sizes tried, as fractions of the pot. */
  betSizes: number[];
  /** Raise sizes tried: call plus this fraction of (pot + call). */
  raiseSizes: number[];
  /** Multiplies first-in raising ranges. */
  openScale: number;
  /** Multiplies calling ranges facing a raise. */
  defendScale: number;
  /** Multiplies re-raising ranges. */
  threeBetScale: number;
  /**
   * Facing one raise, decide calls with the model of what strong players keep (defend.ts)
   * instead of the position rule. Off = the older rule (kept for comparison runs).
   */
  defendModel: boolean;
  /**
   * Extra value sizes, tried only with a strong hand against players whose fold record says
   * they rarely fold: bets as fractions of the pot, raises as call + fraction of (pot + call).
   * Empty = off. Offered unconditionally they got used as bluffs and lost (training report).
   */
  stationBetSizes: number[];
  stationRaiseSizes: number[];
  /** Every opponent's fold-record shift must be at or below this (log-odds; 0 = folds like a real player). */
  stationShift: number;
  /** Minimum chance of winning for the extra sizes. */
  stationEquity: number;
}

export const DEFAULT_STRATEGY: StrategyParams = {
  evMargin: 0.02,
  realizeIP: 1.05,
  realizeOOP: 0.9,
  betSizes: [0.33, 0.66, 1],
  raiseSizes: [0.75, 1.25],
  // Tuned in paired simulations against players fitted to real 50NL hands
  // (positive in both sweeps; see docs/training-report.md).
  openScale: 1.25,
  defendScale: 1.3,
  threeBetScale: 1,
  defendModel: true,
  stationBetSizes: [],
  stationRaiseSizes: [],
  stationShift: -0.5,
  stationEquity: 0.7,
};

let STRATEGY: StrategyParams = { ...DEFAULT_STRATEGY };

/** Override strategy settings (null restores the defaults). Used by tests and the simulator's sweeps. */
export function setStrategy(p: Partial<StrategyParams> | null): void {
  STRATEGY = { ...DEFAULT_STRATEGY, ...(p ?? {}) };
}

export function getStrategy(): StrategyParams {
  return STRATEGY;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Share of starting hands yours is better than: hand percentile 0.03 → "97%". */
const beats = (x: number) => `${Math.min(99, Math.max(1, Math.round((1 - x) * 100)))}%`;

// ─────────────────────────── preflop ───────────────────────────

export interface PreflopInput {
  hero: Card[];
  heroSeat: number;
  ctx: TableContext;
  reading: HandReading;
  pot: number;
  toCall: number;
  heroStack: number;
  /** Chance of winning against the estimated ranges (used for big all-in calls). */
  equity: number;
  /** Opponents still in the hand, including players yet to act. */
  opponents?: number;
  /** Size of the big blind in chips (2 when unknown). */
  bigBlind?: number;
  /** Chips behind for each opponent still in (for the stack-depth check). */
  opponentStacks?: number[];
}

/** Preflop advice with known seats: opening ranges, the facing-one-raise model, and equity for big all-ins. */
export function decidePreflop(p: PreflopInput): Advice {
  const { hero, heroSeat, ctx, reading, pot, toCall, heroStack, equity } = p;
  const hand = handPercentile(hero);
  const yours = `Your hand beats ${beats(hand)} of hands`;
  const { bb } = blindSeats(ctx);
  const isBB = heroSeat === bb;
  const call = Math.min(toCall, heroStack);
  const currentBet = reading.heroStreetTo + toCall;

  const raiseTo = (to: number, reason: string): Advice => {
    const add = Math.max(1, Math.round(to - reading.heroStreetTo));
    if (add >= heroStack) return { action: "raise", label: "All-in", sizeTo: heroStack, reason, kind: "value" };
    return { action: "raise", label: "Raise", sizeTo: add, reason, kind: "value" };
  };
  const callAdvice = (reason: string): Advice => ({
    action: "call",
    label: call >= heroStack ? "All-in" : "Call",
    reason,
  });
  const fold = (reason: string): Advice => ({ action: "fold", label: "Fold", reason });

  // Big decisions (a quarter of your chips or more): price against estimated ranges.
  if (call > 0 && call >= heroStack * 0.25) {
    const need = call / (pot + call);
    return equity >= need
      ? callAdvice(`Big part of your money · you win ${pct(equity)} · need ${pct(need)}`)
      : fold(`Big part of your money · you win only ${pct(equity)} · need ${pct(need)}`);
  }

  if (toCall <= 0) {
    // Big blind after everyone just called.
    return hand <= 0.12
      ? raiseTo(currentBet * (3 + reading.limpers), `No one raised · ${yours}`)
      : { action: "check", label: "Check", reason: "No one raised · see the first 3 shared cards free" };
  }

  if (reading.preflopRaises === 0) {
    const behind = playersBehind(ctx, heroSeat);
    const openTop = Math.min(0.9, openRange(behind) * STRATEGY.openScale);
    if (reading.limpers > 0) {
      const callers = reading.limpers === 1 ? "1 player called" : `${reading.limpers} players called`;
      if (hand <= openTop * 0.6) return raiseTo(currentBet * (3 + reading.limpers), `${callers} · ${yours}`);
      if (hand <= Math.min(openTop * 1.2, 0.35) && behind <= 3)
        return callAdvice(`${callers} · cheap to join, few act after you`);
      return fold(`${yours} · too weak to join`);
    }
    if (hand <= openTop) return raiseTo(currentBet * 2.5, `${yours} · strong enough to raise`);
    return fold(`${yours} · too weak with ${behind} still to act`);
  }

  const raiserTop = reading.lastRaiseTop ?? 0.18;
  const raiser = reading.lastRaiserSeat;
  const inPosition =
    raiser !== null && raiser !== heroSeat
      ? postflopOrder(ctx).indexOf(heroSeat) > postflopOrder(ctx).indexOf(raiser)
      : false;

  if (reading.preflopRaises === 1) {
    const reraise = Math.max(0.03, raiserTop * 0.3) * STRATEGY.threeBetScale;
    const callTop =
      (isBB ? Math.min(0.45, raiserTop * 0.9 + 0.08) : inPosition ? raiserTop * 0.6 : raiserTop * 0.4) * STRATEGY.defendScale;
    if (hand <= reraise) return raiseTo(currentBet * (inPosition ? 3 : 3.5), `${yours} · ahead of most raisers`);
    const bigBlind = p.bigBlind ?? 2;
    const deep = Math.min(heroStack, Math.max(...opponentStacks(p))) / bigBlind >= DEFEND_MIN_STACK_BB;
    if (STRATEGY.defendModel && deep) {
      const keep = defendChance({
        hero,
        pct: hand,
        seat: isBB ? "bb" : heroSeat === blindSeats(ctx).sb ? "sb" : "after",
        price: call / (pot + call),
        raiserTop,
        opponents: p.opponents ?? reading.reads.length,
      });
      const loose = raiserTop > (openRange(raiser !== null ? playersBehind(ctx, raiser) : 5) * 1.3);
      if (keep >= 0.5)
        return callAdvice(
          `${yours} · ${loose ? "they raise a lot of hands" : isBB ? "your blind is already in" : playable(hero) ? "plays well after the flop" : "good enough to call"}`,
        );
      return fold(`${yours} · ${loose ? "too weak even if they raise a lot" : "too weak against a raise"}`);
    }
    if (hand <= callTop)
      return callAdvice(
        `${yours} · ${isBB ? "your blind is already in" : inPosition ? "you act after the raiser" : "good enough to call"}`,
      );
    return fold(`${yours} · too weak against a raise`);
  }

  // Facing a re-raise (or more).
  if (hand <= Math.max(0.02, raiserTop * 0.35)) return raiseTo(currentBet * 2.3, `${yours} · ahead of most re-raisers`);
  if (hand <= Math.max(0.04, raiserTop * (inPosition ? 1.1 : 0.8))) return callAdvice(`${yours} · good enough to call`);
  return fold(`${yours} · too weak against a re-raise`);
}

/** Opponent stacks are not part of the preflop input; unknown means deep. */
function opponentStacks(p: PreflopInput): number[] {
  return p.opponentStacks?.length ? p.opponentStacks : [Infinity];
}

/** Suited, paired or connected: hands that win big pots after the flop. */
function playable(hero: Card[]): boolean {
  const a = cardToInt(hero[0]);
  const b = cardToInt(hero[1]);
  return (a >> 2) === (b >> 2) || (a & 3) === (b & 3) || Math.abs((a >> 2) - (b >> 2)) === 1;
}

// ─────────────────────────── postflop ───────────────────────────

export interface PostflopInput {
  hero: Card[];
  board: Card[];
  pot: number;
  toCall: number;
  heroStack: number;
  /** One range per opponent still in the hand. */
  ranges: WeightedRange[];
  /** Chance of winning against `ranges`. */
  equity: number;
  /** Equity realization: ~1.05 acting last, ~0.9 acting first, 1 unknown. */
  realization: number;
  /** Chance of winning against the given ranges (only hands that continue). */
  equityAgainst: (ranges: WeightedRange[]) => number;
  /** Each opponent's role for the calibrated fold tables (see roleFor). */
  roles?: string[];
  /** Learned fold model: per-combo fold chance of opponent o if the hero adds `amount` chips. */
  foldFor?: (o: number, amount: number) => ((i: number) => number) | null;
  /**
   * Per-opponent log-odds shift from their fold record this session (foldShift in model.ts).
   * It changes how often they fold, not which hands continue: a player who folds less than
   * usual may be calling with weak hands (a calling station) or simply reaching the flop with
   * strong ones, and the record alone cannot tell which, so the continuing range stays as the
   * model has it.
   */
  foldShifts?: number[];
}

interface Candidate extends EvOption {
  equityCalled?: number;
}

/** Postflop advice: scores fold, check/call and each bet or raise size by expected value and picks the best. */
export function decidePostflop(p: PostflopInput): { advice: Advice; options: EvOption[] } {
  const { hero, board, pot, toCall, heroStack, ranges, equity } = p;
  const boardI = board.map(cardToInt);
  const river = board.length === 5;
  const street = board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
  const players = ranges.length + 1;
  const R = river ? 1 : p.realization;
  const call = Math.min(toCall, heroStack);
  const heroClass = postflopClass(cardToInt(hero[0]), cardToInt(hero[1]), boardI);

  // Each opponent's hand classes on this board, computed once.
  const classes = ranges.map((r) => {
    const out = new Int8Array(r.cum.length);
    for (let i = 0; i < r.cum.length; i++) out[i] = POST_CLASSES.indexOf(postflopClass(r.c1[i], r.c2[i], boardI));
    return out;
  });

  /** Chance everyone folds to an increase of `size` × pot (adding `amount` chips), and the hands that continue. */
  const foldProfile = (size: number, amount: number) => {
    let allFold = 1;
    const continuing: WeightedRange[] = [];
    ranges.forEach((r, o) => {
      const learned = p.foldFor?.(o, amount) ?? null;
      const fold = learned ?? ((i: number) => foldProbability(POST_CLASSES[classes[o][i]], street, size, players, p.roles?.[o]));
      const shift = p.foldShifts?.[o] ?? 0;
      let folds = 0;
      for (let i = 0; i < r.cum.length; i++) {
        const w = i === 0 ? r.cum[0] : r.cum[i] - r.cum[i - 1];
        folds += w * shiftFold(fold(i), shift);
      }
      allFold *= folds / r.total;
      const cont = reweight(r, (i) => 1 - fold(i));
      if (cont) continuing.push(cont);
    });
    return { allFold, continuing };
  };

  const options: Candidate[] = [];
  const aggressive = (action: "bet" | "raise", add: number) => {
    const amount = Math.min(heroStack, Math.max(1, Math.round(add)));
    if (options.some((o) => o.action === action && o.amount === amount)) return;
    const increase = action === "bet" ? amount : amount - call;
    const size = increase / Math.max(1, pot + call);
    const { allFold, continuing } = foldProfile(size, amount);
    const eqCalled = continuing.length ? p.equityAgainst(continuing) : equity;
    const Rc = amount >= heroStack ? 1 : R;
    const potIfCalled = pot + amount + increase;
    const ev = allFold * pot + (1 - allFold) * (Rc * eqCalled * potIfCalled - amount);
    options.push({ action, amount, ev, foldChance: allFold, equityCalled: eqCalled });
  };

  // Bigger value sizes only with a strong hand against players who have shown they rarely fold.
  const shifts = p.foldShifts ?? [];
  const station =
    equity >= STRATEGY.stationEquity && ranges.length > 0 && ranges.every((_, o) => (shifts[o] ?? 0) <= STRATEGY.stationShift);
  const betSizes = station ? [...STRATEGY.betSizes, ...STRATEGY.stationBetSizes] : STRATEGY.betSizes;
  const raiseSizes = station ? [...STRATEGY.raiseSizes, ...STRATEGY.stationRaiseSizes] : STRATEGY.raiseSizes;

  if (toCall <= 0) {
    options.push({ action: "check", amount: 0, ev: R * equity * pot });
    for (const f of betSizes) aggressive("bet", f * pot);
  } else {
    options.push({ action: "fold", amount: 0, ev: 0 });
    const Rc = call >= heroStack ? 1 : R;
    options.push({ action: "call", amount: call, ev: Rc * equity * (pot + call) - call });
    if (heroStack > call) for (const f of raiseSizes) aggressive("raise", call + f * (pot + call));
  }

  const passive = options
    .filter((o) => o.action === "check" || o.action === "call" || o.action === "fold")
    .reduce((a, b) => (b.ev > a.ev ? b : a));
  const bestAggressive = options
    .filter((o) => o.action === "bet" || o.action === "raise")
    .reduce<Candidate | null>((a, b) => (!a || b.ev > a.ev ? b : a), null);
  // Betting must beat the passive option by a little: it risks more.
  const choice = bestAggressive && bestAggressive.ev > passive.ev + STRATEGY.evMargin * pot ? bestAggressive : passive;

  const publicOptions: EvOption[] = options.map(({ action, amount, ev, foldChance: f }) => ({
    action,
    amount,
    ev: Math.round(ev * 10) / 10,
    ...(f !== undefined ? { foldChance: f } : {}),
  }));
  return { advice: explain(choice, { pot, call, equity, heroStack, heroClass, R }), options: publicOptions };
}

function explain(
  c: Candidate,
  s: { pot: number; call: number; equity: number; heroStack: number; heroClass: string; R: number },
): Advice {
  const { pot, call, equity, heroStack } = s;
  const win = `You win ${pct(equity)}`;
  if (c.action === "bet" || c.action === "raise") {
    const F = c.foldChance ?? 0;
    const eqC = c.equityCalled ?? equity;
    const kind: AdviceKind = eqC >= 0.5 ? "value" : s.heroClass === "draw" ? "semi-bluff" : "bluff";
    const allIn = c.amount >= heroStack;
    const label = allIn ? "All-in" : c.action === "bet" ? "Bet" : "Raise";
    const breakEven = c.amount / (pot + c.amount);
    const reason =
      kind === "value"
        ? allIn
          ? `${win} · the pot is big next to your money`
          : `${win} · worse hands will still pay you`
        : kind === "semi-bluff"
          ? `Bet your draw · they fold about ${pct(F)} · you win ${pct(eqC)} if called`
          : `Bluff · they fold about ${pct(F)} · works above ${pct(breakEven)}`;
    return { action: c.action, label, sizeTo: c.amount, reason, kind, foldChance: F, breakEvenFold: breakEven };
  }
  if (c.action === "check") {
    return {
      action: "check",
      label: "Check",
      reason: equity >= 0.5 ? `${win} · if you bet, only better hands call` : `${win} · they rarely fold, a bluff won't work`,
    };
  }
  const need = call / (pot + call);
  if (c.action === "call") {
    return {
      action: "call",
      label: call >= heroStack ? "All-in" : "Call",
      reason: `${win} · calling needs ${pct(need)} · worth it`,
    };
  }
  return {
    action: "fold",
    label: "Fold",
    reason:
      equity >= need
        ? `${win} · calling needs ${pct(need)} · close, but you act first`
        : `${win} · calling needs ${pct(need)} · not enough`,
  };
}


