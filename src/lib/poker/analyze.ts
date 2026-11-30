/**
 * The engine behind POST /api/analyze. One call turns a table snapshot into
 * odds and a suggested move, in this order:
 *
 *  1. Opponent ranges (ranges.ts, model.ts): Bayesian reads from the hand's
 *     action history, sharpened by the learned opponent-action model.
 *  2. Chance to win (equity.ts): exact heads-up on the turn and river, Monte
 *     Carlo otherwise, with a 95% margin.
 *  3. Advice (decide.ts): position charts and the facing-a-raise model before
 *     the flop; expected value with fold equity after it.
 *  4. Learned override (learned.ts): replaces the advice only when the
 *     rollout-trained model predicts a gain above its margin (2 big blinds as
 *     shipped), subject to the safety guards below.
 *
 * Method and accuracy: docs/strategy-model.md and docs/training-report.md.
 */
import { cardToInt, type Card, isCard } from "./cards";
import { decidePostflop, decidePreflop, getStrategy, type Advice, type EvOption } from "./decide";
import { calculateEquity, exactEquityHeadsUp, type EquityResult } from "./equity";
import { describeHand } from "./evaluator";
import { boardTexture, drawType } from "./features";
import {
  candidateMoves,
  decisionMargin,
  getDecisionModel,
  opponentAggression,
  scoreMoves,
  type Candidate,
  type DecisionContext,
} from "./learned";
import { attachRows, buildModelRange, foldModel, foldShift, getActionModel, heroBoardPct, type ModelRead } from "./model";
import { findOuts, type OutsResult } from "./outs";
import {
  actsLast,
  blindSeats,
  buildRange,
  handPercentile,
  playersBehind,
  roleFor,
  describeRead,
  readOpponents,
  unknownRead,
  type HandReading,
  type HistoryEntry,
  type PlayerStat,
  type TableContext,
  type WeightedRange,
} from "./ranges";

export type { Advice, AdviceAction, AdviceKind, EvOption } from "./decide";

export interface AnalyzeRequest {
  hero: Card[];
  board: Card[];
  /** Opponents still in the hand. */
  opponents: number;
  /** Total chips in the middle, including bets made this street. */
  pot: number;
  /** Chips you must add to call (0 when you can check). */
  toCall: number;
  heroStack: number;
  /**
   * Optional: this hand's action log, oldest first. When given (with
   * heroSeat), each opponent's actions narrow the hands they're assumed to hold.
   */
  history?: HistoryEntry[];
  heroSeat?: number;
  /** Optional: dealer button seat. With liveSeats, enables position-aware advice. */
  buttonSeat?: number;
  /** Optional: every seat dealt into this hand (folded players included). */
  liveSeats?: number[];
  /** Optional: session counts per player, to adapt to loose or tight players. */
  playerStats?: PlayerStat[];
  /** Optional: current chip stacks by seat (enables stack-depth reads). */
  stacks?: Record<string, number>;
}

export interface OpponentReadSummary {
  seat: number;
  /** e.g. "3-bet · bet the flop" */
  summary: string;
  /** Share of all starting hands their actions still allow, 0..1. */
  rangeShare: number;
}

export interface AnalyzeResponse {
  handName: string;
  equity: number;
  win: number;
  tie: number;
  iterations: number;
  /** Your fair share if every hand were equal: 1 / players in hand. */
  fairShare: number;
  outs: OutsResult | null;
  /** toCall / (pot + toCall): the equity a call needs to break even. */
  potOdds: number | null;
  /** Expected chips from calling, ignoring future betting. */
  callEv: number | null;
  advice: Advice;
  /**
   * Equity if every opponent held a random hand. Only set when `history`
   * narrowed at least one opponent's range, so you can compare the two.
   */
  equityVsRandom: number | null;
  /** What each opponent's actions suggest (empty without `history`). */
  reads: OpponentReadSummary[];
  /** 95% margin of error on `equity`, e.g. 0.006 = ±0.6 points (0 when exact). */
  equityMargin: number;
  /** True when every possibility was counted (heads-up on the turn or river). */
  exact: boolean;
  /** Whether you act last after the flop (null when seats are unknown). */
  inPosition: boolean | null;
  /** After the flop: average chips won by each option, best first. */
  options: EvOption[];
  /** Learned-decision details (only with history and seats). */
  decision?: DecisionInfo;
  ms: number;
}

