import decisionModelJson from "./decisionModel.json";
import { loadGbdt, predictValue, type Gbdt, type GbdtJson } from "./gbdt";
import { boardTexture } from "./features";
import type { HistoryEntry } from "./ranges";

/**
 * Learned decision model (sim/train_decisions.py): predicts how many big
 * blinds each candidate move gains over the average move, learned from
 * counterfactual rollouts (every move replayed on identical cards).
 */

export const DECISION_ACTIONS = ["fold", "passive", "small", "medium", "large", "allin"] as const;
export type DecisionActionId = 0 | 1 | 2 | 3 | 4 | 5;

export interface Candidate {
  id: DecisionActionId;
  /** Street total after the move (0 for fold). */
  to: number;
}

export interface MoveState {
  street: "preflop" | "flop" | "turn" | "river";
  pot: number;
  toCall: number;
  stack: number;
  streetTo: number;
  currentBet: number;
  bigBlind: number;
}

/** The fixed menu of moves the learned model chooses from. */
export function candidateMoves(s: MoveState): Candidate[] {
  const out: Candidate[] = [];
  const allInTo = s.streetTo + s.stack;
  if (s.toCall > 0) out.push({ id: 0, to: 0 });
  out.push({ id: 1, to: Math.min(allInTo, s.currentBet) });
  if (allInTo <= s.currentBet) return out;
  let sizes: number[];
  if (s.street === "preflop") {
    const unopened = s.currentBet <= s.bigBlind;
    sizes = unopened
      ? [2.5, 3.5, 5].map((m) => m * s.bigBlind + (s.pot - 1.5 * s.bigBlind) * 0.5)
      : [2.5, 3, 4].map((m) => m * s.currentBet);
  } else {
    const facing = s.currentBet > 0;
    sizes = facing
      ? [0.5, 0.9, 1.4].map((f) => s.currentBet + f * (s.pot + s.toCall))
      : [0.4, 0.75, 1.25].map((f) => f * s.pot);
  }
  const seen = new Set<number>();
  sizes.forEach((raw, i) => {
    const to = Math.round(Math.max(raw, s.currentBet + s.bigBlind));
    if (to >= allInTo || seen.has(to)) return;
    seen.add(to);
    out.push({ id: (2 + i) as DecisionActionId, to });
  });
  out.push({ id: 5, to: allInTo });
  return out;
}

export const DECISION_FEATURES = [
  "street",
  "equity",
  "equityVsRandom",
  "potOdds",
  "callShare", // toCall / pot
  "spr", // stack / pot
  "opponents",
  "inPosition",
  "handPct", // preflop hand percentile (0 = best)
  "boardPct", // postflop strength percentile on the board (1 = best), -1 preflop
  "draw",
  "preflopRaises",
  "limpers",
  "behind",
  "isBB",
  "streetToShare", // hero chips in this street / pot
  "passiveEv", // EV of check/call ÷ pot (from the EV model)
  "bestBetEv", // best bet/raise EV ÷ pot
  "foldSmall", // predicted everyone-folds chance at the smallest bet tried
  "foldLarge", // … and at the largest
  "oppAggression", // opponents' bets+raises this street
  "heroAggressor", // hero made the last preflop raise
  "rangeMin", // narrowest opponent range share
  "rangeMean",
  "action", // candidate move id
  "amountShare", // chips the move adds ÷ pot
  // Board texture (appended so models trained without it keep working; -1 / 0 preflop).
  "boardPaired", // 1 if two board cards share a rank
  "boardSuited", // most board cards of one suit (2 = flush draw possible, 3+ = flush possible)
  "boardConnected", // most distinct board ranks inside any five-rank window (3+ = straight possible)
  "boardHigh", // highest board rank, 0 = deuce … 12 = ace
];

