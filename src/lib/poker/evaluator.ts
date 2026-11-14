import { type Card, cardToInt, RANK_NAMES, RANK_PLURALS } from "./cards";

/**
 * Fast hand evaluator for 2–7 cards. Returns a score where a higher number
 * is a stronger hand: category * 2^20 followed by up to five 4-bit rank slots.
 */
export const CATEGORY_NAMES = [
  "High card",
  "Pair",
  "Two pair",
  "Three of a kind",
  "Straight",
  "Flush",
  "Full house",
  "Four of a kind",
  "Straight flush",
];

const CATEGORY_SHIFT = 1 << 20;
const WHEEL = (1 << 12) | 0b1111; // A-2-3-4-5

// Scratch buffers reused across calls (the evaluator runs millions of times).
const counts = new Uint8Array(13);
const suitCounts = new Uint8Array(4);
const suitMasks = new Int32Array(4);
const top = new Int8Array(5);

function straightHigh(mask: number): number {
  for (let hi = 12; hi >= 4; hi--) {
    const m = 0b11111 << (hi - 4);
    if ((mask & m) === m) return hi;
  }
  return (mask & WHEEL) === WHEEL ? 3 : -1;
}

/** Fill `top` with the n highest ranks set in mask (-1 when absent). */
function fillTop(mask: number, n: number): void {
  let k = 0;
  for (let r = 12; r >= 0 && k < n; r--) if (mask & (1 << r)) top[k++] = r;
  for (; k < 5; k++) top[k] = -1;
}

function make(cat: number, a = -1, b = -1, c = -1, d = -1, e = -1): number {
  return (
    cat * CATEGORY_SHIFT +
    (a + 1) * 65536 +
    (b + 1) * 4096 +
    (c + 1) * 256 +
    (d + 1) * 16 +
    (e + 1)
  );
}

export function evaluateInts(cards: ArrayLike<number>, len: number = cards.length): number {
  counts.fill(0);
  suitCounts.fill(0);
  suitMasks.fill(0);
  let rankMask = 0;
  for (let i = 0; i < len; i++) {
    const c = cards[i];
    const r = c >> 2;
    const s = c & 3;
    counts[r]++;
    suitCounts[s]++;
    suitMasks[s] |= 1 << r;
    rankMask |= 1 << r;
  }

  let flushSuit = -1;
  for (let s = 0; s < 4; s++) if (suitCounts[s] >= 5) flushSuit = s;

  if (flushSuit >= 0) {
    const sf = straightHigh(suitMasks[flushSuit]);
    if (sf >= 0) return make(8, sf);
  }

  let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    const n = counts[r];
    if (n === 4) quad = r;
    else if (n === 3) {
      if (t1 < 0) t1 = r;
      else if (t2 < 0) t2 = r;
    } else if (n === 2) {
      if (p1 < 0) p1 = r;
      else if (p2 < 0) p2 = r;
    }
  }

  if (quad >= 0) {
    fillTop(rankMask & ~(1 << quad), 1);
    return make(7, quad, top[0]);
  }
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return make(6, t1, Math.max(t2, p1));
  if (flushSuit >= 0) {
    fillTop(suitMasks[flushSuit], 5);
    return make(5, top[0], top[1], top[2], top[3], top[4]);
  }
  const st = straightHigh(rankMask);
  if (st >= 0) return make(4, st);
  if (t1 >= 0) {
    fillTop(rankMask & ~(1 << t1), 2);
    return make(3, t1, top[0], top[1]);
  }
  if (p1 >= 0 && p2 >= 0) {
    fillTop(rankMask & ~(1 << p1) & ~(1 << p2), 1);
    return make(2, p1, p2, top[0]);
  }
  if (p1 >= 0) {
    fillTop(rankMask & ~(1 << p1), 3);
    return make(1, p1, top[0], top[1], top[2]);
  }
  fillTop(rankMask, 5);
  return make(0, top[0], top[1], top[2], top[3], top[4]);
}

export function evaluate(cards: Card[]): number {
  return evaluateInts(cards.map(cardToInt));
}

export function categoryOf(score: number): number {
  return Math.floor(score / CATEGORY_SHIFT);
}

/** Human-readable name, e.g. "Two pair, Kings and Sevens". */
export function describeScore(score: number): string {
  const cat = categoryOf(score);
  const a = ((score >> 16) & 15) - 1;
  const b = ((score >> 12) & 15) - 1;
  switch (cat) {
    case 8:
      return a === 12 ? "Royal flush" : `Straight flush, ${RANK_NAMES[a]} high`;
    case 7:
      return `Four ${RANK_PLURALS[a]}`;
    case 6:
      return `Full house, ${RANK_PLURALS[a]} full of ${RANK_PLURALS[b]}`;
    case 5:
      return `Flush, ${RANK_NAMES[a]} high`;
    case 4:
      return `Straight, ${RANK_NAMES[a]} high`;
    case 3:
      return `Three ${RANK_PLURALS[a]}`;
    case 2:
      return `Two pair, ${RANK_PLURALS[a]} and ${RANK_PLURALS[b]}`;
    case 1:
      return `Pair of ${RANK_PLURALS[a]}`;
    default:
      return `${RANK_NAMES[a]} high`;
  }
}

export function describeHand(cards: Card[]): string {
  return describeScore(evaluate(cards));
}