const STREET_NAMES = ["preflop", "flop", "turn", "river"];
const HISTORY_TYPES = ["post", "fold", "check", "call", "bet", "raise"];

function validateHistory(h: unknown): HistoryEntry[] | string {
  if (!Array.isArray(h) || h.length > 300) return "history must be an array of at most 300 entries";
  for (const e of h) {
    if (!e || typeof e !== "object") return "history entries must be objects";
    const { seat, street, type, to } = e as Record<string, unknown>;
    if (!Number.isInteger(seat) || (seat as number) < 0 || (seat as number) > 9) return "history seat must be 0-9";
    if (typeof street !== "string" || !STREET_NAMES.includes(street)) return "history street is invalid";
    if (typeof type !== "string" || !HISTORY_TYPES.includes(type)) return "history type is invalid";
    if (typeof to !== "number" || !Number.isFinite(to) || to < 0) return "history to must be a non-negative number";
  }
  return h as HistoryEntry[];
}

export function validateRequest(body: unknown): AnalyzeRequest | string {
  if (!body || typeof body !== "object") return "Body must be a JSON object";
  const b = body as Record<string, unknown>;
  const hero = b.hero;
  const board = b.board;
  if (!Array.isArray(hero) || hero.length !== 2 || !hero.every(isCard)) return "hero must be 2 cards";
  if (!Array.isArray(board) || ![0, 3, 4, 5].includes(board.length) || !board.every(isCard))
    return "board must be 0, 3, 4 or 5 cards";
  if (new Set([...hero, ...board]).size !== hero.length + board.length) return "Duplicate cards";
  const nums = ["opponents", "pot", "toCall", "heroStack"] as const;
  for (const k of nums) {
    if (typeof b[k] !== "number" || !Number.isFinite(b[k]) || (b[k] as number) < 0)
      return `${k} must be a non-negative number`;
  }
  const opponents = b.opponents as number;
  if (!Number.isInteger(opponents) || opponents < 1 || opponents > 9) return "opponents must be 1-9";
  const req: AnalyzeRequest = {
    hero: hero as Card[],
    board: board as Card[],
    opponents,
    pot: b.pot as number,
    toCall: b.toCall as number,
    heroStack: b.heroStack as number,
  };
  if (b.history !== undefined) {
    const history = validateHistory(b.history);
    if (typeof history === "string") return history;
    const heroSeat = b.heroSeat;
    if (!Number.isInteger(heroSeat) || (heroSeat as number) < 0 || (heroSeat as number) > 9)
      return "heroSeat (0-9) is required with history";
    req.history = history;
    req.heroSeat = heroSeat as number;
  }
  const isSeat = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 9;
  if (b.buttonSeat !== undefined || b.liveSeats !== undefined) {
    if (!isSeat(b.buttonSeat)) return "buttonSeat must be 0-9";
    const live = b.liveSeats;
    if (!Array.isArray(live) || live.length < 2 || live.length > 10 || !live.every(isSeat))
      return "liveSeats must list 2-10 seats (0-9)";
    if (!live.includes(b.buttonSeat)) return "liveSeats must include buttonSeat";
    req.buttonSeat = b.buttonSeat as number;
    req.liveSeats = live as number[];
  }
  if (b.stacks !== undefined) {
    const st = b.stacks;
    if (!st || typeof st !== "object" || Array.isArray(st)) return "stacks must map seat → chips";
    for (const [k, v] of Object.entries(st as Record<string, unknown>)) {
      if (!isSeat(Number(k)) || typeof v !== "number" || !Number.isFinite(v) || v < 0) return "stacks must map seat (0-9) → chips";
    }
    req.stacks = st as Record<string, number>;
  }
  if (b.playerStats !== undefined) {
    const stats = b.playerStats;
    if (!Array.isArray(stats) || stats.length > 10) return "playerStats must be an array of at most 10 entries";
    for (const s of stats) {
      const { seat, hands, vpip, pfr } = (s ?? {}) as Record<string, unknown>;
      const count = (x: unknown) => Number.isInteger(x) && (x as number) >= 0;
      if (!isSeat(seat) || !count(hands) || !count(vpip) || !count(pfr)) return "playerStats entries need seat, hands, vpip, pfr";
      const { postBets, postCalls } = (s ?? {}) as Record<string, unknown>;
      if ((postBets !== undefined && !count(postBets)) || (postCalls !== undefined && !count(postCalls)))
        return "playerStats postBets/postCalls must be counts";
      const { postFaced, postFolds } = (s ?? {}) as Record<string, unknown>;
      if ((postFaced !== undefined && !count(postFaced)) || (postFolds !== undefined && !count(postFolds)))
        return "playerStats postFaced/postFolds must be counts";
      if (postFolds !== undefined && (postFaced === undefined || (postFolds as number) > (postFaced as number)))
        return "playerStats must have postFolds ≤ postFaced";
      if ((vpip as number) > (hands as number) || (pfr as number) > (vpip as number)) return "playerStats must have pfr ≤ vpip ≤ hands";
    }
    req.playerStats = stats as PlayerStat[];
  }
  return req;
}

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

