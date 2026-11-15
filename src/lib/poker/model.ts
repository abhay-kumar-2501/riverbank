import actionModelJson from "./actionModel.json";
import outcomeBiasJson from "./outcomeBias.json";
import { cardToInt, type Card } from "./cards";
import {
  boardStrengths,
  decisionRows,
  drawType,
  featureVector,
  HAND_STATES,
  handStateIndex,
  NUM_FEATURES,
  OUTCOMES,
  situationKey,
  type DecisionRow,
  type StyleStat,
} from "./features";
import { loadGbdt, predictProba, type Gbdt, type GbdtJson } from "./gbdt";
import {
  ALL_COMBOS,
  preflopComboWeight,
  preflopWeightBound,
  type HistoryEntry,
  type OpponentRead,
  type TableContext,
  type WeightedRange,
} from "./ranges";

/**
 * Learned opponent model: ranges built from preflop tables plus a boosted-tree
 * model of how each kind of hand acts in each situation (sim/train_actions.py).
 */

let MODEL: Gbdt | null = null;
let loaded = false;

export function getActionModel(): Gbdt | null {
  if (!loaded) {
    MODEL = loadGbdt(actionModelJson as Partial<GbdtJson>);
    loaded = true;
  }
  return MODEL;
}

/** Swap the model (null = use the tables). Used by the simulator. */
export function setActionModel(json: Partial<GbdtJson> | null): void {
  MODEL = loadGbdt(json);
  loaded = true;
}

const FOLD = OUTCOMES.indexOf("fold");

/**
 * Real-data bias correction (sim/fitbias): per situation key, a log-scale
 * adjustment per outcome, fitted so the model's range-averaged predictions
 * match what real players did. P'(o | hand) ∝ P(o | hand) · exp(b[o]).
 */
type Bias = Record<string, number[]>;
let BIAS: Bias | null = null;
let biasLoaded = false;
export function getOutcomeBias(): Bias | null {
  if (!biasLoaded) {
    const j = outcomeBiasJson as { bias?: Bias };
    BIAS = j.bias ?? null;
    biasLoaded = true;
  }
  return BIAS;
}
export function setOutcomeBias(json: { bias?: Bias } | null): void {
  BIAS = json?.bias ?? null;
  biasLoaded = true;
  tableCache.clear();
}

// Small caches: strengths per board, likelihood tables per decision.
const strengthCache = new Map<string, Float32Array>();
function strengthsFor(board: number[]): Float32Array {
  const key = board.join(",");
  let s = strengthCache.get(key);
  if (!s) {
    s = boardStrengths(board);
    if (strengthCache.size > 16) strengthCache.clear();
    strengthCache.set(key, s);
  }
  return s;
}

// Predictions for a decision depend only on its situation, so cache them by
// value: the same decision is re-examined at every later decision in a hand.
const tableCache = new Map<string, Float64Array>();
let cachedModel: Gbdt | null = null;
/** P(outcome | hand state) for one decision, for all 80 hand states. */
function outcomeTable(m: Gbdt, situation: Float32Array, outcome: number): Float64Array {
  if (cachedModel !== m) {
    tableCache.clear();
    cachedModel = m;
  }
  const cacheKey = situation.join(",");
  let full = tableCache.get(cacheKey);
  if (!full) {
    full = new Float64Array(HAND_STATES * m.numClass);
    const x = new Float32Array(NUM_FEATURES);
    const p = new Float64Array(m.numClass);
    const bias = getOutcomeBias()?.[situationKey(situation)];
    for (let s = 0; s < HAND_STATES; s++) {
      predictProba(m, featureVector(s, situation, x), p);
      if (bias) {
        let z = 0;
        for (let c = 0; c < m.numClass; c++) {
          p[c] = p[c]! * Math.exp(bias[c] ?? 0);
          z += p[c]!;
        }
        for (let c = 0; c < m.numClass; c++) p[c] = p[c]! / z;
      }
      full.set(p, s * m.numClass);
    }
    if (tableCache.size > 4000) tableCache.clear();
    tableCache.set(cacheKey, full);
  }
  const out = new Float64Array(HAND_STATES);
  for (let s = 0; s < HAND_STATES; s++) out[s] = full[s * m.numClass + outcome];
  return out;
}

export interface ModelRead extends OpponentRead {
  rows?: DecisionRow[];
}

