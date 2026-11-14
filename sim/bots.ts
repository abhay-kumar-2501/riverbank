import { evaluateInts } from "../src/lib/poker/evaluator";
import { handPercentileInts, hasDraw, openRange } from "../src/lib/poker/ranges";
import type { DecisionView, Move, Policy } from "./engine";
import type { Rng } from "./rng";

/**
 * Human-like simulated players. Each hand, every seat gets a freshly drawn
 * personality (no memory between hands). Bluffing tendency is drawn per
 * player per hand and is zero about 30% of the time, so a hand can have no
 * bluffers, one, or several.
 */

export type SizingStyle = "honest" | "random" | "reverse" | "fixed";

export interface Persona {
  type: string;
  /** Share of hands played from a middle seat. */
  vpip: number;
  /** Share of played hands that are raised rather than called. */
  pfrRatio: number;
  threeBet: number;
  /** 0..1: how much they widen late and tighten early. */
  posAware: number;
  /** 0..1: how often they bet made hands. */
  aggression: number;
  /** 0..~0.6: base chance to bluff with nothing. */
  bluff: number;
  /** 0..1: chance to bet or raise a draw. */
  semiBluff: number;
  /** 0..1: tendency to call too much. */
  station: number;
  /** 0..1: extra folding against big bets. */
  foldBig: number;
  sizing: SizingStyle;
  fixedSize: number;
  /** 0..1: chance to check a monster to trap. */
  slowplay: number;
  /** 0..0.1: chance of a random mistake. */
  noise: number;
  /** 0..1: chance to bet the flop after raising before it, whatever the flop (continuation bet). */
  cbet: number;
  /** 0..0.5: extra strength demanded before calling a bet (real players fold a lot). */
  foldBias: number;
}

type Base = Omit<Persona, "type" | "sizing" | "fixedSize">;

const ARCHETYPES: Record<string, Base> = {
  nit: { vpip: 0.14, pfrRatio: 0.7, threeBet: 0.6, posAware: 0.5, aggression: 0.45, bluff: 0.03, semiBluff: 0.1, station: 0.05, foldBig: 0.7, slowplay: 0.2, noise: 0.02, cbet: 0.5, foldBias: 0.15 },
  tag: { vpip: 0.22, pfrRatio: 0.8, threeBet: 1, posAware: 0.9, aggression: 0.7, bluff: 0.12, semiBluff: 0.35, station: 0.15, foldBig: 0.4, slowplay: 0.15, noise: 0.02, cbet: 0.7, foldBias: 0.1 },
  lag: { vpip: 0.32, pfrRatio: 0.8, threeBet: 1.5, posAware: 0.9, aggression: 0.85, bluff: 0.25, semiBluff: 0.5, station: 0.2, foldBig: 0.3, slowplay: 0.1, noise: 0.03, cbet: 0.8, foldBias: 0.05 },
  fish: { vpip: 0.45, pfrRatio: 0.25, threeBet: 0.4, posAware: 0.2, aggression: 0.3, bluff: 0.06, semiBluff: 0.15, station: 0.55, foldBig: 0.3, slowplay: 0.3, noise: 0.05, cbet: 0.4, foldBias: 0.05 },
  station: { vpip: 0.5, pfrRatio: 0.2, threeBet: 0.3, posAware: 0.1, aggression: 0.2, bluff: 0.02, semiBluff: 0.05, station: 0.85, foldBig: 0.1, slowplay: 0.35, noise: 0.04, cbet: 0.3, foldBias: 0.0 },
  maniac: { vpip: 0.6, pfrRatio: 0.6, threeBet: 2.2, posAware: 0.3, aggression: 0.95, bluff: 0.45, semiBluff: 0.6, station: 0.35, foldBig: 0.1, slowplay: 0.05, noise: 0.06, cbet: 0.9, foldBias: 0.0 },
  nervous: { vpip: 0.2, pfrRatio: 0.5, threeBet: 0.5, posAware: 0.5, aggression: 0.4, bluff: 0.2, semiBluff: 0.2, station: 0.1, foldBig: 0.9, slowplay: 0.1, noise: 0.03, cbet: 0.6, foldBias: 0.2 },
  // Strong, balanced regular: bluffs and calls down at sensible frequencies.
  reg: { vpip: 0.25, pfrRatio: 0.85, threeBet: 1.3, posAware: 1, aggression: 0.75, bluff: 0.22, semiBluff: 0.45, station: 0.3, foldBig: 0.25, slowplay: 0.2, noise: 0.01, cbet: 0.65, foldBias: 0.08 },
};

