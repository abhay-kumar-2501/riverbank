import { POST_CLASSES, type Calibration } from "../src/lib/poker/ranges";
import type { Counts } from "./collect";

/**
 * Turn raw counts into smoothed probability tables.
 *
 * Preflop: a density over hand percentile for each action key, smoothed
 * with a small Gaussian kernel across neighbouring bins plus a Dirichlet
 * prior, normalised to mean 1.
 *
 * Postflop: P(outcome | hand group, context) with a Dirichlet prior that
 * shrinks rare cells toward the context's overall outcome mix (empirical
 * Bayes), so thin data can't produce extreme likelihoods.
 */

export interface FitOptions {
  preflopMin?: number;
  kernelSigma?: number;
  dirichlet?: number;
}

export function fit(counts: Counts, opts: FitOptions = {}): Calibration {
  const preflopMin = opts.preflopMin ?? 200;
  const sigma = opts.kernelSigma ?? 0.8;
  const alpha = opts.dirichlet ?? 10;
  const bins = counts.bins;

  const preflop: Record<string, number[]> = {};
  for (const [key, raw] of Object.entries(counts.preflop)) {
    const total = raw.reduce((a, b) => a + b, 0);
    if (total < preflopMin) continue;
    const smooth = new Array(bins).fill(0);
    for (let i = 0; i < bins; i++) {
      let s = 0;
      let wsum = 0;
      for (let j = Math.max(0, i - 3); j <= Math.min(bins - 1, i + 3); j++) {
        const w = Math.exp(-((i - j) ** 2) / (2 * sigma * sigma));
        s += w * raw[j];
        wsum += w;
      }
      smooth[i] = s / wsum + 0.5 * (total / bins) / 200; // tiny floor: nothing is truly impossible
    }
    const mean = smooth.reduce((a, b) => a + b, 0) / bins;
    preflop[key] = smooth.map((v) => round(v / mean));
  }

  const post: Record<string, Record<string, number[]>> = {};
  for (const [ctx, outs] of Object.entries(counts.post)) {
    const outcomes = Object.keys(outs);
    const classes = outs[outcomes[0]].length;
    const classTotals = new Array(classes).fill(0);
    let grand = 0;
    const marginal: Record<string, number> = {};
    for (const o of outcomes) {
      let s = 0;
      outs[o].forEach((v, c) => {
        classTotals[c] += v;
        s += v;
      });
      marginal[o] = s;
      grand += s;
    }
    if (grand < 30) continue;
    post[ctx] = {};
    for (const o of outcomes) {
      const prior = marginal[o] / grand;
      post[ctx][o] = outs[o].map((v, c) => round((v + alpha * prior) / (classTotals[c] + alpha)));
    }
  }

  return {
    version: 2,
    bins,
    classes: [...POST_CLASSES],
    preflop,
    post,
    meta: { hands: counts.hands, created: new Date().toISOString() },
  };
}

function round(x: number): number {
  return Math.round(x * 1e5) / 1e5;
}
