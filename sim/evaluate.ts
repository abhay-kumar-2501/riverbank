import { adviseAction, analyze, buildOpponentModel, setDeepShoveGuard, setPreflopBluffGuard, setWetBoardGuard, type AnalyzeRequest } from "../src/lib/poker/analyze";
import { intToCard } from "../src/lib/poker/cards";
import { calculateEquity } from "../src/lib/poker/equity";
import { evaluateInts } from "../src/lib/poker/evaluator";
import { setStrategy, type StrategyParams } from "../src/lib/poker/decide";
import { setDecisionModel } from "../src/lib/poker/learned";
import { setFoldTracking } from "../src/lib/poker/model";
import type { GbdtJson } from "../src/lib/poker/gbdt";
import { comboWeight } from "../src/lib/poker/ranges";
import { BotPolicy, TAG_PERSONA, type Population } from "./bots";
import { playHand, type DecisionView, type Move, type Policy } from "./engine";
import { Rng } from "./rng";
import { BB, makeTable, SB, streams, type TableSpec } from "./table";
import { updateStyle } from "./actions";
import type { StyleStat } from "../src/lib/poker/features";

/**
 * Score the advice on simulated hands against held-out players.
 *
 * Every hand is played once per hero strategy with the same table, cards
 * and opponents (common random numbers), so differences in results come
 * from the strategies, not luck.
 */

/** "blind" = the full helper without running opponent stats (only differs in session mode). */
export type HeroMode = "app" | "app2" | "alt" | "nolearn" | "basic" | "simple" | "tag" | "blind" | "noguard" | "noshove" | "nofold" | "pfguard";

export interface Accuracy {
  decisions: number;
  /** Sum of |predicted − true| equity, for the app's read and for "random hands". */
  absErr: number;
  absErrRandom: number;
  bias: number;
  sqErr: number;
  sqErrRandom: number;
  /** Calibration: per predicted-equity decile, sum of predicted, sum of true, count. */
  calib: [number, number, number][];
  /** Information about opponents' real hands, in bits (vs. assuming any two cards). */
  bits: number;
  bitsCount: number;
  /** Times the real hand had (almost) no weight in the estimated range. */
  misses: number;
  /** Fold predictions when the app bets or raises. */
  folds: number;
  foldPred: number;
  foldActual: number;
  foldBrier: number;
  foldCalib: [number, number, number][];
  /** Bluffs suggested, and how often the bluff got everyone to fold. */
  bluffs: number;
  bluffFolds: number;
  ms: number;
}

export interface EvalResult {
  hands: number;
  modes: HeroMode[];
  /** Hero net result in big blinds, per mode. */
  net: Record<string, number>;
  netSq: Record<string, number>;
  /** Paired difference app − other, per other mode. */
  diff: Record<string, number>;
  diffSq: Record<string, number>;
  accuracy: Accuracy;
}

export function emptyAccuracy(): Accuracy {
  return {
    decisions: 0,
    absErr: 0,
    absErrRandom: 0,
    bias: 0,
    sqErr: 0,
    sqErrRandom: 0,
    calib: Array.from({ length: 10 }, () => [0, 0, 0] as [number, number, number]),
    bits: 0,
    bitsCount: 0,
    misses: 0,
    folds: 0,
    foldPred: 0,
    foldActual: 0,
    foldBrier: 0,
    foldCalib: Array.from({ length: 10 }, () => [0, 0, 0] as [number, number, number]),
    bluffs: 0,
    bluffFolds: 0,
    ms: 0,
  };
}

const FAST = { iterations: 3000, evIterations: 1500 };