/**
 * Simple, explainable heuristic built on equity vs random hands. It is a
 * learning aid, not a solver: it ignores ranges, position and future betting.
 *
 * Preflop, small calls are judged against your fair share (1 / players)
 * rather than raw pot odds: the pot is tiny before the action closes and
 * most "opponents" will fold, so pot odds there say fold to nearly every
 * hand. Big preflop calls (a quarter of your stack or more) and every
 * decision on later streets use pot odds.
 */
export function adviseAction(
  equity: number,
  req: AnalyzeRequest,
  street: "preflop" | "flop" | "turn" | "river",
): Advice {
  const players = req.opponents + 1;
  const fairShare = 1 / players;
  // How far above your fair share you are, on a 0 (fair) → 1 (sure win) scale.
  // Unlike equity / fairShare, this stays comparable from heads-up to 10-handed.
  const edge = (equity - fairShare) / (1 - fairShare);
  const { pot, toCall, heroStack } = req;
  const call = Math.min(toCall, heroStack);
  const potOdds = call > 0 ? call / (pot + call) : 0;

  // Phrase style: short fragments joined by " · ", no ending period.
  const win = `You win ${pct(equity)}`;
  // "You win 40% (average 17%)": your chance next to an average hand's at this table.
  const vsAverage = `You win ${pct(equity)} (average ${pct(fairShare)})`;
  const need = pct(potOdds);
  const needToCall = `${win} · calling needs ${need}`;

  /** Bet/raise advice sized in chips to add now, capped at the stack. */
  const aggressive = (action: "bet" | "raise", amount: number, reason: string): Advice => {
    const size = Math.max(1, Math.min(heroStack, Math.round(amount)));
    if (size >= heroStack) {
      return { action, label: "All-in", sizeTo: heroStack, reason: `${win} · the pot is big next to your money` };
    }
    return { action, label: action === "bet" && street !== "preflop" ? "Bet" : "Raise", sizeTo: size, reason };
  };
  const check = (reason: string): Advice => ({ action: "check", label: "Check", reason });
  const callAdvice = (reason: string): Advice => ({
    action: "call",
    label: call >= heroStack ? "All-in" : "Call",
    reason,
  });
  const fold = (reason: string): Advice => ({ action: "fold", label: "Fold", reason });

  if (street === "preflop") {
    if (toCall <= 0) {
      // Big blind's option after everyone just called.
      return edge >= 0.1
        ? aggressive("raise", pot, `${vsAverage} · ahead`)
        : check("No one raised · see the first 3 shared cards free");
    }
    const bigCall = call >= heroStack * 0.25;
    if (bigCall) {
      const big = `Big part of your money · you win ${pct(equity)} · need ${need}`;
      if (equity >= potOdds + 0.2 && heroStack > call) return aggressive("raise", heroStack, big);
      if (equity >= potOdds) return callAdvice(big);
      return fold(`Big part of your money · you win only ${pct(equity)} · need ${need}`);
    }
    if (edge >= 0.08 && heroStack > call) return aggressive("raise", call + (pot + call), `${vsAverage} · well ahead`);
    if (edge >= 0.01) return callAdvice(`${vsAverage} · a little ahead`);
    return fold(`${vsAverage} · ${edge >= -0.02 ? "close, not enough" : "not enough"}`);
  }

  // Flop, turn, river.
  const strong = Math.min(0.72, Math.max(0.3, fairShare * 1.45));
  if (toCall <= 0) {
    return equity >= strong
      ? aggressive("bet", pot * 0.66, `${vsAverage} · ahead`)
      : check(`${vsAverage} · no need to bet`);
  }

  const raiseBar = Math.max(strong, potOdds + 0.25);
  if (equity >= raiseBar && heroStack > call) {
    return aggressive("raise", call + 0.75 * (pot + call), `${needToCall} · well ahead`);
  }
  if (equity >= potOdds) return callAdvice(`${needToCall} · worth it`);
  const close = street !== "river" && equity >= potOdds * 0.8;
  return fold(`${needToCall} · ${close ? "just short" : "not enough"}`);
}