/** Most distinct board ranks that fit in one five-rank window (ace plays high and low). */
export function boardConnectedness(board: number[]): number {
  const ranks = new Set<number>();
  for (const c of board) {
    const r = c >> 2;
    ranks.add(r);
    if (r === 12) ranks.add(-1);
  }
  let best = 0;
  for (let lo = -1; lo <= 8; lo++) {
    let n = 0;
    for (let r = lo; r < lo + 5; r++) if (ranks.has(r)) n++;
    best = Math.max(best, n);
  }
  return best;
}

export interface DecisionContext {
  street: MoveState["street"];
  equity: number;
  equityVsRandom: number;
  potOdds: number;
  pot: number;
  toCall: number;
  stack: number;
  opponents: number;
  inPosition: boolean | null;
  handPct: number;
  boardPct: number;
  draw: number;
  preflopRaises: number;
  limpers: number;
  behind: number;
  isBB: boolean;
  streetTo: number;
  passiveEv: number;
  bestBetEv: number;
  foldSmall: number;
  foldLarge: number;
  oppAggression: number;
  heroAggressor: boolean;
  rangeMin: number;
  rangeMean: number;
}

export function decisionVector(
  c: DecisionContext,
  move: Candidate,
  out = new Float32Array(DECISION_FEATURES.length),
  board: number[] = [],
): Float32Array {
  const pot = Math.max(1, c.pot);
  const streetIdx = { preflop: 0, flop: 1, turn: 2, river: 3 }[c.street];
  const add = move.id === 0 ? 0 : Math.max(0, move.to - c.streetTo);
  const v = [
    streetIdx,
    c.equity,
    c.equityVsRandom,
    c.potOdds,
    c.toCall / pot,
    Math.min(50, c.stack / pot),
    c.opponents,
    c.inPosition === null ? -1 : c.inPosition ? 1 : 0,
    c.handPct,
    c.boardPct,
    c.draw,
    Math.min(4, c.preflopRaises),
    Math.min(5, c.limpers),
    c.behind,
    c.isBB ? 1 : 0,
    c.streetTo / pot,
    c.passiveEv / pot,
    c.bestBetEv / pot,
    c.foldSmall,
    c.foldLarge,
    Math.min(4, c.oppAggression),
    c.heroAggressor ? 1 : 0,
    c.rangeMin,
    c.rangeMean,
    move.id,
    add / pot,
    ...boardVector(board),
  ];
  for (let i = 0; i < v.length; i++) out[i] = v[i];
  return out;
}

function boardVector(board: number[]): [number, number, number, number] {
  if (board.length < 3) return [-1, 0, 0, -1];
  const [paired, suited, , high] = boardTexture(board);
  return [paired, suited, boardConnectedness(board), high];
}

let MODEL: Gbdt | null = null;
let loaded = false;

export function getDecisionModel(): Gbdt | null {
  if (!loaded) {
    MODEL = loadGbdt(decisionModelJson as Partial<GbdtJson>);
    loaded = true;
  }
  return MODEL;
}

/** Override margin (big blinds) chosen on validation data when the model was trained. */
export function decisionMargin(m: Gbdt): number {
  const v = Number((m.meta as { margin?: unknown }).margin);
  return Number.isFinite(v) ? v : 0.25;
}

export function setDecisionModel(json: Partial<GbdtJson> | null): void {
  MODEL = loadGbdt(json);
  loaded = true;
}

/** Predicted gain (in big blinds) of each candidate move. */
export function scoreMoves(m: Gbdt, c: DecisionContext, moves: Candidate[], board: number[] = []): number[] {
  const x = new Float32Array(DECISION_FEATURES.length);
  return moves.map((mv) => predictValue(m, decisionVector(c, mv, x, board)));
}

/** Opponents' bets and raises on the latest street of the log. */
export function opponentAggression(history: HistoryEntry[], heroSeat: number, street: string): number {
  return history.filter((e) => e.street === street && e.seat !== heroSeat && (e.type === "bet" || e.type === "raise")).length;
}
