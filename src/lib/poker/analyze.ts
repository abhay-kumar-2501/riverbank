import { type Card, isCard } from "./cards";
import { calculateEquity } from "./equity";
import { describeHand } from "./evaluator";
import { findOuts, type OutsResult } from "./outs";
import {
  buildRange,
  describeRead,
  readOpponents,
  type HistoryEntry,
  type WeightedRange,
} from "./ranges";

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
}

export interface OpponentReadSummary {
  seat: number;
  /** e.g. "3-bet · bet the flop" */
  summary: string;
  /** Share of all starting hands their actions still allow, 0..1. */
  rangeShare: number;
}

export type AdviceAction = "fold" | "check" | "call" | "bet" | "raise";

export interface Advice {
  action: AdviceAction;
  label: string;
  reason: string;
  /**
   * Suggested chips to put in now when betting or raising, capped at your
   * stack (equal to the bet size on the flop, turn and river).
   */
  sizeTo?: number;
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

  // Plain-English building blocks: every reason is 1–2 short sentences.
  const win = `You win ${pct(equity)} of the time`;
  const average = `an average hand wins ${pct(fairShare)} with ${players} players`;
  const need = pct(potOdds);

  /**
   * Bet/raise advice sized in chips to put in now, capped at the stack.
   * `facts` is the first sentence; `why` the second, swapped for an
   * all-in sentence when the size reaches the stack.
   */
  const aggressive = (action: "bet" | "raise", amount: number, facts: string, why: string): Advice => {
    const size = Math.max(1, Math.min(heroStack, Math.round(amount)));
    if (size >= heroStack) {
      return {
        action,
        label: "All-in",
        sizeTo: heroStack,
        reason: `${facts} You're ahead, and the pot is big next to your chips, so put them all in.`,
      };
    }
    return {
      action,
      label: action === "bet" && street !== "preflop" ? "Bet" : "Raise",
      sizeTo: size,
      reason: `${facts} ${why}`,
    };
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
        ? aggressive("raise", pot, `${win}; ${average}.`, "You're ahead, so raise.")
        : check(`${win}; ${average}. Check and see the flop for free.`);
    }
    const bigCall = call >= heroStack * 0.25;
    if (bigCall) {
      if (equity >= potOdds + 0.2 && heroStack > call)
        return aggressive(
          "raise",
          heroStack,
          `This costs a big part of your chips, but you only need to win ${need} of the time and you win ${pct(equity)}.`,
          "Put in all your chips.",
        );
      if (equity >= potOdds)
        return callAdvice(
          `This costs a big part of your chips. You need to win ${need} of the time to make it worth it, and you win ${pct(equity)}, so call.`,
        );
      return fold(
        `This costs a big part of your chips. You need to win ${need} of the time, but you only win ${pct(equity)}, so fold.`,
      );
    }
    if (edge >= 0.08 && heroStack > call)
      return aggressive("raise", call + (pot + call), `${win}; ${average}.`, "You're well ahead, so raise.");
    if (edge >= 0.01)
      return callAdvice(`${win}; ${average}. That's a little better than average, so call and see the flop.`);
    return fold(
      edge >= -0.02
        ? `${win}; ${average}. It's close, but fold and save your chips.`
        : `${win}; ${average}. That's below average, so fold and save your chips.`,
    );
  }

  // Flop, turn, river.
  const strong = Math.min(0.72, Math.max(0.3, fairShare * 1.45));
  if (toCall <= 0) {
    return equity >= strong
      ? aggressive("bet", pot * 0.66, `${win}; ${average}.`, "You're ahead, so bet to win more chips.")
      : check(`${win}; ${average}. You're not far enough ahead to bet, so check.`);
  }

  const raiseBar = Math.max(strong, potOdds + 0.25);
  if (equity >= raiseBar && heroStack > call) {
    return aggressive(
      "raise",
      call + 0.75 * (pot + call),
      `${win}, and calling only needs ${need} to break even.`,
      "You're well ahead, so raise to win more chips.",
    );
  }
  if (equity >= potOdds) {
    return callAdvice(
      `Calling ${call} into a pot of ${pot} needs you to win ${need} of the time. ${win}, so calling pays off.`,
    );
  }
  const close = street !== "river" && equity >= potOdds * 0.8;
  return fold(
    close
      ? `Calling needs you to win ${need} of the time and you win ${pct(equity)}, just short. Fold, unless hitting your card would win you a lot more chips later.`
      : `Calling needs you to win ${need} of the time, but you only win ${pct(equity)}. Fold.`,
  );
}

export function streetForBoard(board: Card[]): "preflop" | "flop" | "turn" | "river" {
  return board.length === 0 ? "preflop" : board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
}

/** Ranges for opponents whose actions narrow what they hold. */
function opponentRanges(req: AnalyzeRequest): { reads: OpponentReadSummary[]; ranges: WeightedRange[] } {
  if (!req.history || req.heroSeat === undefined) return { reads: [], ranges: [] };
  const reads: OpponentReadSummary[] = [];
  const ranges: WeightedRange[] = [];
  const opponentReads = readOpponents(req.history, req.heroSeat).slice(0, req.opponents);
  for (const read of opponentReads) {
    const range = buildRange(read, req.board, req.hero);
    const narrowed = range !== null && range.share < 0.999;
    reads.push({ seat: read.seat, summary: describeRead(read), rangeShare: range ? range.share : 1 });
    if (narrowed) ranges.push(range);
  }
  return { reads, ranges };
}

export function analyze(req: AnalyzeRequest): AnalyzeResponse {
  const start = Date.now();
  const street = streetForBoard(req.board);
  const { reads, ranges } = opponentRanges(req);

  let eq = calculateEquity(req.hero, req.board, req.opponents);
  let equityVsRandom: number | null = null;
  if (ranges.length > 0) {
    try {
      const ranged = calculateEquity(req.hero, req.board, req.opponents, { ranges });
      equityVsRandom = eq.equity;
      eq = ranged;
    } catch {
      // Ranges too tight to deal together: fall back to random hands.
    }
  }

  const call = Math.min(req.toCall, req.heroStack);
  const potOdds = call > 0 ? call / (req.pot + call) : null;
  const callEv = call > 0 ? eq.equity * (req.pot + call) - call : null;
  const advice = adviseAction(eq.equity, req, street);
  if (equityVsRandom !== null) {
    advice.reason = `Based on how they've bet so far: ${advice.reason}`;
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
    reads,
    ms: Date.now() - start,
  };
}
