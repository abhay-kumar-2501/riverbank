import { evaluateInts } from "./evaluator";
import {
  flushDraw,
  postflopOrder,
  straightDraw,
  scanHistory,
  type HistoryEntry,
  type Street,
  type TableContext,
} from "./ranges";

/**
 * Features for the learned opponent-action model. Shared by the simulator
 * (training data) and the live app (predictions), so both always describe
 * a decision the same way.
 *
 * A decision row = hand features (strength percentile on the board, draw
 * type) + situation features (street, price, players, position, stack
 * depth, earlier actions, board texture) + the player's observed style.
 */

export const HS_BUCKETS = 20;
export const DRAW_TYPES = 4;
/** Hand states the model is evaluated on at runtime: 20 strength buckets × 4 draw types. */
export const HAND_STATES = HS_BUCKETS * DRAW_TYPES;

export const OUTCOMES = ["check", "bet0", "bet1", "bet2", "bet3", "fold", "call", "raise0", "raise1", "raise2", "raise3"];

export const FEATURE_NAMES = [
  "hs", // hand strength percentile among all hands on this board (bucket middle)
  "draw", // 0 none, 1 flush draw, 2 straight draw, 3 both
  "street", // 1 flop, 2 turn, 3 river
  "facing", // 1 if facing a bet
  "price", // toCall / (pot + toCall)
  "players", // players still in the hand
  "aggressor", // 1 if they made the last preflop raise
  "ip", // 1 acts last, 0 not, -1 unknown
  "spr", // stack behind / pot, -1 unknown
  "raisesBefore", // bets/raises already made this street
  "prevAction", // their earlier action this street: 0 none, 1 check, 2 call, 3 bet/raise
  "aggPrevStreet", // 1 if they bet or raised on the previous street
  "preflopCat", // their preflop role (see PREFLOP_CATS)
  "paired", // board has a pair
  "flushy", // most cards of one suit on board (1–5)
  "straighty", // 1 if three board cards fit in a five-rank window
  "boardHigh", // highest board rank (0 = two … 12 = ace)
  "vpip", // observed share of hands played (shrunk to typical), or typical when unknown
  "pfr",
  "agg", // observed postflop aggression: bets+raises / (bets+raises+calls)
  "seenHands", // log(1 + hands observed)
];
export const NUM_FEATURES = FEATURE_NAMES.length;

const PREFLOP_CATS = ["none", "bbcheck", "limp", "complete", "iso", "open", "call1", "3bet", "call2", "4bet", "call3"];

function preflopCat(keys: string[] | undefined): number {
  const last = keys?.[keys.length - 1];
  if (!last) return 0;
  const family = last.split(":")[0];
  const i = PREFLOP_CATS.indexOf(family);
  return i < 0 ? 0 : i;
}

// ─────────────────────────── hand features ───────────────────────────

export function drawType(h1: number, h2: number, board: number[]): number {
  if (board.length >= 5) return 0;
  return (flushDraw(h1, h2, board) ? 1 : 0) + (straightDraw(h1, h2, board) ? 2 : 0);
}

/**
 * Strength percentile of every possible hand on a board: the share of all
 * other hands it beats (ties count half). Indexed hs[a * 52 + b], both orders.
 */
export function boardStrengths(board: number[]): Float32Array {
  const used = new Set(board);
  const combos: [number, number, number][] = [];
  const hand = new Int32Array(2 + board.length);
  for (let i = 0; i < board.length; i++) hand[2 + i] = board[i];
  for (let a = 0; a < 52; a++) {
    if (used.has(a)) continue;
    for (let b = a + 1; b < 52; b++) {
      if (used.has(b)) continue;
      hand[0] = a;
      hand[1] = b;
      combos.push([a, b, evaluateInts(hand, hand.length)]);
    }
  }
  combos.sort((x, y) => x[2] - y[2]);
  const out = new Float32Array(52 * 52);
  const n = combos.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && combos[j][2] === combos[i][2]) j++;
    const pct = (i + (j - i - 1) / 2) / (n - 1);
    for (let k = i; k < j; k++) {
      out[combos[k][0] * 52 + combos[k][1]] = pct;
      out[combos[k][1] * 52 + combos[k][0]] = pct;
    }
    i = j;
  }
  return out;
}

