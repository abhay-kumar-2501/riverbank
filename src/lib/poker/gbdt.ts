/**
 * Minimal runtime for gradient-boosted tree models exported by
 * sim/train_actions.py (LightGBM). Pure TypeScript, no dependencies.
 */

export interface GbdtJson {
  kind: string;
  numClass: number;
  features: string[];
  outcomes?: string[];
  trees: { f: number[]; t: number[]; l: number[]; r: number[]; v: number[] }[];
  meta?: Record<string, unknown>;
}

export interface Gbdt {
  numClass: number;
  features: string[];
  outcomes: string[];
  /** Flattened trees: node feature (-1 = leaf), threshold, children, leaf value. */
  f: Int16Array[];
  t: Float32Array[];
  l: Int32Array[];
  r: Int32Array[];
  v: Float32Array[];
  meta: Record<string, unknown>;
}

export function loadGbdt(json: Partial<GbdtJson> | null | undefined): Gbdt | null {
  if (!json || !Array.isArray(json.trees) || !json.numClass) return null;
  return {
    numClass: json.numClass,
    features: json.features ?? [],
    outcomes: json.outcomes ?? [],
    f: json.trees.map((x) => Int16Array.from(x.f)),
    t: json.trees.map((x) => Float32Array.from(x.t)),
    l: json.trees.map((x) => Int32Array.from(x.l)),
    r: json.trees.map((x) => Int32Array.from(x.r)),
    v: json.trees.map((x) => Float32Array.from(x.v)),
    meta: json.meta ?? {},
  };
}

/** Class probabilities (softmax of the summed tree outputs), written into `out`. */
export function predictProba(m: Gbdt, x: Float32Array, out: Float64Array): Float64Array {
  out.fill(0);
  const k = m.numClass;
  for (let i = 0; i < m.f.length; i++) {
    const f = m.f[i];
    const t = m.t[i];
    const l = m.l[i];
    const r = m.r[i];
    let node = 0;
    while (f[node] >= 0) node = x[f[node]] <= t[node] ? l[node] : r[node];
    out[i % k] += m.v[i][node];
  }
  let max = -Infinity;
  for (let c = 0; c < k; c++) if (out[c] > max) max = out[c];
  let sum = 0;
  for (let c = 0; c < k; c++) {
    out[c] = Math.exp(out[c] - max);
    sum += out[c];
  }
  for (let c = 0; c < k; c++) out[c] /= sum;
  return out;
}

/** Raw regression output (single-output models). */
export function predictValue(m: Gbdt, x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < m.f.length; i++) {
    const f = m.f[i];
    let node = 0;
    while (f[node] >= 0) node = x[f[node]] <= m.t[i][node] ? m.l[i][node] : m.r[i][node];
    s += m.v[i][node];
  }
  return s;
}