/** Attach each opponent's decision rows (in order) to their reads. */
export function attachRows(
  reads: OpponentRead[],
  history: HistoryEntry[],
  board: Card[],
  heroSeat: number,
  ctx: TableContext | undefined,
  startStacks: Record<number, number> | undefined,
  stats: StyleStat[],
): ModelRead[] {
  const rows = decisionRows(history, board.map(cardToInt), heroSeat, ctx, startStacks, stats);
  return reads.map((r) => ({ ...r, rows: rows.filter((x) => x.seat === r.seat) }));
}

/** Strength percentile of the hero's hand on the board (1 = best possible). */
export function heroBoardPct(a: number, b: number, board: number[]): number {
  return strengthsFor(board)[a * 52 + b];
}

/** State index of every combo on a board (−1 for combos using board or dead cards). */
export function comboStates(board: number[]): Int16Array {
  const hs = strengthsFor(board);
  const out = new Int16Array(52 * 52).fill(-1);
  const used = new Set(board);
  for (let a = 0; a < 52; a++) {
    if (used.has(a)) continue;
    for (let b = a + 1; b < 52; b++) {
      if (used.has(b)) continue;
      const s = handStateIndex(hs[a * 52 + b], drawType(a, b, board));
      out[a * 52 + b] = s;
      out[b * 52 + a] = s;
    }
  }
  return out;
}

const stateCache = new Map<string, Int16Array>();
function statesFor(board: number[]): Int16Array {
  const key = board.join(",");
  let s = stateCache.get(key);
  if (!s) {
    s = comboStates(board);
    if (stateCache.size > 16) stateCache.clear();
    stateCache.set(key, s);
  }
  return s;
}

/** Range from preflop tables × learned postflop likelihoods. Null when the model isn't loaded. */
export function buildModelRange(read: ModelRead, board: Card[], dead: Card[]): WeightedRange | null {
  const m = getActionModel();
  if (!m) return null;
  const boardI = board.map(cardToInt);
  const deadSet = new Set([...dead.map(cardToInt), ...boardI]);
  const size = { flop: 3, turn: 4, river: 5 } as const;
  const rows = (read.rows ?? []).filter((r) => boardI.length >= size[r.street]);
  const tables = rows.map((r) => outcomeTable(m, r.situation, r.outcome));
  const states = rows.map((r) => statesFor(boardI.slice(0, size[r.street])));

  const c1: number[] = [];
  const c2: number[] = [];
  const cum: number[] = [];
  let total = 0;
  let live = 0;
  for (const combo of ALL_COMBOS) {
    if (deadSet.has(combo.c1) || deadSet.has(combo.c2)) continue;
    live++;
    let w = preflopComboWeight(read, combo);
    for (let k = 0; k < rows.length && w > 0; k++) w *= tables[k][states[k][combo.c1 * 52 + combo.c2]];
    if (w <= 0) continue;
    total += w;
    c1.push(combo.c1);
    c2.push(combo.c2);
    cum.push(total);
  }
  if (total === 0) return null;
  // Normalise the postflop part so "share" stays comparable with the table ranges.
  let postMax = 1;
  for (const t of tables) postMax *= Math.max(...t);
  return {
    c1: Int32Array.from(c1),
    c2: Int32Array.from(c2),
    cum: Float64Array.from(cum),
    total,
    share: Math.min(1, total / (live * preflopWeightBound(read) * postMax)),
  };
}

/** Unbiased P(outcome | hand state) for all states and outcomes (for fitting the bias). */
export function rawOutcomeTable(situation: Float32Array): Float64Array | null {
  const m = getActionModel();
  if (!m) return null;
  const out = new Float64Array(HAND_STATES * m.numClass);
  const x = new Float32Array(NUM_FEATURES);
  const p = new Float64Array(m.numClass);
  for (let s = 0; s < HAND_STATES; s++) {
    predictProba(m, featureVector(s, situation, x), p);
    out.set(p, s * m.numClass);
  }
  return out;
}

/** Range weight per hand state (for fitting the bias). */
export function rangeStateMass(read: ModelRead, board: Card[]): Float64Array | null {
  const range = buildModelRange(read, board, []);
  if (!range) return null;
  const states = statesFor(board.map(cardToInt));
  const mass = new Float64Array(HAND_STATES);
  for (let i = 0; i < range.cum.length; i++) {
    const st = states[range.c1[i] * 52 + range.c2[i]];
    if (st >= 0) mass[st] += i === 0 ? range.cum[0] : range.cum[i] - range.cum[i - 1];
  }
  const t = range.total;
  for (let s = 0; s < HAND_STATES; s++) mass[s] /= t;
  return mass;
}