export function handStateIndex(hs: number, draw: number): number {
  return Math.min(HS_BUCKETS - 1, Math.floor(hs * HS_BUCKETS)) * DRAW_TYPES + draw;
}

export function stateHs(state: number): number {
  return (Math.floor(state / DRAW_TYPES) + 0.5) / HS_BUCKETS;
}

export function stateDraw(state: number): number {
  return state % DRAW_TYPES;
}

// ─────────────────────────── situation features ───────────────────────────

export interface StyleStat {
  seat: number;
  hands: number;
  vpip: number;
  pfr: number;
  /** Postflop bets + raises and calls (optional). */
  postBets?: number;
  postCalls?: number;
  /** Times the player faced a postflop bet or raise, and times they folded to it (optional). */
  postFaced?: number;
  postFolds?: number;
}

export { postflopFacing } from "./facing";

const PRIOR = 15;
export function styleFeatures(s: StyleStat | undefined): [number, number, number, number] {
  const n = s?.hands ?? 0;
  const vpip = ((s?.vpip ?? 0) + 0.25 * PRIOR) / (n + PRIOR);
  const pfr = ((s?.pfr ?? 0) + 0.17 * PRIOR) / (n + PRIOR);
  const bets = s?.postBets ?? 0;
  const calls = s?.postCalls ?? 0;
  const agg = (bets + 0.4 * 10) / (bets + calls + 10);
  return [vpip, pfr, agg, Math.log1p(n)];
}

/** [paired, most cards of one suit, three ranks within a five-rank window, highest rank] for board cards as ints. */
export function boardTexture(board: number[]): [number, number, number, number] {
  const ranks = board.map((c) => c >> 2);
  const paired = new Set(ranks).size < ranks.length ? 1 : 0;
  const suits = [0, 0, 0, 0];
  for (const c of board) suits[c & 3]++;
  const flushy = Math.max(...suits);
  const uniq = [...new Set(ranks.flatMap((r) => (r === 12 ? [r, -1] : [r])))].sort((a, b) => a - b);
  let straighty = 0;
  for (let i = 0; i + 2 < uniq.length; i++) if (uniq[i + 2] - uniq[i] <= 4) straighty = 1;
  return [paired, flushy, straighty, Math.max(...ranks)];
}

export interface DecisionRow {
  seat: number;
  street: Exclude<Street, "preflop">;
  /** Situation part of the feature vector (indices 2..end); hand part filled per hand state. */
  situation: Float32Array;
  outcome: number;
}

/**
 * Replay a hand's log and describe every postflop decision of every seat
 * except `heroSeat`. `startStacks` (optional) enables stack-depth features.
 */