export function streetForBoard(board: Card[]): "preflop" | "flop" | "turn" | "river" {
  return board.length === 0 ? "preflop" : board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
}

export interface OpponentModel {
  ctx: TableContext | null;
  reading: HandReading | null;
  reads: OpponentReadSummary[];
  /** One range per opponent still in the hand (any two cards when unknown). */
  ranges: WeightedRange[];
  /** True when at least one opponent's actions narrowed their range. */
  narrowed: boolean;
}

/** Opponent ranges for a request (exported for the simulator's accuracy checks). */
export function buildOpponentModel(req: AnalyzeRequest): OpponentModel {
  const ctx =
    req.buttonSeat !== undefined && req.liveSeats ? { buttonSeat: req.buttonSeat, liveSeats: req.liveSeats } : null;
  const reading =
    req.history && req.heroSeat !== undefined
      ? readOpponents(req.history, req.heroSeat, ctx ?? undefined, req.playerStats)
      : null;

  let opponentReads: ModelRead[] = (reading?.reads ?? []).slice(0, req.opponents);
  const startStacks = startingStacks(req);
  if (getActionModel() && reading && req.history && req.heroSeat !== undefined) {
    opponentReads = attachRows(opponentReads, req.history, req.board, req.heroSeat, ctx ?? undefined, startStacks, req.playerStats ?? []);
  }
  while (opponentReads.length < req.opponents) opponentReads.push(unknownRead());

  const reads: OpponentReadSummary[] = [];
  const ranges: WeightedRange[] = [];
  let narrowed = false;
  for (const read of opponentReads) {
    const range =
      (read.seat >= 0 ? buildModelRange(read, req.board, req.hero) : null) ??
      buildRange(read, req.board, req.hero) ??
      buildRange(unknownRead(), req.board, req.hero)!;
    ranges.push(range);
    if (range.share < 0.999) narrowed = true;
    if (read.seat >= 0) reads.push({ seat: read.seat, summary: describeRead(read), rangeShare: range.share });
  }
  return { ctx, reading, reads, ranges, narrowed };
}

/** Chips behind for each opponent who has not folded (empty when stacks are unknown). */
function opponentStacks(req: AnalyzeRequest): number[] {
  if (!req.stacks) return [];
  const folded = new Set((req.history ?? []).filter((e) => e.type === "fold").map((e) => e.seat));
  return Object.entries(req.stacks)
    .filter(([seat]) => Number(seat) !== req.heroSeat && !folded.has(Number(seat)))
    .map(([, chips]) => chips);
}