/** Equity of the hero against the opponents' real cards, averaged over the cards still to come. */
export function trueEquity(hero: [number, number], opps: [number, number][], board: number[], rng: Rng): number {
  const known = new Set<number>([...hero, ...board, ...opps.flat()]);
  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!known.has(c)) deck.push(c);
  const need = 5 - board.length;
  const hand = new Int32Array(7);
  const runs: number[][] = [];
  if (need === 0) runs.push([]);
  else if (need === 1) for (const c of deck) runs.push([c]);
  else if (need === 2) for (let i = 0; i < deck.length; i++) for (let j = i + 1; j < deck.length; j++) runs.push([deck[i], deck[j]]);
  else
    for (let t = 0; t < 600; t++) {
      const pick: number[] = [];
      while (pick.length < need) {
        const c = deck[rng.int(deck.length)];
        if (!pick.includes(c)) pick.push(c);
      }
      runs.push(pick);
    }
  let share = 0;
  for (const run of runs) {
    const full = [...board, ...run];
    for (let i = 0; i < 5; i++) hand[2 + i] = full[i];
    hand[0] = hero[0];
    hand[1] = hero[1];
    const mine = evaluateInts(hand, 7);
    let ties = 0;
    let beaten = false;
    for (const o of opps) {
      hand[0] = o[0];
      hand[1] = o[1];
      const s = evaluateInts(hand, 7);
      if (s > mine) {
        beaten = true;
        break;
      }
      if (s === mine) ties++;
    }
    if (!beaten) share += 1 / (ties + 1);
  }
  return share / runs.length;
}

export function toRequest(v: DecisionView, withHistory: boolean): AnalyzeRequest {
  const pot = v.pot;
  const base: AnalyzeRequest = {
    hero: [intToCard(v.hole[0]), intToCard(v.hole[1])],
    board: v.board.map(intToCard),
    opponents: Math.max(1, v.inHand - 1),
    pot,
    toCall: v.toCall,
    heroStack: v.stack,
  };
  if (!withHistory) return base;
  return {
    ...base,
    history: v.history.slice(),
    heroSeat: v.seat,
    buttonSeat: v.button,
    liveSeats: v.liveSeats,
    stacks: Object.fromEntries(Object.entries(v.stacks).map(([k, x]) => [k, x])),
  };
}

export function toMove(v: DecisionView, action: string, sizeTo?: number): Move {
  if (action === "fold") return v.toCall > 0 ? { type: "fold" } : { type: "check" };
  if (action === "check") return { type: "check" };
  if (action === "call") return { type: "call" };
  return { type: "raise", to: v.streetTo + Math.max(1, sizeTo ?? v.minRaiseTo - v.streetTo) };
}

interface PendingBet {
  historyIndex: number;
  street: string;
  opponents: number;
  predicted: number;
  bluff: boolean;
}

class AppHero implements Policy {
  holes: Record<number, [number, number]> = {};
  pending: PendingBet[] = [];

  constructor(
    private mode: "app" | "basic" | "nolearn",
    private acc: Accuracy | null,
    private rng: Rng,
    /** Running reads on the other seats (session mode), as the live app keeps them. */
    private stats: Map<number, StyleStat> | null = null,
  ) {}

  decide(v: DecisionView): Move {
    const req = toRequest(v, this.mode !== "basic");
    if (this.stats && this.mode !== "basic")
      req.playerStats = [...this.stats.values()].filter((s) => s.seat !== v.seat && v.liveSeats.includes(s.seat));
    const t0 = Date.now();
    const r = analyze(req, { ...FAST, noLearned: this.mode === "nolearn" });
    if (this.acc) {
      this.acc.ms += Date.now() - t0;
      this.score(v, req, r.equity, r.equityVsRandom ?? r.equity);
    }
    if (this.acc && (r.advice.action === "bet" || r.advice.action === "raise") && r.advice.foldChance !== undefined) {
      this.pending.push({
        historyIndex: v.history.length,
        street: v.street,
        opponents: v.inHand - 1,
        predicted: r.advice.foldChance,
        bluff: r.advice.kind === "bluff",
      });
    }
    return toMove(v, r.advice.action, r.advice.sizeTo);
  }