export function decisionRows(
  history: HistoryEntry[],
  board: number[],
  heroSeat: number,
  ctx?: TableContext,
  startStacks?: Record<number, number>,
  stats: StyleStat[] = [],
): DecisionRow[] {
  const scan = scanHistory(history, heroSeat, ctx);
  const cats = new Map(scan.all.map((r) => [r.seat, preflopCat(r.preflopKeys)]));
  const preflopRaiser = scan.lastRaiserSeat;
  const order = ctx ? postflopOrder(ctx) : null;
  const rows: DecisionRow[] = [];

  const folded = new Set<number>();
  const seen = new Set<number>(ctx?.liveSeats ?? []);
  const total = new Map<number, number>();
  let pot = 0;
  let street: Street = "preflop";
  let streetTo = new Map<number, number>();
  let currentBet = 0;
  let raises = 0;
  let prevAct = new Map<number, number>();
  let aggLast = new Set<number>();
  let aggThis = new Set<number>();
  const boardFor = { flop: board.slice(0, 3), turn: board.slice(0, 4), river: board.slice(0, 5) };
  const textures = { flop: boardTexture(boardFor.flop), turn: boardTexture(boardFor.turn), river: boardTexture(boardFor.river) };
  const styleOf = new Map(stats.map((s) => [s.seat, styleFeatures(s)]));
  const typical = styleFeatures(undefined);

  for (const e of history) {
    if (e.street !== street) {
      street = e.street;
      streetTo = new Map();
      currentBet = 0;
      raises = 0;
      prevAct = new Map();
      aggLast = aggThis;
      aggThis = new Set();
    }
    seen.add(e.seat);
    const prevTo = streetTo.get(e.seat) ?? 0;
    const toCall = Math.max(0, currentBet - prevTo);
    const adds = e.type === "post" || e.type === "call" || e.type === "bet" || e.type === "raise";
    const added = adds ? Math.max(0, e.to - prevTo) : 0;

    if (street !== "preflop" && e.type !== "post" && e.seat !== heroSeat) {
      const facing = toCall > 0;
      const s = street as DecisionRow["street"];
      let outcome: number;
      if (e.type === "fold") outcome = 5;
      else if (e.type === "check") outcome = 0;
      else if (e.type === "call") outcome = 6;
      else if (!facing) outcome = 1 + bucket(added / Math.max(1, pot));
      else outcome = 7 + bucket((e.to - currentBet) / Math.max(1, pot + toCall));
      const players = [...seen].filter((x) => !folded.has(x)).length;
      let ip = -1;
      if (order) {
        const others = [...seen].filter((x) => x !== e.seat && !folded.has(x));
        ip = others.every((x) => order.indexOf(x) < order.indexOf(e.seat)) ? 1 : 0;
      }
      const behind = startStacks?.[e.seat] !== undefined ? startStacks[e.seat] - (total.get(e.seat) ?? 0) : -1;
      const tex = textures[s];
      const style = styleOf.get(e.seat) ?? typical;
      const situation = new Float32Array([
        s === "flop" ? 1 : s === "turn" ? 2 : 3,
        facing ? 1 : 0,
        toCall / Math.max(1, pot + toCall),
        players,
        e.seat === preflopRaiser ? 1 : 0,
        ip,
        behind >= 0 ? Math.min(30, behind / Math.max(1, pot)) : -1,
        Math.min(3, raises),
        prevAct.get(e.seat) ?? 0,
        aggLast.has(e.seat) ? 1 : 0,
        cats.get(e.seat) ?? 0,
        tex[0],
        tex[1],
        tex[2],
        tex[3],
        style[0],
        style[1],
        style[2],
        style[3],
      ]);
      rows.push({ seat: e.seat, street: s, situation, outcome });
    }

    if (e.type === "fold") folded.add(e.seat);
    if (street !== "preflop") {
      if (e.type === "check") prevAct.set(e.seat, 1);
      else if (e.type === "call") prevAct.set(e.seat, 2);
      else if (e.type === "bet" || e.type === "raise") {
        prevAct.set(e.seat, 3);
        aggThis.add(e.seat);
        raises++;
      }
    }
    if (adds) {
      pot += added;
      total.set(e.seat, (total.get(e.seat) ?? 0) + added);
      streetTo.set(e.seat, e.to);
      currentBet = Math.max(currentBet, e.to);
    }
  }
  return rows;
}

/**
 * Situation key for the real-data bias correction: street, facing a bet,
 * price bucket when facing, and heads-up vs multiway.
 */
export function situationKey(situation: Float32Array): string {
  const price = situation[2] ?? 0;
  const pb = price < 0.22 ? 0 : price < 0.29 ? 1 : price < 0.35 ? 2 : 3;
  return `${situation[0]}|${situation[1]}|${situation[1] ? pb : "-"}|${(situation[3] ?? 2) >= 3 ? "mw" : "hu"}`;
}

function bucket(f: number): number {
  return f < 0.4 ? 0 : f < 0.8 ? 1 : f < 1.25 ? 2 : 3;
}

/** Full feature vector for one hand state and one decision's situation. */
export function featureVector(state: number, situation: Float32Array, out: Float32Array): Float32Array {
  out[0] = stateHs(state);
  out[1] = stateDraw(state);
  out.set(situation, 2);
  return out;
}