/**
 * The model's prediction of an opponent's next action, averaged over their
 * estimated range: P(outcome) for each of the 11 outcomes. Used to validate
 * the model on real hands (no hole cards needed).
 */
export function outcomeDistribution(read: ModelRead, board: Card[], situation: Float32Array): Float64Array | null {
  const m = getActionModel();
  if (!m) return null;
  const range = buildModelRange(read, board, []);
  if (!range) return null;
  const boardI = board.map(cardToInt);
  const states = statesFor(boardI);
  const full = new Float64Array(m.numClass);
  for (let k = 0; k < m.numClass; k++) {
    const t = outcomeTable(m, situation, k);
    let acc = 0;
    for (let i = 0; i < range.cum.length; i++) {
      const w = i === 0 ? range.cum[0] : range.cum[i] - range.cum[i - 1];
      const st = states[range.c1[i] * 52 + range.c2[i]];
      acc += w * (st >= 0 ? t[st] : 1 / m.numClass);
    }
    full[k] = acc / range.total;
  }
  return full;
}

/** Share of the time real players fold when they face a postflop bet or raise (385,068 HandHQ 50NL hands). */
export const REAL_FOLD_RATE = 0.58;
/**
 * How many faced bets the real rate is worth as a prior. Real players' own rates spread with a
 * standard deviation of about 0.105 (5th–95th percentile 0.39–0.74); a beta prior with that
 * spread around 0.58 is worth about 20 observations.
 */
export const FOLD_PRIOR_WEIGHT = 20;
let foldTracking = true;
/** Turn the per-player fold adjustment off or on (the simulator compares both). */
export function setFoldTracking(on: boolean): void {
  foldTracking = on;
}

/**
 * Log-odds shift for one opponent's fold chances, from how often they have folded when bet
 * into this session. The observed rate is shrunk toward the real-player rate, so a few hands
 * move it a little and a long record moves it a lot; with no record the shift is 0.
 */
export function foldShift(s: StyleStat | undefined): number {
  const faced = s?.postFaced ?? 0;
  if (!foldTracking || faced <= 0) return 0;
  const folds = Math.min(faced, s?.postFolds ?? 0);
  const rate = (folds + FOLD_PRIOR_WEIGHT * REAL_FOLD_RATE) / (faced + FOLD_PRIOR_WEIGHT);
  const logit = (p: number) => Math.log(p / (1 - p));
  return logit(rate) - logit(REAL_FOLD_RATE);
}

export { shiftFold } from "./facing";

/**
 * Fold chance per combo of each opponent's range if the hero puts in
 * `amount` more now. Uses a hypothetical log (hero bets, everyone calls) to
 * describe each opponent's situation exactly as the model was trained.
 */
export function foldModel(
  history: HistoryEntry[],
  board: Card[],
  heroSeat: number,
  heroStreetTo: number,
  street: "flop" | "turn" | "river",
  opponentSeats: number[],
  ranges: WeightedRange[],
  ctx: TableContext | undefined,
  startStacks: Record<number, number> | undefined,
  stats: StyleStat[],
): ((o: number, amount: number) => ((i: number) => number) | null) | null {
  const m = getActionModel();
  if (!m) return null;
  const boardI = board.map(cardToInt);
  const states = statesFor(boardI);
  const currentBet = Math.max(0, ...history.filter((e) => e.street === street).map((e) => e.to));
  const cache = new Map<number, Float64Array[]>();
  return (o, amount) => {
    let perOpp = cache.get(amount);
    if (!perOpp) {
      const to = heroStreetTo + amount;
      const type = currentBet === 0 ? "bet" : "raise";
      const synthetic: HistoryEntry[] = [...history, { seat: heroSeat, street, type, to }];
      for (const s of opponentSeats) synthetic.push({ seat: s, street, type: "call", to });
      const rows = decisionRows(synthetic, boardI, heroSeat, ctx, startStacks, stats).slice(-opponentSeats.length);
      perOpp = opponentSeats.map((s) => {
        const row = rows.find((r) => r.seat === s);
        return row ? outcomeTable(m, row.situation, FOLD) : new Float64Array(HAND_STATES).fill(0.3);
      });
      cache.set(amount, perOpp);
    }
    const table = perOpp[o];
    const r = ranges[o];
    if (!table || !r) return null;
    return (i: number) => {
      const s = states[r.c1[i] * 52 + r.c2[i]];
      return s >= 0 ? table[s] : 0.3;
    };
  };
}