/** Starting stacks for this hand: current stacks plus what each seat has put in. */
export function startingStacks(req: AnalyzeRequest): Record<number, number> | undefined {
  if (!req.stacks) return undefined;
  const put = new Map<number, number>();
  const streetTo = new Map<string, number>();
  for (const e of req.history ?? []) {
    if (e.type === "post" || e.type === "call" || e.type === "bet" || e.type === "raise") {
      const key = `${e.street}:${e.seat}`;
      const prev = streetTo.get(key) ?? 0;
      put.set(e.seat, (put.get(e.seat) ?? 0) + Math.max(0, e.to - prev));
      streetTo.set(key, e.to);
    }
  }
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(req.stacks)) out[Number(k)] = v + (put.get(Number(k)) ?? 0);
  return out;
}

/** Exact heads-up on the turn/river; Monte Carlo otherwise. */
function equityAgainst(req: AnalyzeRequest, ranges: WeightedRange[] | null, opponents: number, iterations?: number): EquityResult {
  if (opponents === 1 && req.board.length >= 4) return exactEquityHeadsUp(req.hero, req.board, ranges?.[0] ?? null);
  return calculateEquity(req.hero, req.board, opponents, { ranges: ranges ?? undefined, iterations });
}

function decapitalize(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** Speed settings, used by the simulator to run many hands quickly. */
export interface AnalyzeOptions {
  iterations?: number;
  evIterations?: number;
  /** Return the learned-decision inputs (used by the simulator's rollouts). */
  withDecision?: boolean;
  /** Ignore the learned decision model (the simulator's baseline policy). */
  noLearned?: boolean;
}

export interface DecisionInfo {
  context: DecisionContext;
  moves: Candidate[];
  /** Predicted gain per move (big blinds), when the decision model is loaded. */
  gains: number[] | null;
  /** Which move the advice maps to. */
  chosen: number;
  /** True when the learned model changed the advice. */
  learned: boolean;
  /** Simulator-only extras (set only with `withDecision`, never in API responses). */
  sim?: { board: number[]; engineChosen: number };
}

/** Odds, opponent reads, scored options and a suggested move for one decision. */
export function analyze(req: AnalyzeRequest, opts: AnalyzeOptions = {}): AnalyzeResponse {
  const start = Date.now();
  const street = streetForBoard(req.board);
  const model = buildOpponentModel(req);

  const vsRandom = equityAgainst(req, null, req.opponents, opts.iterations);
  let eq = vsRandom;
  let equityVsRandom: number | null = null;
  if (model.narrowed) {
    try {
      eq = equityAgainst(req, model.ranges, req.opponents, opts.iterations);
      equityVsRandom = vsRandom.equity;
    } catch {
      // Ranges too tight to deal together: fall back to random hands.
    }
  }

  let inPosition: boolean | null = null;
  if (model.ctx && req.heroSeat !== undefined) {
    const others = model.reading?.reads.map((r) => r.seat) ?? model.ctx.liveSeats.filter((s) => s !== req.heroSeat);
    inPosition = actsLast(model.ctx, req.heroSeat, others);
  }

  let advice: Advice;
  let options: EvOption[] = [];
  if (street === "preflop") {
    advice =
      model.ctx && model.reading && req.heroSeat !== undefined
        ? decidePreflop({
            hero: req.hero,
            heroSeat: req.heroSeat,
            ctx: model.ctx,
            reading: model.reading,
            pot: req.pot,
            toCall: req.toCall,
            heroStack: req.heroStack,
            equity: eq.equity,
            opponents: req.opponents,
            bigBlind: Math.max(2, ...(req.history ?? []).filter((e) => e.type === "post").map((e) => e.to)),
            opponentStacks: opponentStacks(req),
          })
        : adviseAction(eq.equity, req, street);
  } else if (!model.reading) {
    // Without the action history every opponent looks like "any two cards",
    // which is mostly junk and makes folds look far likelier than they are.
    // Use the plain odds-based advice instead of expected-value betting.
    advice = adviseAction(eq.equity, req, street);
  } else {
    try {
      const remaining = [...model.reading.reads.map((r) => r.seat), req.heroSeat ?? -1];
      const roles = model.reading.reads
        .slice(0, model.ranges.length)
        .map((r) => roleFor(model.ctx, r.seat, remaining, model.reading!.lastRaiserSeat));
      const street3 = street as "flop" | "turn" | "river";
      const heroStreetTo =
        req.history!.filter((e) => e.street === street3 && e.seat === req.heroSeat).at(-1)?.to ?? 0;
      const seats = model.reading.reads.slice(0, model.ranges.length).map((r) => r.seat);
      const foldFor =
        foldModel(
          req.history!,
          req.board,
          req.heroSeat!,
          heroStreetTo,
          street3,
          seats,
          model.ranges,
          model.ctx ?? undefined,
          startingStacks(req),
          req.playerStats ?? [],
        ) ?? undefined;
      const decision = decidePostflop({
        hero: req.hero,
        board: req.board,
        pot: req.pot,
        toCall: req.toCall,
        heroStack: req.heroStack,
        ranges: model.ranges,
        equity: eq.equity,
        realization: inPosition === null ? 1 : inPosition ? getStrategy().realizeIP : getStrategy().realizeOOP,
        equityAgainst: (ranges) => equityAgainst(req, ranges, ranges.length, opts.evIterations ?? 8000).equity,
        roles,
        foldFor,
        foldShifts: seats.map((seat) => foldShift(req.playerStats?.find((st) => st.seat === seat))),
      });
      advice = decision.advice;
      options = [...decision.options].sort((a, b) => b.ev - a.ev);
    } catch {
      advice = adviseAction(eq.equity, req, street);
    }
    if (equityVsRandom !== null) advice.reason = `Based on their bets · ${decapitalize(advice.reason)}`;
  }

  const call = Math.min(req.toCall, req.heroStack);
  const potOdds = call > 0 ? call / (req.pot + call) : null;
  const callEv = call > 0 ? eq.equity * (req.pot + call) - call : null;

  let decision: (DecisionInfo & { override?: Advice }) | undefined;
  if (model.reading && req.history && req.heroSeat !== undefined) {
    decision = learnedDecision(req, model, street, eq.equity, vsRandom.equity, potOdds ?? 0, inPosition, options, advice, opts);
    if (decision.learned) advice = decision.override!;
  }

  return {
    handName: describeHand([...req.hero, ...req.board]),
    equity: eq.equity,
    win: eq.win,
    tie: eq.tie,
    iterations: eq.iterations,
    fairShare: 1 / (req.opponents + 1),
    outs: findOuts(req.hero, req.board),
    potOdds,
    callEv,
    advice,
    equityVsRandom,
    reads: model.reads,
    equityMargin: eq.margin,
    exact: eq.exact,
    inPosition,
    options,
    ...(decision && (opts.withDecision || decision.gains) ? { decision: stripOverride(decision) } : {}),
    ms: Date.now() - start,
  };
}

function stripOverride(d: DecisionInfo & { override?: Advice }): DecisionInfo {
  const { override: _unused, ...rest } = d;
  void _unused;
  return rest;
}

/** Smallest predicted gain (big blinds) ever allowed to override the advice; the model file's own margin applies above it. */
const LEARNED_MARGIN_FLOOR = 0.1;

// TEMPORARY wet-board guard. The decision model does not see board texture yet, so on a
// board with flush or straight draws it can trade a strong bet for a slow-play that gives
// free cards. Before the river on such a board, it may not replace a bet, raise or all-in
// with a check or call. Remove this block (and its test) once the model has texture features.
let wetBoardGuard = true;
/** Turn the wet-board guard off or on (the simulator compares both). */
export function setWetBoardGuard(on: boolean): void {
  wetBoardGuard = on;
}
// All-in limits. Against simulated players the model learned two all-ins that real players
// punish: shoving 100 big blinds preflop with big pairs (bots call too wide) and huge all-in
// bluffs on later streets (bots fold too often). The learned layer may not turn the engine's
// move into a preflop all-in above DEEP_SHOVE_BB, nor into an all-in bigger than
// OVERBET_SHOVE_POTS × pot when the hand wins less than half the time.
const DEEP_SHOVE_BB = 25;
const OVERBET_SHOVE_POTS = 1.5;
let deepShoveGuard = true;
/** Turn the all-in limits off or on (the simulator compares both). */
export function setDeepShoveGuard(on: boolean): void {
  deepShoveGuard = on;
}
function blockedShove(street: string, from: Candidate, to: Candidate, bigBlind: number, pot: number, streetTo: number, equity: number): boolean {
  if (!deepShoveGuard || to.id !== 5 || from.id === 5) return false;
  if (street === "preflop") return to.to > DEEP_SHOVE_BB * bigBlind;
  return equity < 0.5 && to.to - streetTo > OVERBET_SHOVE_POTS * pot;
}

// Preflop bluff limit, off by default. Against simulated players the model learned to re-raise
// middling hands it was told to fold (most often from the big blind). Strong real players
// rarely do this: on held-out Pluribus hands they re-raised 5 of the 572 hands it chose, and
// folded 467. But blocking those re-raises cost money at 6 of 7 simulated tables, including
// one whose players fold to a re-raise as often as real online players do (39% vs 36%), so
// the learned layer keeps them. When on, it may not turn a preflop fold into a raise.
let preflopBluffGuard = false;
/** Turn the preflop bluff limit on or off (the simulator compares both). */
export function setPreflopBluffGuard(on: boolean): void {
  preflopBluffGuard = on;
}
function blockedPreflopBluff(street: string, from: Candidate, to: Candidate): boolean {
  return preflopBluffGuard && street === "preflop" && from.id === 0 && to.id >= 2;
}

function blockedByWetBoard(street: string, board: number[], from: Candidate, to: Candidate): boolean {
  if (!wetBoardGuard || (street !== "flop" && street !== "turn")) return false;
  if (from.id < 2 || to.id !== 1) return false;
  const [, flushy, straighty] = boardTexture(board);
  return flushy >= 2 || straighty === 1;
}

function learnedDecision(
  req: AnalyzeRequest,
  model: OpponentModel,
  street: "preflop" | "flop" | "turn" | "river",
  equity: number,
  equityVsRandom: number,
  potOdds: number,
  inPosition: boolean | null,
  options: EvOption[],
  advice: Advice,
  opts: AnalyzeOptions,
): DecisionInfo & { override?: Advice } {
  const history = req.history!;
  const heroSeat = req.heroSeat!;
  const reading = model.reading!;
  const streetTo = history.filter((e) => e.street === street && e.seat === heroSeat).at(-1)?.to ?? 0;
  const bigBlind = Math.max(2, ...history.filter((e) => e.type === "post").map((e) => e.to));
  const currentBet = streetTo + req.toCall;
  const moves = candidateMoves({ street, pot: req.pot, toCall: req.toCall, stack: req.heroStack, streetTo, currentBet, bigBlind });
  const passive = options.find((o) => o.action === "check" || o.action === "call");
  const bets = options.filter((o) => o.action === "bet" || o.action === "raise").sort((a, b) => a.amount - b.amount);
  const shares = model.reads.map((r) => r.rangeShare);
  const heroI = req.hero.map(cardToInt);
  const boardI = req.board.map(cardToInt);
  const context: DecisionContext = {
    street,
    equity,
    equityVsRandom,
    potOdds,
    pot: req.pot,
    toCall: req.toCall,
    stack: req.heroStack,
    opponents: req.opponents,
    inPosition,
    handPct: handPercentile(req.hero),
    boardPct: boardI.length ? heroBoardPct(heroI[0], heroI[1], boardI) : -1,
    draw: boardI.length ? drawType(heroI[0], heroI[1], boardI) : 0,
    preflopRaises: reading.preflopRaises,
    limpers: reading.limpers,
    behind: model.ctx ? playersBehind(model.ctx, heroSeat) : -1,
    isBB: model.ctx ? blindSeats(model.ctx).bb === heroSeat : false,
    streetTo,
    passiveEv: passive?.ev ?? 0,
    bestBetEv: bets.length ? Math.max(...bets.map((b) => b.ev)) : 0,
    foldSmall: bets[0]?.foldChance ?? -1,
    foldLarge: bets.at(-1)?.foldChance ?? -1,
    oppAggression: opponentAggression(history, heroSeat, street),
    heroAggressor: reading.lastRaiserSeat === heroSeat,
    rangeMin: shares.length ? Math.min(...shares) : 1,
    rangeMean: shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : 1,
  };

  // Which menu move the current advice corresponds to.
  let chosen = moves.findIndex((m) => m.id === (advice.action === "fold" ? 0 : advice.action === "check" || advice.action === "call" ? 1 : -1));
  if (chosen < 0) {
    const to = streetTo + (advice.sizeTo ?? 0);
    chosen = moves.reduce((best, m, i) => (m.id >= 2 && (best < 0 || Math.abs(m.to - to) < Math.abs(moves[best].to - to)) ? i : best), -1);
    if (chosen < 0) chosen = moves.findIndex((m) => m.id === 1);
  }

  const sim = opts.withDecision ? { board: boardI, engineChosen: chosen } : undefined;
  const m = opts.noLearned ? null : getDecisionModel();
  if (!m) return { context, moves, gains: null, chosen, learned: false, sim };
  const gains = scoreMoves(m, context, moves, boardI);
  let best = chosen;
  gains.forEach((g, i) => {
    if (g > gains[best]) best = i;
  });
  const margin = Math.max(LEARNED_MARGIN_FLOOR, decisionMargin(m));
  if (best === chosen || gains[best] - gains[chosen] < margin) return { context, moves, gains, chosen, learned: false, sim };
  if (blockedByWetBoard(street, boardI, moves[chosen], moves[best])) return { context, moves, gains, chosen, learned: false, sim };
  if (blockedShove(street, moves[chosen], moves[best], bigBlind, req.pot, streetTo, equity)) return { context, moves, gains, chosen, learned: false, sim };
  if (blockedPreflopBluff(street, moves[chosen], moves[best])) return { context, moves, gains, chosen, learned: false, sim };

  const mv = moves[best];
  // Gains are in big blinds; say it that way so it reads right in any currency.
  const g = gains[best] - gains[chosen];
  const bbs = g >= 1 ? Math.round(g) : Math.max(0.1, Math.round(g * 10) / 10);
  const gain = `${bbs} big blind${bbs === 1 ? "" : "s"}`;
  const win = `You win ${Math.round(equity * 100)}%`;
  // Name both moves so "more" is never left hanging: "calling beats raising by 3 big blinds".
  const verb = (id: number) =>
    id === 0 ? "folding" : id === 1 ? (req.toCall > 0 ? "calling" : "checking") : id === 5 ? "going all-in" : currentBet === 0 ? "betting" : "raising";
  const base = moves[chosen];
  const sameKind = mv.id >= 2 && mv.id <= 4 && base.id >= 2 && base.id <= 4;
  const noun = currentBet === 0 ? "bet" : "raise";
  const beats = sameKind
    ? `a ${mv.to > base.to ? "bigger" : "smaller"} ${noun} beats a ${mv.to > base.to ? "smaller" : "bigger"} one by ${gain}`
    : `${verb(mv.id)} beats ${verb(base.id)} by ${gain}`;
  let override: Advice;
  if (mv.id === 0) override = { action: "fold", label: "Fold", reason: `${win} · ${beats}` };
  else if (mv.id === 1)
    override = req.toCall > 0
      ? { action: "call", label: req.toCall >= req.heroStack ? "All-in" : "Call", reason: `${win} · ${beats}` }
      : { action: "check", label: "Check", reason: `${win} · ${beats}` };
  else {
    const add = mv.to - streetTo;
    const isBet = currentBet === 0;
    override = {
      action: isBet ? "bet" : "raise",
      label: mv.id === 5 || add >= req.heroStack ? "All-in" : isBet && street !== "preflop" ? "Bet" : "Raise",
      sizeTo: Math.min(add, req.heroStack),
      kind: equity >= 0.5 ? "value" : context.draw > 0 ? "semi-bluff" : "bluff",
      reason: `${win} · ${beats}`,
    };
  }
  return { context, moves, gains, chosen: best, learned: true, override, sim };
}