export interface Population {
  name: string;
  weights: Record<string, number>;
  sizing: Record<SizingStyle, number>;
  /** How far each trait is randomly varied (0.25 = ±25%). */
  jitter: number;
  /** Share of players whose traits are all drawn at random, ignoring types (domain randomization). */
  randomShare?: number;
  /** Multipliers applied to every player's traits (used to calibrate to real data). */
  scale?: Partial<Record<TraitName, number>>;
  /** Table-size weights for 2..9 players. */
  sizes?: number[];
  /** A mixture: each seat draws its personality from one of these populations. */
  mix?: { pop: Population; weight: number }[];
}

export type TraitName =
  | "vpip"
  | "pfrRatio"
  | "threeBet"
  | "aggression"
  | "bluff"
  | "semiBluff"
  | "station"
  | "foldBig"
  | "slowplay"
  | "noise"
  | "cbet"
  | "foldBias";
export const TRAITS: TraitName[] = ["vpip", "pfrRatio", "threeBet", "aggression", "bluff", "semiBluff", "station", "foldBig", "slowplay", "noise", "cbet", "foldBias"];
const TRAIT_LIMITS: Record<TraitName, [number, number]> = {
  vpip: [0.05, 0.9],
  pfrRatio: [0.05, 1],
  threeBet: [0.05, 3],
  aggression: [0.03, 1],
  bluff: [0, 0.7],
  semiBluff: [0, 0.95],
  station: [0, 0.97],
  foldBig: [0, 1],
  slowplay: [0, 0.7],
  noise: [0, 0.15],
  cbet: [0, 1],
  foldBias: [0, 0.5],
};

function applyScale(p: Persona, pop: Population): Persona {
  if (!pop.scale) return p;
  const q = { ...p };
  for (const t of TRAITS) {
    const m = pop.scale[t];
    if (m !== undefined) q[t] = Math.min(TRAIT_LIMITS[t][1], Math.max(TRAIT_LIMITS[t][0], q[t] * m));
  }
  return q;
}

/** Training population: every type plus fully random players. */
export const POP_A: Population = {
  name: "A (training)",
  weights: { nit: 0.13, tag: 0.2, lag: 0.12, fish: 0.2, station: 0.1, maniac: 0.05, nervous: 0.08, reg: 0.12 },
  sizing: { honest: 0.4, random: 0.25, reverse: 0.15, fixed: 0.2 },
  jitter: 0.3,
  randomShare: 0.25,
};

/** Held-out test population: more loose, aggressive and tricky players. */
export const POP_B: Population = {
  name: "B (held-out, loose)",
  weights: { nit: 0.08, tag: 0.14, lag: 0.2, fish: 0.18, station: 0.18, maniac: 0.14, nervous: 0.08 },
  sizing: { honest: 0.3, random: 0.3, reverse: 0.2, fixed: 0.2 },
  jitter: 0.4,
};

/** Second held-out population: mostly strong, balanced players. */
export const POP_C: Population = {
  name: "C (held-out, tough)",
  weights: { reg: 0.35, tag: 0.25, lag: 0.15, nit: 0.1, nervous: 0.05, fish: 0.1 },
  sizing: { honest: 0.3, random: 0.2, reverse: 0.2, fixed: 0.3 },
  jitter: 0.3,
  randomShare: 0.1,
};

