import type { Card } from "./cards";
import { cardToInt } from "./cards";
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
};

let STRATEGY: StrategyParams = { ...DEFAULT_STRATEGY };

export function setStrategy(p: Partial<StrategyParams> | null): void {
  STRATEGY = { ...DEFAULT_STRATEGY, ...(p ?? {}) };
}

export function getStrategy(): StrategyParams {
  return STRATEGY;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** "top 7%" style, never "top 0%". */
const top = (x: number) => `${Math.max(1, Math.round(x * 100))}%`;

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
}

export function decidePreflop(p: PreflopInput): Advice {
  const { hero, heroSeat, ctx, reading, pot, toCall, heroStack, equity } = p;
  const hand = handPercentile(hero);
  const yours = `yours top ${top(hand)}`;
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
    const big = `Big share of your chips · need ${pct(need)} · you win ${pct(equity)}`;
    return equity >= need ? callAdvice(big) : fold(`${big} · short`);
  }

  if (toCall <= 0) {
    // Big blind after everyone just called.
    return hand <= 0.12
      ? raiseTo(currentBet * (3 + reading.limpers), `Big blind · no raise · ${yours} · strong`)
      : { action: "check", label: "Check", reason: `Big blind · no raise · ${yours} · see the flop free` };
  }

  if (reading.preflopRaises === 0) {
    const behind = playersBehind(ctx, heroSeat);
    const openTop = Math.min(0.9, openRange(behind) * STRATEGY.openScale);
    const seat = `${behind} still to act`;
    if (reading.limpers > 0) {
      const callers = reading.limpers === 1 ? "1 caller" : `${reading.limpers} callers`;
      if (hand <= openTop * 0.6) return raiseTo(currentBet * (3 + reading.limpers), `${callers} · ${yours} · strong`);
      if (hand <= Math.min(openTop * 1.2, 0.35) && behind <= 3)
        return callAdvice(`${callers} · cheap from a late seat · ${yours}`);
      return fold(`${seat} · play top ${top(openTop * 0.6)} · ${yours}`);
    }
    if (hand <= openTop) return raiseTo(currentBet * 2.5, `${seat} · play top ${top(openTop)} · ${yours}`);
    return fold(`${seat} · play top ${top(openTop)} · ${yours}`);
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
    const theirs = `Raiser plays top ${top(raiserTop)} · ${yours}`;
    if (hand <= reraise) return raiseTo(currentBet * (inPosition ? 3 : 3.5), `${theirs} · re-raise`);
    if (hand <= callTop)
      return callAdvice(`${theirs} · ${isBB ? "big blind discount" : inPosition ? "you act after" : "worth a call"}`);
    return fold(`${theirs} · not strong enough`);
  }

  // Facing a re-raise (or more).
  const theirs = `Re-raiser plays top ${top(raiserTop)} · ${yours}`;
  if (hand <= Math.max(0.02, raiserTop * 0.35)) return raiseTo(currentBet * 2.3, `${theirs} · raise again`);
  if (hand <= Math.max(0.04, raiserTop * (inPosition ? 1.1 : 0.8))) return callAdvice(`${theirs} · worth a call`);
  return fold(`${theirs} · not strong enough`);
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
}

interface Candidate extends EvOption {
  equityCalled?: number;
}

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
      let folds = 0;
      for (let i = 0; i < r.cum.length; i++) {
        const w = i === 0 ? r.cum[0] : r.cum[i] - r.cum[i - 1];
        folds += w * fold(i);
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

  if (toCall <= 0) {
    options.push({ action: "check", amount: 0, ev: R * equity * pot });
    for (const f of STRATEGY.betSizes) aggressive("bet", f * pot);
  } else {
    options.push({ action: "fold", amount: 0, ev: 0 });
    const Rc = call >= heroStack ? 1 : R;
    options.push({ action: "call", amount: call, ev: Rc * equity * (pot + call) - call });
    if (heroStack > call) for (const f of STRATEGY.raiseSizes) aggressive("raise", call + f * (pot + call));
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
          ? `${win} · pot is big next to your chips`
          : `${win} · worse hands still call`
        : kind === "semi-bluff"
          ? `Betting your draw · folds ~${pct(F)} · ${pct(eqC)} if called`
          : `Bluff · folds ~${pct(F)} · needs only ${pct(breakEven)}`;
    return { action: c.action, label, sizeTo: c.amount, reason, kind, foldChance: F, breakEvenFold: breakEven };
  }
  if (c.action === "check") {
    return {
      action: "check",
      label: "Check",
      reason: equity >= 0.5 ? `${win} · a bet only gets called by better` : `${win} · too few folds to bluff`,
    };
  }
  const need = call / (pot + call);
  if (c.action === "call") {
    return {
      action: "call",
      label: call >= heroStack ? "All-in" : "Call",
      reason: `Need to win ${pct(need)} to call · you win ${pct(equity)} · calling pays`,
    };
  }
  return {
    action: "fold",
    label: "Fold",
    reason:
      equity >= need
        ? `${win} · need ${pct(need)} · acting first costs you`
        : `Need to win ${pct(need)} to call · you win ${pct(equity)} · not enough`,
  };
}


