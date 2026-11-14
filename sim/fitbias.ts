import { decisionRows, HAND_STATES, situationKey } from "../src/lib/poker/features";
import { intToCard } from "../src/lib/poker/cards";
import { rangeStateMass, rawOutcomeTable, type ModelRead } from "../src/lib/poker/model";
import { scanHistory } from "../src/lib/poker/ranges";
import type { RealHand } from "./phh";
import { Rng } from "./rng";

/**
 * Real-data bias correction for the action model. For real training
 * decisions (no hole cards needed) we know the player's estimated range over
 * hand states and the model's P(outcome | state); we fit, per situation key,
 * log-scale outcome adjustments b so that Σ_s mass_s · P_b(actual | s) is as
 * high as possible (maximum likelihood, small L2 penalty).
 */

export interface BiasData {
  n: number;
  keys: string[];
  outcome: Int8Array;
  mass: Float32Array; // n × 80
  table: Float32Array; // n × 80 × 11
}

const K = 11;

export function collectBiasData(hands: RealHand[], seed: number, perHand = 2): BiasData {
  const rng = new Rng(seed);
  const keys: string[] = [];
  const outcome: number[] = [];
  const mass: number[] = [];
  const table: number[] = [];
  for (const h of hands) {
    const ctx = { buttonSeat: h.button, liveSeats: h.seats };
    const all = decisionRows(h.history, h.board, -1, ctx, h.stacks);
    const idx = h.history.map((e, i) => ({ e, i })).filter(({ e }) => e.street !== "preflop" && e.type !== "post");
    if (all.length === 0 || idx.length !== all.length) continue;
    const picks = new Set<number>();
    while (picks.size < Math.min(perHand, all.length)) picks.add(rng.int(all.length));
    for (const k of picks) {
      const row = all[k]!;
      const before = h.history.slice(0, idx[k]!.i);
      const boardCount = row.street === "flop" ? 3 : row.street === "turn" ? 4 : 5;
      const board = h.board.slice(0, boardCount).map(intToCard);
      const base = scanHistory(before, -1, ctx).all.find((r) => r.seat === row.seat);
      if (!base) continue;
      const read: ModelRead = { ...base, rows: decisionRows(before, h.board, -1, ctx, h.stacks).filter((r) => r.seat === row.seat) };
      const m = rangeStateMass(read, board);
      const t = rawOutcomeTable(row.situation);
      if (!m || !t) continue;
      keys.push(situationKey(row.situation));
      outcome.push(row.outcome);
      for (let s = 0; s < HAND_STATES; s++) mass.push(m[s]!);
      for (let s = 0; s < t.length; s++) table.push(t[s]!);
    }
  }
  return { n: keys.length, keys, outcome: Int8Array.from(outcome), mass: Float32Array.from(mass), table: Float32Array.from(table) };
}

export function mergeBiasData(parts: BiasData[]): BiasData {
  const n = parts.reduce((a, p) => a + p.n, 0);
  const out: BiasData = {
    n,
    keys: parts.flatMap((p) => p.keys),
    outcome: new Int8Array(n),
    mass: new Float32Array(n * HAND_STATES),
    table: new Float32Array(n * HAND_STATES * K),
  };
  let o = 0;
  for (const p of parts) {
    out.outcome.set(p.outcome, o);
    out.mass.set(p.mass, o * HAND_STATES);
    out.table.set(p.table, o * HAND_STATES * K);
    o += p.n;
  }
  return out;
}

const FACING = [5, 6, 7, 8, 9, 10];
const OPEN = [0, 1, 2, 3, 4];

/** Mean log loss of decisions `ids` under bias b. */
function lossAndGrad(d: BiasData, ids: number[], b: number[], legal: number[], grad: number[] | null): number {
  let loss = 0;
  const q = new Float64Array(K);
  for (const i of ids) {
    const y = d.outcome[i]!;
    let A = 0;
    const G = new Float64Array(K);
    for (let s = 0; s < HAND_STATES; s++) {
      const m = d.mass[i * HAND_STATES + s]!;
      if (m <= 1e-7) continue;
      let z = 0;
      for (const o of legal) {
        q[o] = d.table[(i * HAND_STATES + s) * K + o]! * Math.exp(b[o]!);
        z += q[o]!;
      }
      if (z <= 0) continue;
      const qy = q[y]! / z;
      A += m * qy;
      if (grad) for (const o of legal) G[o] += m * qy * ((o === y ? 1 : 0) - q[o]! / z);
    }
    A = Math.max(A, 1e-9);
    loss -= Math.log(A);
    if (grad) for (const o of legal) grad[o] -= G[o]! / A;
  }
  return loss / Math.max(1, ids.length);
}

export function fitBias(d: BiasData, l2 = 0.02, iters = 250): { bias: Record<string, number[]>; report: Record<string, { n: number; before: number; after: number }> } {
  const byKey = new Map<string, number[]>();
  d.keys.forEach((k, i) => (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(i));
  const bias: Record<string, number[]> = {};
  const report: Record<string, { n: number; before: number; after: number }> = {};
  for (const [key, ids] of byKey) {
    if (ids.length < 200) continue;
    const legal = key.split("|")[1] === "1" ? FACING : OPEN;
    const b = new Array(K).fill(0);
    const mAdam = new Array(K).fill(0);
    const vAdam = new Array(K).fill(0);
    const before = lossAndGrad(d, ids, b, legal, null);
    const lr = 0.05;
    for (let t = 1; t <= iters; t++) {
      const g = new Array(K).fill(0);
      lossAndGrad(d, ids, b, legal, g);
      for (const o of legal) {
        const gi = g[o] / ids.length + 2 * l2 * b[o];
        mAdam[o] = 0.9 * mAdam[o] + 0.1 * gi;
        vAdam[o] = 0.999 * vAdam[o] + 0.001 * gi * gi;
        const mh = mAdam[o] / (1 - 0.9 ** t);
        const vh = vAdam[o] / (1 - 0.999 ** t);
        b[o] -= (lr * mh) / (Math.sqrt(vh) + 1e-8);
      }
    }
    // Only differences between outcomes matter; centre for readability.
    const mean = legal.reduce((a, o) => a + b[o], 0) / legal.length;
    for (const o of legal) b[o] = Math.round((b[o] - mean) * 1e4) / 1e4;
    bias[key] = b;
    report[key] = { n: ids.length, before, after: lossAndGrad(d, ids, b, legal, null) };
  }
  return { bias, report };
}
