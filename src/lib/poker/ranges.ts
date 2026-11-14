import { cardToInt, RANKS, type Card } from "./cards";
import { categoryOf, evaluateInts } from "./evaluator";
import { HAND_CLASS_RANKING } from "./handRanks";

/**
 * Turns what each opponent did this hand into a weighted range: which
 * hole-card combos they plausibly hold, and how likely each one is.
 *
 * Preflop actions set a "top X% of hands" range. Each later street's
 * action re-weights those combos by how well they connect with the board
 * (strong hands bet and raise more; air checks or folds more, but still
 * bluffs sometimes). Learning-grade guesses, not a solver.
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

type PostAction = "check" | "call" | "bet" | "raise";

export interface OpponentRead {
  seat: number;
  /** Fraction of starting hands their preflop action allows (1 = any two cards). */
  preflopTop: number;
  preflopLabel: string;
  /** Strongest action they took on each postflop street they played. */
  streets: { street: Exclude<Street, "preflop">; action: PostAction }[];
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

// ─────────────────────────── preflop ranges ───────────────────────────

interface Combo {
  c1: number;
  c2: number;
  /** Fraction of all 1326 combos that rank above this combo's class. */
  start: number;
}

const ALL_COMBOS: Combo[] = (() => {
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
    for (const [c1, c2] of combos) out.push({ c1, c2, start: before / 1326 });
    before += combos.length;
  }
  return out;
})();

/** 1 inside the range, fading to 0 over the next half-range of hands. */
function preflopWeight(start: number, top: number): number {
  if (top >= 1 || start < top) return 1;
  const fade = top * 0.5;
  return start < top + fade ? 1 - (start - top) / fade : 0;
}

// ─────────────────────────── reading actions ───────────────────────────

const NO_ACTION = "Hasn't acted yet";

const POST_STRENGTH: Record<PostAction, number> = { check: 0, call: 1, bet: 2, raise: 3 };

export function readOpponents(history: HistoryEntry[], heroSeat: number): OpponentRead[] {
  const reads = new Map<number, OpponentRead>();
  const folded = new Set<number>();
  const get = (seat: number) => {
    let r = reads.get(seat);
    if (!r) {
      r = { seat, preflopTop: 1, preflopLabel: NO_ACTION, streets: [] };
      reads.set(seat, r);
    }
    return r;
  };

  let raises = 0;
  for (const e of history) {
    if (e.seat === heroSeat) {
      if (e.street === "preflop" && (e.type === "raise" || e.type === "bet")) raises++;
      continue;
    }
    if (e.type === "fold") {
      folded.add(e.seat);
      continue;
    }
    const r = get(e.seat);
    if (e.type === "post") continue;

    if (e.street === "preflop") {
      let top = 1;
      let label = "Checked in the big blind";
      if (e.type === "call") {
        [top, label] =
          raises === 0 ? [0.5, "Just called the big blind"] : raises === 1 ? [0.22, "Called a raise"] : [0.08, "Called a re-raise"];
      } else if (e.type === "raise" || e.type === "bet") {
        [top, label] =
          raises === 0 ? [0.18, "Raised before the flop"] : raises === 1 ? [0.06, "Re-raised before the flop"] : [0.03, "Re-raised a re-raise"];
        raises++;
      }
      if (top < r.preflopTop) {
        r.preflopTop = top;
        r.preflopLabel = label;
      } else if (r.preflopLabel === NO_ACTION) {
        r.preflopLabel = label;
      }
    } else {
      const action = e.type as PostAction;
      const existing = r.streets.find((s) => s.street === e.street);
      if (!existing) r.streets.push({ street: e.street, action });
      else if (POST_STRENGTH[action] > POST_STRENGTH[existing.action]) existing.action = action;
    }
  }
  return [...reads.values()].filter((r) => !folded.has(r.seat));
}

export function describeRead(r: OpponentRead): string {
  const parts = [r.preflopLabel];
  const verb: Record<PostAction, string> = { check: "checked", call: "called", bet: "bet", raise: "raised" };
  for (const s of r.streets) parts.push(`${verb[s.action]} on the ${s.street}`);
  return parts.join(" · ");
}

// ─────────────────────────── postflop strength ───────────────────────────

export type PostClass = "strong" | "goodPair" | "weakPair" | "draw" | "air";

/**
 * How likely a hand in each class is to take each action.
 * Strong hands bet/raise; air mostly checks but bluffs sometimes.
 */
const LIKELIHOOD: Record<PostAction, Record<PostClass, number>> = {
  check: { strong: 0.5, goodPair: 0.9, weakPair: 1, draw: 0.9, air: 1 },
  call: { strong: 1, goodPair: 1, weakPair: 0.6, draw: 0.8, air: 0.15 },
  bet: { strong: 1, goodPair: 0.8, weakPair: 0.35, draw: 0.5, air: 0.25 },
  raise: { strong: 1, goodPair: 0.45, weakPair: 0.1, draw: 0.3, air: 0.1 },
};

function hasStraight(mask: number): boolean {
  // Bit 0 = ace playing low, bits 1..13 = Two..Ace.
  const full = (mask << 1) | ((mask >> 12) & 1);
  for (let lo = 0; lo <= 9; lo++) if (((full >> lo) & 0b11111) === 0b11111) return true;
  return false;
}

function hasDraw(h1: number, h2: number, board: number[]): boolean {
  // Flush draw: four of a suit including at least one hole card.
  for (let s = 0; s < 4; s++) {
    const holes = Number((h1 & 3) === s) + Number((h2 & 3) === s);
    if (holes === 0) continue;
    const onBoard = board.filter((c) => (c & 3) === s).length;
    if (holes + onBoard === 4) return true;
  }
  // Straight draw: at least two ranks complete a straight the board alone can't.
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
    if (made >= 2) return "strong";
    const top = Math.max(...board.map((c) => c >> 2));
    const r1 = h1 >> 2;
    const r2 = h2 >> 2;
    const boardRanks = new Set(board.map((c) => c >> 2));
    const pairRank = r1 === r2 ? r1 : boardRanks.has(r1) ? r1 : r2;
    if (pairRank >= top) return "goodPair";
    return board.length < 5 && hasDraw(h1, h2, board) ? "draw" : "weakPair";
  }
  if (board.length < 5 && hasDraw(h1, h2, board)) return "draw";
  return "air";
}

// ─────────────────────────── building the range ───────────────────────────

export function buildRange(read: OpponentRead, board: Card[], dead: Card[]): WeightedRange | null {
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
    let w = preflopWeight(combo.start, read.preflopTop);
    for (const s of streets) {
      if (w === 0) break;
      w *= LIKELIHOOD[s.action][postflopClass(combo.c1, combo.c2, boardI.slice(0, BOARD_SIZE[s.street]))];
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