function randomPersona(rng: Rng): Persona {
  const sizingStyles: SizingStyle[] = ["honest", "random", "reverse", "fixed"];
  return {
    type: "random",
    vpip: rng.range(0.08, 0.7),
    pfrRatio: rng.range(0.1, 1),
    threeBet: rng.range(0.2, 2.5),
    posAware: rng.next(),
    aggression: rng.range(0.1, 1),
    bluff: rng.chance(0.3) ? 0 : rng.range(0, 0.5),
    semiBluff: rng.range(0, 0.8),
    station: rng.range(0, 0.9),
    foldBig: rng.next(),
    sizing: rng.pick(sizingStyles),
    fixedSize: rng.pick([0.33, 0.5, 0.66, 0.75, 1]),
    slowplay: rng.range(0, 0.5),
    noise: rng.range(0, 0.08),
    cbet: rng.range(0.2, 0.95),
    foldBias: rng.range(0, 0.3),
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function makePersona(rng: Rng, pop: Population): Persona {
  if (pop.mix?.length) {
    const part = rng.weighted(pop.mix.map((m) => m.pop), pop.mix.map((m) => m.weight));
    return makePersona(rng, part);
  }
  return applyScale(drawPersona(rng, pop), pop);
}

function drawPersona(rng: Rng, pop: Population): Persona {
  if (pop.randomShare && rng.chance(pop.randomShare)) return randomPersona(rng);
  const types = Object.keys(pop.weights);
  const type = rng.weighted(types, types.map((t) => pop.weights[t]));
  const b = ARCHETYPES[type];
  const j = (x: number) => x * rng.range(1 - pop.jitter, 1 + pop.jitter);
  const sizingStyles: SizingStyle[] = ["honest", "random", "reverse", "fixed"];
  // Bluffing is random per player per hand: often none at all.
  const bluff = rng.chance(0.3) ? 0 : clamp(b.bluff * rng.range(0.2, 2.2), 0, 0.65);
  return {
    type,
    vpip: clamp(j(b.vpip), 0.06, 0.85),
    pfrRatio: clamp(j(b.pfrRatio), 0.1, 1),
    threeBet: clamp(j(b.threeBet), 0.1, 3),
    posAware: clamp(j(b.posAware), 0, 1),
    aggression: clamp(j(b.aggression), 0.05, 1),
    bluff,
    semiBluff: clamp(j(b.semiBluff), 0, 0.9),
    station: clamp(j(b.station), 0, 0.95),
    foldBig: clamp(j(b.foldBig), 0, 1),
    sizing: rng.weighted(sizingStyles, sizingStyles.map((s) => pop.sizing[s])),
    fixedSize: rng.pick([0.33, 0.5, 0.66, 0.75, 1]),
    slowplay: clamp(j(b.slowplay), 0, 0.6),
    noise: clamp(j(b.noise), 0, 0.12),
    cbet: clamp(j(b.cbet), 0, 1),
    foldBias: clamp(j(b.foldBias), 0, 0.5),
  };
}

/** A solid, non-bluffing-heavy regular, used as a baseline hero. */
export const TAG_PERSONA: Persona = { type: "tag", ...ARCHETYPES.tag, noise: 0, sizing: "honest", fixedSize: 0.66 };

// ─────────────────────────── hand strength ───────────────────────────

/** Fraction of all possible opponent hands this hand beats right now (ties count half). */
export function handStrength(hole: [number, number], board: number[]): number {
  const known = new Set<number>([hole[0], hole[1], ...board]);
  const hand = new Int32Array(2 + board.length);
  hand[0] = hole[0];
  hand[1] = hole[1];
  for (let i = 0; i < board.length; i++) hand[2 + i] = board[i];
  const mine = evaluateInts(hand, hand.length);
  let wins = 0;
  let total = 0;
  for (let a = 0; a < 52; a++) {
    if (known.has(a)) continue;
    for (let b = a + 1; b < 52; b++) {
      if (known.has(b)) continue;
      hand[0] = a;
      hand[1] = b;
      const theirs = evaluateInts(hand, hand.length);
      if (mine > theirs) wins += 1;
      else if (mine === theirs) wins += 0.5;
      total++;
    }
  }
  return wins / total;
}

// ─────────────────────────── the bot ───────────────────────────

export class BotPolicy implements Policy {
  private cache = new Map<string, { hs: number; draw: boolean }>();

  constructor(
    private persona: Persona,
    private rng: Rng,
  ) {}

  decide(v: DecisionView): Move {
    const p = this.persona;
    if (p.noise > 0 && this.rng.chance(p.noise)) return this.randomMove(v);
    return v.street === "preflop" ? this.preflop(v) : this.postflop(v);
  }

  private randomMove(v: DecisionView): Move {
    const r = this.rng.next();
    if (r < 0.4) return v.toCall > 0 ? { type: "fold" } : { type: "check" };
    if (r < 0.8) return { type: "call" };
    return { type: "raise", to: v.minRaiseTo };
  }

  private preflop(v: DecisionView): Move {
    const p = this.persona;
    const pct = handPercentileInts(v.hole[0], v.hole[1]);
    const bb = v.bigBlind;
    const passive = v.toCall === 0 ? { type: "check" as const } : { type: "fold" as const };
    const limpers = v.history.filter((e) => e.street === "preflop" && e.type === "call").length;
    const isBB = v.toCall === 0 && v.raisesThisStreet === 0;
    const shortStack = v.stack + v.streetTo <= 20 * bb;

    if (v.raisesThisStreet === 0) {
      const seatFactor = openRange(Math.max(1, v.actsAfter)) / 0.2;
      const playThr = clamp(p.vpip * (1 + p.posAware * (seatFactor - 1)), 0.03, 0.9);
      if (pct < playThr * p.pfrRatio) {
        if (shortStack && pct < 0.12) return { type: "raise", to: v.maxTo };
        return { type: "raise", to: Math.round(bb * this.rng.range(2.2, 3.4) + limpers * bb) };
      }
      if (isBB) return { type: "check" };
      if (pct < playThr && this.rng.chance(1 - p.pfrRatio * 0.8)) return { type: "call" };
      // Small blind completes a bit more often.
      if (v.toCall <= bb / 2 && pct < playThr * 1.3 && this.rng.chance(0.5 - p.pfrRatio * 0.3)) return { type: "call" };
      return passive;
    }

    const sizeBB = v.currentBet / bb;
    const tight = clamp(1 + 0.12 * (sizeBB - 3), 0.8, 2.5);
    const committed = v.toCall >= 0.45 * v.stack;

    if (v.raisesThisStreet === 1) {
      const threeThr = (p.vpip * p.pfrRatio * 0.3 * p.threeBet) / tight;
      let callThr = (p.vpip * 0.55 * (1 + 0.6 * p.station)) / tight;
      if (v.history.some((e) => e.street === "preflop" && e.type === "post" && e.seat === v.seat && e.to === bb)) callThr += 0.12;
      const bluff3 = pct > 0.25 && pct < 0.6 && this.rng.chance(p.bluff * 0.12);
      if (pct < threeThr || bluff3) {
        const to = Math.round(v.currentBet * (v.actsAfter === 0 ? 3 : 3.6));
        return to >= 0.45 * (v.stack + v.streetTo) ? { type: "raise", to: v.maxTo } : { type: "raise", to };
      }
      if (committed) return pct < 0.1 * (1 + p.station) ? { type: "call" } : passive;
      if (pct < callThr) return { type: "call" };
      return passive;
    }

    const fourThr = 0.025 * (1 + p.aggression);
    const callThr = (0.07 * (1 + p.station)) / (v.raisesThisStreet - 1);
    if (pct < fourThr) {
      const to = Math.round(v.currentBet * 2.3);
      return to >= 0.4 * (v.stack + v.streetTo) ? { type: "raise", to: v.maxTo } : { type: "raise", to };
    }
    if (pct < callThr || (committed && pct < 0.06 * (1 + p.station))) return { type: "call" };
    return passive;
  }

  private strength(v: DecisionView) {
    const key = `${v.street}`;
    let s = this.cache.get(key);
    if (!s) {
      s = { hs: handStrength(v.hole, v.board), draw: v.board.length < 5 && hasDraw(v.hole[0], v.hole[1], v.board) };
      this.cache.set(key, s);
    }
    return s;
  }

  private size(kind: "strong" | "medium" | "bluff"): number {
    const p = this.persona;
    const r = this.rng;
    switch (p.sizing) {
      case "fixed":
        return p.fixedSize * r.range(0.9, 1.1);
      case "random":
        return r.pick([0.33, 0.5, 0.66, 0.75, 1, 1.3]);
      case "reverse":
        return kind === "strong" ? r.range(0.3, 0.5) : kind === "medium" ? r.range(0.55, 0.8) : r.range(0.7, 1.2);
      default:
        return kind === "strong"
          ? r.range(0.7, 1.25)
          : kind === "medium"
            ? r.range(0.3, 0.55)
            : r.chance(0.6)
              ? r.range(0.7, 1.2)
              : r.range(0.33, 0.6);
    }
  }

  private bet(kind: "strong" | "medium" | "bluff", v: DecisionView): Move {
    const amount = Math.max(v.bigBlind, Math.round(this.size(kind) * v.pot));
    if (amount >= 0.65 * v.stack) return { type: "raise", to: v.maxTo };
    return { type: "raise", to: v.currentBet + amount };
  }

  private raise(v: DecisionView): Move {
    const to = Math.round(v.currentBet + this.rng.range(0.7, 1.1) * (v.pot + v.toCall));
    if (to - v.streetTo >= 0.6 * v.stack) return { type: "raise", to: v.maxTo };
    return { type: "raise", to };
  }

  private postflop(v: DecisionView): Move {
    const p = this.persona;
    const r = this.rng;
    const { hs, draw } = this.strength(v);
    const river = v.street === "river";
    const ip = v.actsAfter === 0;
    const multi = v.inHand - 2;

    if (v.toCall === 0) {
      // Continuation bet: the preflop raiser bets the flop often, whatever it brought.
      if (v.street === "flop" && v.currentBet === 0 && hs < 0.88) {
        const pre = v.history.filter((e) => e.street === "preflop" && e.type === "raise");
        const iRaisedLast = pre.length > 0 && pre[pre.length - 1].seat === v.seat;
        if (iRaisedLast && r.chance(p.cbet * (multi === 0 ? 1 : multi === 1 ? 0.6 : 0.35))) return this.bet(hs >= 0.66 ? "medium" : "bluff", v);
      }
      if (hs >= 0.88) {
        if (r.chance(p.slowplay)) return { type: "check" };
        return r.chance(0.55 + 0.45 * p.aggression) ? this.bet("strong", v) : { type: "check" };
      }
      const valueThr = clamp(0.66 + 0.06 * multi, 0.6, 0.9);
      if (hs >= valueThr) return r.chance(p.aggression * 0.75) ? this.bet("medium", v) : { type: "check" };
      if (draw && !river && r.chance(p.semiBluff * (multi > 0 ? 0.6 : 1))) return this.bet("bluff", v);
      if (hs < 0.45) {
        const chance = p.bluff * (ip ? 1.3 : 0.8) * (multi === 0 ? 1 : 0.4) * (river ? 1.1 : 0.9);
        if (r.chance(chance)) return this.bet("bluff", v);
      }
      return { type: "check" };
    }

    const betFraction = v.toCall / Math.max(1, v.pot - v.toCall);
    const price = v.toCall / (v.pot + v.toCall);
    const s = Math.min(betFraction, 2);
    const callThr = clamp(
      0.5 + p.foldBias + 0.22 * Math.min(s, 1.5) + 0.05 * multi - 0.3 * p.station + 0.08 * p.foldBig * s,
      0.2,
      0.97,
    );
    const canRaise = v.maxTo > v.currentBet && v.canAct > 1;

    if (canRaise && hs >= 0.92 && r.chance(0.25 + 0.5 * p.aggression)) return this.raise(v);
    if (canRaise && hs < 0.4 && r.chance(p.bluff * 0.18)) return this.raise(v);
    if (canRaise && draw && !river && r.chance(p.semiBluff * 0.25)) return this.raise(v);
    if (hs >= callThr) return { type: "call" };
    if (draw && !river && (v.street === "flop" ? 0.33 : 0.18) >= price * (1 - 0.4 * p.station)) return { type: "call" };
    if (r.chance(p.station * 0.15 * (1 - price))) return { type: "call" };
    return { type: "fold" };
  }
}
