import { type Card, isCard } from "./cards";
import { decidePostflop, decidePreflop, type Advice, type EvOption } from "./decide";
import { calculateEquity, exactEquityHeadsUp, type EquityResult } from "./equity";
import { describeHand } from "./evaluator";
import { findOuts, type OutsResult } from "./outs";
import {
  actsLast,
  buildRange,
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
  if (b.playerStats !== undefined) {
    const stats = b.playerStats;
    if (!Array.isArray(stats) || stats.length > 10) return "playerStats must be an array of at most 10 entries";
    for (const s of stats) {
      const { seat, hands, vpip, pfr } = (s ?? {}) as Record<string, unknown>;
      const count = (x: unknown) => Number.isInteger(x) && (x as number) >= 0;
      if (!isSeat(seat) || !count(hands) || !count(vpip) || !count(pfr)) return "playerStats entries need seat, hands, vpip, pfr";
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
  const average = `average hand wins ${pct(fairShare)}`;
  const need = pct(potOdds);
  const needToCall = `Need to win ${need} to call`;

  /** Bet/raise advice sized in chips to add now, capped at the stack. */
  const aggressive = (action: "bet" | "raise", amount: number, reason: string): Advice => {
    const size = Math.max(1, Math.min(heroStack, Math.round(amount)));
    if (size >= heroStack) {
      return { action, label: "All-in", sizeTo: heroStack, reason: `${win} · pot is big next to your chips` };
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
        ? aggressive("raise", pot, `${win} · ${average} · ahead`)
        : check(`${win} · ${average} · see the flop free`);
    }
    const bigCall = call >= heroStack * 0.25;
    if (bigCall) {
      const big = `Big share of your chips · need ${need} · you win ${pct(equity)}`;
      if (equity >= potOdds + 0.2 && heroStack > call) return aggressive("raise", heroStack, big);
      if (equity >= potOdds) return callAdvice(big);
      return fold(`${big} · short`);
    }
    if (edge >= 0.08 && heroStack > call) return aggressive("raise", call + (pot + call), `${win} · ${average} · well ahead`);
    if (edge >= 0.01) return callAdvice(`${win} · ${average} · a little ahead`);
    return fold(`${win} · ${average} · ${edge >= -0.02 ? "close, not enough" : "not enough"}`);
  }

  // Flop, turn, river.
  const strong = Math.min(0.72, Math.max(0.3, fairShare * 1.45));
  if (toCall <= 0) {
    return equity >= strong
      ? aggressive("bet", pot * 0.66, `${win} · ${average} · ahead`)
      : check(`${win} · ${average} · no need to bet`);
  }

  const raiseBar = Math.max(strong, potOdds + 0.25);
  if (equity >= raiseBar && heroStack > call) {
    return aggressive("raise", call + 0.75 * (pot + call), `${win} · need ${need} to call · well ahead`);
  }
  if (equity >= potOdds) return callAdvice(`${needToCall} · you win ${pct(equity)} · calling pays`);
  const close = street !== "river" && equity >= potOdds * 0.8;
  return fold(`${needToCall} · you win ${pct(equity)} · ${close ? "just short" : "not enough"}`);
}

export function streetForBoard(board: Card[]): "preflop" | "flop" | "turn" | "river" {
  return board.length === 0 ? "preflop" : board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
}

interface OpponentModel {
  ctx: TableContext | null;
  reading: HandReading | null;
  reads: OpponentReadSummary[];
  /** One range per opponent still in the hand (any two cards when unknown). */
  ranges: WeightedRange[];
  /** True when at least one opponent's actions narrowed their range. */
  narrowed: boolean;
}

function buildModel(req: AnalyzeRequest): OpponentModel {
  const ctx =
    req.buttonSeat !== undefined && req.liveSeats ? { buttonSeat: req.buttonSeat, liveSeats: req.liveSeats } : null;
  const reading =
    req.history && req.heroSeat !== undefined
      ? readOpponents(req.history, req.heroSeat, ctx ?? undefined, req.playerStats)
      : null;

  const opponentReads = (reading?.reads ?? []).slice(0, req.opponents);
  while (opponentReads.length < req.opponents) opponentReads.push(unknownRead());

  const reads: OpponentReadSummary[] = [];
  const ranges: WeightedRange[] = [];
  let narrowed = false;
  for (const read of opponentReads) {
    const range = buildRange(read, req.board, req.hero) ?? buildRange(unknownRead(), req.board, req.hero)!;
    ranges.push(range);
    if (range.share < 0.999) narrowed = true;
    if (read.seat >= 0) reads.push({ seat: read.seat, summary: describeRead(read), rangeShare: range.share });
  }
  return { ctx, reading, reads, ranges, narrowed };
}

/** Exact heads-up on the turn/river; Monte Carlo otherwise. */
function equityAgainst(req: AnalyzeRequest, ranges: WeightedRange[] | null, opponents: number, iterations?: number): EquityResult {
  if (opponents === 1 && req.board.length >= 4) return exactEquityHeadsUp(req.hero, req.board, ranges?.[0] ?? null);
  return calculateEquity(req.hero, req.board, opponents, { ranges: ranges ?? undefined, iterations });
}

function decapitalize(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

export function analyze(req: AnalyzeRequest): AnalyzeResponse {
  const start = Date.now();
  const street = streetForBoard(req.board);
  const model = buildModel(req);

  const vsRandom = equityAgainst(req, null, req.opponents);
  let eq = vsRandom;
  let equityVsRandom: number | null = null;
  if (model.narrowed) {
    try {
      eq = equityAgainst(req, model.ranges, req.opponents);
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
          })
        : adviseAction(eq.equity, req, street);
  } else {
    try {
      const decision = decidePostflop({
        hero: req.hero,
        board: req.board,
        pot: req.pot,
        toCall: req.toCall,
        heroStack: req.heroStack,
        ranges: model.ranges,
        equity: eq.equity,
        realization: inPosition === null ? 1 : inPosition ? 1.05 : 0.9,
        equityAgainst: (ranges) => equityAgainst(req, ranges, ranges.length, 8000).equity,
      });
      advice = decision.advice;
      options = [...decision.options].sort((a, b) => b.ev - a.ev);
    } catch {
      advice = adviseAction(eq.equity, req, street);
    }
    if (equityVsRandom !== null) advice.reason = `Given their bets · ${decapitalize(advice.reason)}`;
  }

  const call = Math.min(req.toCall, req.heroStack);
  const potOdds = call > 0 ? call / (req.pot + call) : null;
  const callEv = call > 0 ? eq.equity * (req.pot + call) - call : null;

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
    ms: Date.now() - start,
  };
}
