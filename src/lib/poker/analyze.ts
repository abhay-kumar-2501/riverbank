import { type Card, isCard } from "./cards";
import { calculateEquity } from "./equity";
import { describeHand } from "./evaluator";
import { findOuts, type OutsResult } from "./outs";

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
}

export type AdviceAction = "fold" | "check" | "call" | "bet" | "raise";

export interface Advice {
  action: AdviceAction;
  label: string;
  reason: string;
  /** Suggested total bet/raise size, when betting or raising. */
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
  ms: number;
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
  return {
    hero: hero as Card[],
    board: board as Card[],
    opponents,
    pot: b.pot as number,
    toCall: b.toCall as number,
    heroStack: b.heroStack as number,
  };
}

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

/**
 * Simple, explainable heuristic built on equity vs random hands. It is a
 * learning aid, not a solver: it ignores ranges, position and future betting.
 */
export function adviseAction(
  equity: number,
  req: AnalyzeRequest,
  street: "preflop" | "flop" | "turn" | "river",
): Advice {
  const players = req.opponents + 1;
  const fairShare = 1 / players;
  // "Strong" = clearly more than your fair share of the pot.
  const strong = Math.min(0.72, Math.max(0.3, fairShare * 1.45));
  const { pot, toCall, heroStack } = req;

  if (toCall <= 0) {
    if (equity >= strong) {
      const size = Math.max(1, Math.round(pot * (street === "preflop" ? 1 : 0.66)));
      return {
        action: "bet",
        label: street === "preflop" ? "Raise" : `Bet ~${size}`,
        sizeTo: size,
        reason: `${pct(equity)} equity is well above your fair share of ${pct(fairShare)} with ${players} players. Bet for value.`,
      };
    }
    return {
      action: "check",
      label: "Check",
      reason: `${pct(equity)} equity vs a fair share of ${pct(fairShare)}. Take the free card / keep the pot small.`,
    };
  }

  const call = Math.min(toCall, heroStack);
  const potOdds = call / (pot + call);
  const raiseBar = Math.max(strong, potOdds + 0.25);

  if (equity >= raiseBar && heroStack > toCall) {
    return {
      action: "raise",
      label: "Raise",
      reason: `${pct(equity)} equity beats the ${pct(potOdds)} you need to call by a wide margin. Raise for value.`,
    };
  }
  if (equity >= potOdds) {
    return {
      action: "call",
      label: call >= heroStack ? "Call (all-in)" : "Call",
      reason: `You need ${pct(potOdds)} to call ${call} into ${pot}; you have ${pct(equity)}. Calling is profitable.`,
    };
  }
  const close = street !== "river" && equity >= potOdds * 0.8;
  return {
    action: "fold",
    label: close ? "Fold (close)" : "Fold",
    reason: close
      ? `${pct(equity)} is just short of the ${pct(potOdds)} needed. Only call if you expect to win more later (implied odds).`
      : `You need ${pct(potOdds)} to call but have only ${pct(equity)}.`,
  };
}

export function streetForBoard(board: Card[]): "preflop" | "flop" | "turn" | "river" {
  return board.length === 0 ? "preflop" : board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
}

export function analyze(req: AnalyzeRequest): AnalyzeResponse {
  const start = Date.now();
  const street = streetForBoard(req.board);
  const eq = calculateEquity(req.hero, req.board, req.opponents);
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
    advice: adviseAction(eq.equity, req, street),
    ms: Date.now() - start,
  };
}