  private score(v: DecisionView, req: AnalyzeRequest, eq: number, eqRandom: number) {
    const acc = this.acc!;
    const liveOpps = Object.keys(this.holes)
      .map(Number)
      .filter((s) => s !== v.seat && !v.history.some((e) => e.seat === s && e.type === "fold"));
    if (liveOpps.length === 0) return;
    const truth = trueEquity(v.hole, liveOpps.map((s) => this.holes[s]), v.board, this.rng);
    acc.decisions++;
    acc.absErr += Math.abs(eq - truth);
    acc.absErrRandom += Math.abs(eqRandom - truth);
    acc.bias += eq - truth;
    acc.sqErr += (eq - truth) ** 2;
    acc.sqErrRandom += (eqRandom - truth) ** 2;
    const bin = acc.calib[Math.min(9, Math.floor(eq * 10))];
    bin[0] += eq;
    bin[1] += truth;
    bin[2]++;

    if (this.mode !== "app") return;
    // How much the estimated range "knew" about each opponent's real hand.
    const model = buildOpponentModel(req);
    const reads = model.reading?.reads ?? [];
    reads.slice(0, model.ranges.length).forEach((read, i) => {
      const range = model.ranges[i];
      const real = this.holes[read.seat];
      if (!real) return;
      let w = 0;
      for (let j = 0; j < range.cum.length; j++) {
        const a = range.c1[j];
        const b = range.c2[j];
        if ((a === real[0] && b === real[1]) || (a === real[1] && b === real[0])) {
          w = comboWeight(range, j);
          break;
        }
      }
      const p = w / range.total;
      const uniform = 1 / range.cum.length;
      if (p < uniform * 0.01) acc.misses++;
      acc.bits += Math.log2(Math.max(p, uniform * 0.001) / uniform);
      acc.bitsCount++;
    });
  }

  settle(history: DecisionView["history"], heroSeat: number) {
    if (!this.acc) return;
    for (const b of this.pending) {
      const after = history.slice(b.historyIndex + 1);
      let folded = 0;
      let continued = false;
      for (const e of after) {
        if (e.street !== b.street || e.seat === heroSeat) break;
        if (e.type === "fold") folded++;
        else {
          continued = true;
          break;
        }
      }
      const allFold = !continued && folded >= b.opponents ? 1 : 0;
      const acc = this.acc;
      acc.folds++;
      acc.foldPred += b.predicted;
      acc.foldActual += allFold;
      acc.foldBrier += (b.predicted - allFold) ** 2;
      const bin = acc.foldCalib[Math.min(9, Math.floor(b.predicted * 10))];
      bin[0] += b.predicted;
      bin[1] += allFold;
      bin[2]++;
      if (b.bluff) {
        acc.bluffs++;
        acc.bluffFolds += allFold;
      }
    }
    this.pending = [];
  }
}

/** The original version-1 logic: equity against random hands plus simple thresholds. */
class SimpleHero implements Policy {
  decide(v: DecisionView): Move {
    const req = toRequest(v, false);
    const eq = calculateEquity(req.hero, req.board, req.opponents, { iterations: FAST.iterations }).equity;
    const street = req.board.length === 0 ? "preflop" : req.board.length === 3 ? "flop" : req.board.length === 4 ? "turn" : "river";
    const a = adviseAction(eq, req, street);
    return toMove(v, a.action, a.sizeTo);
  }
}

