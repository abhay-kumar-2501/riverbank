import { cardToInt, intToCard } from "../src/lib/poker/cards";
import { decisionRows, OUTCOMES } from "../src/lib/poker/features";
import { outcomeDistribution, type ModelRead } from "../src/lib/poker/model";
import { buildRange, getCalibration, POST_CLASSES, postflopClass, scanHistory, comboWeight } from "../src/lib/poker/ranges";
import type { RealHand } from "./phh";
import { Rng } from "./rng";

/**
 * Next-action prediction on real hands, without hole cards: for sampled
 * postflop decisions, predict what the player does from what the table saw
 * (their range from earlier actions × the action model), and score it
 * against what they actually did.
 */

export interface ActionScore {
  n: number;
  /** Summed log loss (natural log) per predictor. */
  model: number;
  table: number;
  freq: number;
  uniform: number;
  /** Fold predictions on decisions facing a bet: Brier score sums and calibration bins. */
  foldN: number;
  foldBrierModel: number;
  foldBrierTable: number;
  foldBrierFreq: number;
  foldCalib: [number, number, number][];
  /** Frequency table learned from training hands: key → outcome counts. */
  freqTable?: Record<string, number[]>;
}

export function emptyScore(): ActionScore {
  return {
    n: 0,
    model: 0,
    table: 0,
    freq: 0,
    uniform: 0,
    foldN: 0,
    foldBrierModel: 0,
    foldBrierTable: 0,
    foldBrierFreq: 0,
    foldCalib: Array.from({ length: 10 }, () => [0, 0, 0] as [number, number, number]),
  };
}

const FOLD = OUTCOMES.indexOf("fold");
const facingOutcomes = [5, 6, 7, 8, 9, 10];
const openOutcomes = [0, 1, 2, 3, 4];

function freqKey(situation: Float32Array): string {
  // street, facing, price bucket, players (2 / 3+)
  const price = situation[2] ?? 0;
  const pb = price < 0.22 ? 0 : price < 0.29 ? 1 : price < 0.35 ? 2 : 3;
  return `${situation[0]}|${situation[1]}|${situation[1] ? pb : "-"}|${(situation[3] ?? 2) >= 3 ? "mw" : "hu"}`;
}

/** Count outcome frequencies by situation on training hands (no hole cards needed). */
export function learnFrequencies(hands: RealHand[]): Record<string, number[]> {
  const table: Record<string, number[]> = {};
  for (const h of hands) {
    const ctx = { buttonSeat: h.button, liveSeats: h.seats };
    for (const row of decisionRows(h.history, h.board, -1, ctx, h.stacks)) {
      (table[freqKey(row.situation)] ??= new Array(OUTCOMES.length).fill(1))[row.outcome]++;
    }
  }
  return table;
}

export function scoreActions(hands: RealHand[], freq: Record<string, number[]>, seed: number, perHand = 2): ActionScore {
  const res = emptyScore();
  const rng = new Rng(seed);
  const cal = getCalibration();
  for (const h of hands) {
    const ctx = { buttonSeat: h.button, liveSeats: h.seats };
    const all = decisionRows(h.history, h.board, -1, ctx, h.stacks);
    if (all.length === 0) continue;
    // Map rows back to history indices: rows are in history order for postflop non-post entries.
    const idx = h.history.map((e, i) => ({ e, i })).filter(({ e }) => e.street !== "preflop" && e.type !== "post");
    if (idx.length !== all.length) continue;
    const picks = new Set<number>();
    while (picks.size < Math.min(perHand, all.length)) picks.add(rng.int(all.length));
    for (const k of picks) {
      const row = all[k]!;
      const at = idx[k]!.i;
      const before = h.history.slice(0, at);
      const boardCount = row.street === "flop" ? 3 : row.street === "turn" ? 4 : 5;
      const board = h.board.slice(0, boardCount).map(intToCard);
      const scan = scanHistory(before, -1, ctx);
      const base = scan.all.find((r) => r.seat === row.seat);
      if (!base) continue;
      const read: ModelRead = { ...base, rows: decisionRows(before, h.board, -1, ctx, h.stacks).filter((r) => r.seat === row.seat) };
      const dist = outcomeDistribution(read, board, row.situation);
      if (!dist) continue;
      const legal = row.situation[1] ? facingOutcomes : openOutcomes;
      const norm = (p: ArrayLike<number>) => {
        let s = 0;
        for (const o of legal) s += p[o] ?? 0;
        return (o: number) => Math.max(1e-6, (p[o] ?? 0) / (s || 1));
      };
      const pm = norm(dist);
      const f = freq[freqKey(row.situation)] ?? new Array(OUTCOMES.length).fill(1);
      const pf = norm(f);

      // Table model: P(outcome | hand group) averaged over the table-based range.
      let pt: ((o: number) => number) | null = null;
      const after = scanHistory(h.history.slice(0, at + 1), -1, ctx).all.find((r) => r.seat === row.seat);
      const d = after?.decisions?.[after.decisions.length - 1];
      const tableCtx = d && cal?.post[d.context];
      if (tableCtx) {
        const range = buildRange({ ...base, rows: undefined } as ModelRead, board, []);
        if (range) {
          const boardI = board.map(cardToInt);
          const probs = new Array(OUTCOMES.length).fill(0);
          for (let i = 0; i < range.cum.length; i++) {
            const w = comboWeight(range, i);
            const ci = POST_CLASSES.indexOf(postflopClass(range.c1[i], range.c2[i], boardI));
            for (const [name, arr] of Object.entries(tableCtx)) {
              const o = OUTCOMES.indexOf(name);
              if (o >= 0) probs[o] += w * (arr[ci] ?? 0);
            }
          }
          pt = norm(probs);
        }
      }
      if (!pt) continue;
      const y = row.outcome;
      res.n++;
      res.model -= Math.log(pm(y));
      res.table -= Math.log(pt(y));
      res.freq -= Math.log(pf(y));
      res.uniform -= Math.log(1 / legal.length);
      if (row.situation[1]) {
        const actual = y === FOLD ? 1 : 0;
        const m = pm(FOLD);
        res.foldN++;
        res.foldBrierModel += (m - actual) ** 2;
        res.foldBrierTable += (pt(FOLD) - actual) ** 2;
        res.foldBrierFreq += (pf(FOLD) - actual) ** 2;
        const bin = res.foldCalib[Math.min(9, Math.floor(m * 10))]!;
        bin[0] += m;
        bin[1] += actual;
        bin[2]++;
      }
    }
  }
  return res;
}

export function mergeScores(a: ActionScore, b: ActionScore): ActionScore {
  for (const k of Object.keys(a) as (keyof ActionScore)[]) {
    if (k === "foldCalib") a.foldCalib.forEach((bin, i) => bin.forEach((_, j) => (bin[j] += b.foldCalib[i]![j]!)));
    else if (k !== "freqTable") (a[k] as number) += b[k] as number;
  }
  return a;
}