export function evaluate(
  seed: number,
  count: number,
  pop: Population,
  modes: HeroMode[],
  base: Partial<StrategyParams> | null = null,
  alt: Partial<StrategyParams> | null = null,
  models: { dm: Partial<GbdtJson> | null; dm2: Partial<GbdtJson> | null } = { dm: null, dm2: null },
  sessionLength = 0,
): EvalResult {
  const res: EvalResult = { hands: 0, modes, net: {}, netSq: {}, diff: {}, diffSq: {}, accuracy: emptyAccuracy() };
  for (const m of modes) {
    res.net[m] = 0;
    res.netSq[m] = 0;
    res.diff[m] = 0;
    res.diffSq[m] = 0;
  }
  // Session mode: the same opponents (personalities, seats) for `sessionLength` hands,
  // fresh cards each hand, button moving, stacks topped up; the helper keeps stats per mode.
  const stats: Record<string, Map<number, StyleStat>> = {};
  let sessionBase: TableSpec | null = null;
  for (let i = 0; i < count; i++) {
    let spec: TableSpec;
    if (sessionLength > 0) {
      if (i % sessionLength === 0) {
        sessionBase = makeTable(seed + Math.floor(i / sessionLength), pop);
        for (const m of modes) stats[m] = new Map();
      }
      const b = sessionBase!;
      spec = { ...b, seed: seed + 3_000_000 + i, button: b.seats[(b.seats.indexOf(b.button) + i) % b.seats.length] };
    } else spec = makeTable(seed + i, pop);
    const results: Record<string, number> = {};
    for (const mode of modes) {
      const rng = streams(spec.seed);
      const policies: Record<number, Policy> = {};
      for (const s of spec.seats) policies[s] = new BotPolicy(spec.personas[s], rng.bot(s));
      let app: AppHero | null = null;
      setStrategy(mode === "alt" ? { ...(base ?? {}), ...(alt ?? {}) } : base);
      setDecisionModel(mode === "app2" ? models.dm2 : models.dm);
      setWetBoardGuard(mode !== "noguard");
      setDeepShoveGuard(mode !== "noshove");
      setPreflopBluffGuard(mode === "pfguard");
      setFoldTracking(mode !== "nofold");
      if (mode === "app" || mode === "app2" || mode === "alt" || mode === "basic" || mode === "nolearn" || mode === "blind" || mode === "noguard" || mode === "noshove" || mode === "nofold" || mode === "pfguard") {
        const tracked = sessionLength > 0 && mode !== "blind" ? stats[mode] : null;
        app = new AppHero(mode === "alt" || mode === "app2" || mode === "blind" || mode === "noguard" || mode === "noshove" || mode === "nofold" || mode === "pfguard" ? "app" : mode, mode === "app" ? res.accuracy : null, new Rng(spec.seed + 99), tracked);
        policies[spec.heroSeat] = app;
      } else if (mode === "simple") policies[spec.heroSeat] = new SimpleHero();
      else policies[spec.heroSeat] = new BotPolicy(TAG_PERSONA, new Rng(spec.seed + 5));
      const hand = playHand({
        seats: spec.seats,
        button: spec.button,
        stacks: spec.stacks,
        policies,
        sb: SB,
        bb: BB,
        deckRng: rng.deck,
        reveal: app ? (holes) => (app!.holes = holes) : undefined,
      });
      app?.settle(hand.history, spec.heroSeat);
      if (sessionLength > 0) updateStyle((stats[mode] ??= new Map()), hand.history, spec.seats);
      const netBB = hand.net[spec.heroSeat] / BB;
      results[mode] = netBB;
      res.net[mode] += netBB;
      res.netSq[mode] += netBB * netBB;
    }
    // Paired differences against the first mode listed (normally "app").
    const ref = results[modes[0]];
    if (ref !== undefined)
      for (const m of modes) {
        const d = ref - results[m];
        res.diff[m] += d;
        res.diffSq[m] += d * d;
      }
    res.hands++;
  }
  return res;
}

export function mergeEval(a: EvalResult, b: EvalResult): EvalResult {
  a.hands += b.hands;
  for (const m of a.modes) {
    a.net[m] += b.net[m];
    a.netSq[m] += b.netSq[m];
    a.diff[m] += b.diff[m];
    a.diffSq[m] += b.diffSq[m];
  }
  const x = a.accuracy;
  const y = b.accuracy;
  for (const k of Object.keys(x) as (keyof Accuracy)[]) {
    if (k === "calib" || k === "foldCalib") {
      x[k].forEach((bin, i) => {
        bin[0] += y[k][i][0];
        bin[1] += y[k][i][1];
        bin[2] += y[k][i][2];
      });
    } else (x[k] as number) += y[k] as number;
  }
  return a;
}
