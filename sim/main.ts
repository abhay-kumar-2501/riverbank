import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { StrategyParams } from "../src/lib/poker/decide";
import { setCalibration, type Calibration } from "../src/lib/poker/ranges";
import { NUM_FEATURES, FEATURE_NAMES, OUTCOMES } from "../src/lib/poker/features";
import { collectActions, type ActionData } from "./actions";
import { collectRollouts, type RolloutData } from "./rollouts";
import { setActionModel } from "../src/lib/poker/model";
import { setDecisionModel } from "../src/lib/poker/learned";
import { setWetBoardGuard } from "../src/lib/poker/analyze";
import { DECISION_FEATURES } from "../src/lib/poker/learned";
import { POP_A, POP_B, POP_C, type Population } from "./bots";
import { collect, emptyCounts, mergeCounts, type Counts } from "./collect";
import { evaluate, mergeEval, type EvalResult, type HeroMode } from "./evaluate";
import { check } from "./check";
import { loadFolder, realStats } from "./realstats";
import { evaluateReal, mergeRealEval, type RealEval } from "./realeval";
import { learnFrequencies, mergeScores, scoreActions, type ActionScore } from "./realactions";
import { collectBiasData, fitBias, mergeBiasData, type BiasData } from "./fitbias";
import { setOutcomeBias } from "../src/lib/poker/model";
import { simStats } from "./simstats";
import { statDistance, type PopStats } from "./stats";
import { TRAITS, type Population as PopType } from "./bots";
import { Rng } from "./rng";
import { fit } from "./fit";

/**
 * Simulation CLI. Build with esbuild, then for example:
 *   node sim/dist/sim.mjs collect --pop A --hands 2000000 --out sim/out/counts-A.json
 *   node sim/dist/sim.mjs fit --in sim/out/counts-A.json --out src/lib/poker/calibration.json
 *   node sim/dist/sim.mjs eval --pop B --hands 100000 --cal src/lib/poker/calibration.json --out sim/out/eval.json
 */

type PopName = string;
type Task =
  | { kind: "collect"; seed: number; count: number; pop: PopName }
  | { kind: "actions"; seed: number; count: number; pop: PopName }
  | { kind: "simstats"; seed: number; count: number; population: PopType }
  | { kind: "biasdata"; dir: string; from: number; count: number; cal: string | null; actionModel: string | null }
  | {
      kind: "realactions";
      dir: string;
      from: number;
      count: number;
      freq: string;
      cal: string | null;
      actionModel: string | null;
    }
  | {
      kind: "realeval";
      dir: string;
      from: number;
      count: number;
      perHand: number;
      cal: string | null;
      actionModel: string | null;
      decisionModel: string | null;
    }
  | {
      kind: "rollouts";
      seed: number;
      count: number;
      pop: PopName;
      cal: string | null;
      actionModel: string | null;
      decisionModel: string | null;
      stateOffset: number;
    }
  | {
      kind: "eval";
      seed: number;
      count: number;
      pop: PopName;
      modes: HeroMode[];
      cal: string | null;
      base: Partial<StrategyParams> | null;
      alt: Partial<StrategyParams> | null;
      actionModel?: string | null;
      decisionModel?: string | null;
      decisionModel2?: string | null;
      sessionLength?: number;
    };

const POPS: Record<string, Population> = { A: POP_A, B: POP_B, C: POP_C };

/**
 * Resolve a population name: A, B, C, a JSON file (a fitted population from
 * `fitpop`), or "mix:<name|file>=<weight>,…" for a per-seat mixture.
 */
function getPop(name: string): Population {
  if (POPS[name]) return POPS[name];
  if (name.startsWith("mix:")) {
    const parts = name.slice(4).split(",").map((p) => p.split("="));
    const mix = parts.map(([n, w]) => ({ pop: getPop(n), weight: Number(w) }));
    return { ...mix[0].pop, name, mix };
  }
  const json = JSON.parse(readFileSync(name, "utf8"));
  return (json.population ?? json) as Population;
}

function loadCalibration(path: string | null): Calibration | null {
  return path ? (JSON.parse(readFileSync(path, "utf8")) as Calibration) : null;
}

function loadJson<T>(path: string | null | undefined): T | null {
  return path && path !== "none" ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
}

function runTask(task: Task): Counts | EvalResult | ActionData | RolloutData | PopStats | RealEval | ActionScore | BiasData {
  // Every task may carry the real-data bias correction for the action model.
  setOutcomeBias(loadJson((task as { bias?: string | null }).bias));
  // The wet-board guard is on unless a task says otherwise (eval modes also set it per mode).
  setWetBoardGuard((task as { guard?: string }).guard !== "off");
  if (task.kind === "collect") return collect(task.seed, task.count, getPop(task.pop));
  if (task.kind === "actions") return collectActions(task.seed, task.count, getPop(task.pop));
  if (task.kind === "simstats") return simStats(task.seed, task.count, task.population);
  if (task.kind === "biasdata") {
    setCalibration(loadCalibration(task.cal));
    setActionModel(loadJson(task.actionModel));
    setOutcomeBias(null);
    const hands = loadFolder(task.dir, task.from + task.count).slice(task.from);
    return collectBiasData(hands, task.from + 11);
  }
  if (task.kind === "realactions") {
    setCalibration(loadCalibration(task.cal));
    setActionModel(loadJson(task.actionModel));
    const hands = loadFolder(task.dir, task.from + task.count).slice(task.from);
    return scoreActions(hands, JSON.parse(readFileSync(task.freq, "utf8")), task.from + 3);
  }
  if (task.kind === "realeval") {
    setCalibration(loadCalibration(task.cal));
    setActionModel(loadJson(task.actionModel));
    setDecisionModel(loadJson(task.decisionModel));
    const hands = loadFolder(task.dir).slice(task.from, task.from + task.count);
    return evaluateReal(hands, task.from + 1, task.perHand);
  }
  setCalibration(loadCalibration(task.cal));
  setActionModel(loadJson(task.actionModel));
  setDecisionModel(loadJson(task.decisionModel));
  if (task.kind === "rollouts") return collectRollouts(task.seed, task.count, getPop(task.pop), task.stateOffset);
  return evaluate(task.seed, task.count, getPop(task.pop), task.modes, task.base, task.alt, {
    dm: loadJson(task.decisionModel),
    dm2: loadJson(task.decisionModel2),
  }, task.sessionLength ?? 0);
}

if (!isMainThread) {
  parentPort!.postMessage(runTask(workerData as Task));
} else {
  void main();
}

function args(): Record<string, string> {
  const out: Record<string, string> = { _: process.argv[2] ?? "" };
  for (let i = 3; i < process.argv.length; i += 2) out[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
  return out;
}

async function parallel<T>(tasks: Task[], onDone: (r: T, done: number) => void): Promise<void> {
  const workers = Math.min(tasks.length, Number(process.env.SIM_WORKERS ?? 9));
  let next = 0;
  let done = 0;
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      if (next >= tasks.length) return;
      const task = tasks[next++];
      const w = new Worker(new URL(import.meta.url), { workerData: task });
      w.once("message", (r: T) => {
        done++;
        onDone(r, done);
        void w.terminate();
        if (done === tasks.length) resolve();
        else start();
      });
      w.once("error", reject);
    };
    for (let i = 0; i < workers; i++) start();
  });
}

function save(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

async function main() {
  const a = args();
  const t0 = Date.now();
  const hands = Number(a.hands ?? 100000);
  const seed = Number(a.seed ?? 1);
  const chunk = Number(a.chunk ?? 20000);
  const pop = (a.pop ?? "A") as PopName;
  const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${msg}`);

  if (a._ === "collect") {
    const tasks: Task[] = [];
    for (let s = 0; s < hands; s += chunk) tasks.push({ kind: "collect", seed: seed + s, count: Math.min(chunk, hands - s), pop });
    const total = emptyCounts();
    await parallel<Counts>(tasks, (r, done) => {
      mergeCounts(total, r);
      log(`collected ${total.hands.toLocaleString()} hands (${done}/${tasks.length} chunks)`);
    });
    save(a.out, total);
    log(`saved ${a.out}`);
  } else if (a._ === "fit") {
    const counts = JSON.parse(readFileSync(a.in, "utf8")) as Counts;
    const cal = fit(counts, { dirichlet: Number(a.alpha ?? 10) });
    cal.meta = { ...cal.meta, population: a.population ?? "A (training)" };
    save(a.out, cal);
    log(`fitted ${Object.keys(cal.preflop).length} preflop keys, ${Object.keys(cal.post).length} postflop contexts → ${a.out}`);
  } else if (a._ === "eval") {
    const modes = (a.modes ?? "app,basic,simple,tag").split(",") as HeroMode[];
    const cal = a.cal && a.cal !== "none" ? a.cal : null;
    const base = a.base ? (JSON.parse(a.base) as Partial<StrategyParams>) : null;
    const actionModel = a.am && a.am !== "none" ? a.am : null;
    const decisionModel = a.dm && a.dm !== "none" ? a.dm : null;
    const decisionModel2 = a.dm2 && a.dm2 !== "none" ? a.dm2 : null;
    const alt = a.alt ? (JSON.parse(a.alt) as Partial<StrategyParams>) : null;
    const tasks: Task[] = [];
    const evalChunk = Number(a.chunk ?? 2000);
    for (let s = 0; s < hands; s += evalChunk)
      tasks.push({ kind: "eval", seed: seed + s, count: Math.min(evalChunk, hands - s), pop, modes, cal, base, alt, actionModel, decisionModel, decisionModel2, bias: a.bias ?? null, sessionLength: Number(a.session ?? 0) } as Task);
    let total: EvalResult | null = null;
    await parallel<EvalResult>(tasks, (r, done) => {
      total = total ? mergeEval(total, r) : r;
      if (done % 5 === 0 || done === tasks.length) log(`evaluated ${total.hands.toLocaleString()} hands (${done}/${tasks.length})`);
    });
    save(a.out, total);
    log(`saved ${a.out}`);
  } else if (a._ === "actions") {
    // Sessions → binary feature rows for the action model.
    const sessions = Number(a.sessions ?? 1000);
    const per = Number(a.chunk ?? 100);
    const tasks: Task[] = [];
    for (let s = 0; s < sessions; s += per) tasks.push({ kind: "actions", seed: seed + s, count: Math.min(per, sessions - s), pop });
    mkdirSync(dirname(a.out), { recursive: true });
    writeFileSync(`${a.out}.x.f32`, "");
    writeFileSync(`${a.out}.y.u8`, "");
    let rows = 0;
    await parallel<ActionData>(tasks, (r, done) => {
      appendFileSync(`${a.out}.x.f32`, Buffer.from(r.x.buffer, r.x.byteOffset, r.x.byteLength));
      appendFileSync(`${a.out}.y.u8`, Buffer.from(r.y.buffer, r.y.byteOffset, r.y.byteLength));
      rows += r.rows;
      if (done % 10 === 0 || done === tasks.length) log(`${rows.toLocaleString()} decision rows (${done}/${tasks.length} chunks)`);
    });
    save(`${a.out}.meta.json`, { rows, features: FEATURE_NAMES, numFeatures: NUM_FEATURES, outcomes: OUTCOMES, pop });
    log(`saved ${a.out}.*`);
  } else if (a._ === "rollouts") {
    const per = Number(a.chunk ?? 500);
    const tasks: Task[] = [];
    for (let s = 0; s < hands; s += per)
      tasks.push({
        kind: "rollouts",
        seed: seed + s,
        count: Math.min(per, hands - s),
        pop,
        cal: a.cal && a.cal !== "none" ? a.cal : null,
        actionModel: a.am && a.am !== "none" ? a.am : null,
        decisionModel: a.dm && a.dm !== "none" ? a.dm : null,
        stateOffset: s * 2,
        bias: a.bias ?? null,
      } as Task);
    mkdirSync(dirname(a.out), { recursive: true });
    for (const ext of ["x.f32", "y.f32", "net.f32", "state.i32", "def.u8", "base.u8"]) writeFileSync(`${a.out}.${ext}`, "");
    let rows = 0;
    let states = 0;
    const buf = (t: ArrayBufferView) => Buffer.from(t.buffer, t.byteOffset, t.byteLength);
    await parallel<RolloutData>(tasks, (r, done) => {
      appendFileSync(`${a.out}.x.f32`, buf(r.x));
      appendFileSync(`${a.out}.y.f32`, buf(r.y));
      appendFileSync(`${a.out}.net.f32`, buf(r.net));
      appendFileSync(`${a.out}.state.i32`, buf(r.state));
      appendFileSync(`${a.out}.def.u8`, buf(r.isDefault));
      appendFileSync(`${a.out}.base.u8`, buf(r.isBase));
      rows += r.rows;
      states += r.states;
      if (done % 5 === 0 || done === tasks.length) log(`${states.toLocaleString()} decision points, ${rows.toLocaleString()} rows (${done}/${tasks.length})`);
    });
    save(`${a.out}.meta.json`, { rows, states, features: DECISION_FEATURES, numFeatures: DECISION_FEATURES.length, pop });
    log(`saved ${a.out}.*`);
  } else if (a._ === "fitpop") {
    // Fit a population so its statistics match real hands (evolution strategy on identical deals).
    const real = JSON.parse(readFileSync(a.real, "utf8")) as PopStats;
    const sessions = Number(a.sessions ?? 60);
    const gens = Number(a.gens ?? 30);
    const l1 = (x: number[], y: number[]) => (x.length && y.length ? x.reduce((s, v, i) => s + Math.abs(v - y[i]), 0) : 0);
    const score = (st: PopStats) => statDistance(st, real) + 0.3 * l1(st.vpipHist, real.vpipHist) + 0.3 * l1(st.pfrHist, real.pfrHist);
    const sizes = real.tableSize.slice(2, 10).map((v, i) => v + (i === 7 ? real.tableSize[10] ?? 0 : 0));
    const start = (a.from ? POPS[a.from] : POP_A) as PopType;
    let best: PopType = { ...start, name: "H (fitted to real hands)", sizes, scale: Object.fromEntries(TRAITS.map((t) => [t, 1])) };
    const runAll = async (pops: PopType[]) => {
      const res: PopStats[] = new Array(pops.length);
      let k = 0;
      await new Promise<void>((resolve, reject) => {
        let done = 0;
        const next = () => {
          if (k >= pops.length) return;
          const i = k++;
          const w = new Worker(new URL(import.meta.url), { workerData: { kind: "simstats", seed: 4242, count: sessions, population: pops[i] } });
          w.once("message", (r: PopStats) => {
            res[i] = r;
            void w.terminate();
            if (++done === pops.length) resolve();
            else next();
          });
          w.once("error", reject);
        };
        for (let t = 0; t < Math.min(9, pops.length); t++) next();
      });
      return res;
    };
    let [bestStats] = await runAll([best]);
    let bestScore = score(bestStats);
    log(`start distance ${bestScore.toFixed(4)}`);
    const rng = new Rng(7);
    let sigma = 0.25;
    const types = Object.keys(best.weights);
    const styles = ["honest", "random", "reverse", "fixed"] as const;
    for (let g = 0; g < gens; g++) {
      const kids: PopType[] = [];
      for (let c = 0; c < 9; c++) {
        const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
        const weights = Object.fromEntries(types.map((t) => [t, Math.max(0.005, best.weights[t] * Math.exp(sigma * gauss()))]));
        const scale = Object.fromEntries(TRAITS.map((t) => [t, Math.min(3, Math.max(0.2, (best.scale?.[t] ?? 1) * Math.exp(sigma * 0.7 * gauss())))]));
        const sizing = Object.fromEntries(styles.map((st) => [st, Math.max(0.01, best.sizing[st] * Math.exp(sigma * gauss()))])) as PopType["sizing"];
        const randomShare = Math.min(0.6, Math.max(0, (best.randomShare ?? 0) + sigma * 0.2 * gauss()));
        kids.push({ ...best, weights, scale, sizing, randomShare });
      }
      const stats = await runAll(kids);
      const scores = stats.map(score);
      const i = scores.indexOf(Math.min(...scores));
      if (scores[i] < bestScore) {
        best = kids[i];
        bestStats = stats[i];
        bestScore = scores[i];
        sigma *= 1.15;
      } else sigma *= 0.85;
      log(`gen ${g + 1}: best distance ${bestScore.toFixed(4)} (step ${sigma.toFixed(3)})`);
    }
    save(a.out, { population: best, stats: bestStats, real, distance: bestScore });
    log(`saved ${a.out}`);
  } else if (a._ === "simstats") {
    const population = (a.popfile ? JSON.parse(readFileSync(a.popfile, "utf8")).population : POPS[pop]) as PopType;
    const r = await new Promise<PopStats>((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { kind: "simstats", seed: 4242, count: Number(a.sessions ?? 60), population } });
      w.once("message", (x: PopStats) => {
        void w.terminate();
        resolve(x);
      });
      w.once("error", reject);
    });
    console.log(JSON.stringify(r));
  } else if (a._ === "fitbias") {
    const total = Number(a.hands ?? 60000);
    const per = Number(a.chunk ?? 4000);
    const tasks: Task[] = [];
    for (let f = 0; f < total; f += per)
      tasks.push({ kind: "biasdata", dir: a.dir, from: f, count: Math.min(per, total - f), cal: a.cal ?? null, actionModel: a.am });
    const parts: BiasData[] = [];
    await parallel<BiasData>(tasks, (r, done) => {
      parts.push(r);
      if (done % 5 === 0 || done === tasks.length) log(`bias data: ${parts.reduce((x, p) => x + p.n, 0).toLocaleString()} decisions (${done}/${tasks.length})`);
    });
    const data = mergeBiasData(parts);
    const { bias, report } = fitBias(data);
    save(a.out, { bias, report, meta: { decisions: data.n, source: a.dir, created: new Date().toISOString() } });
    const keys = Object.keys(report);
    const wb = keys.reduce((x, k) => x + report[k]!.before * report[k]!.n, 0) / keys.reduce((x, k) => x + report[k]!.n, 0);
    const wa = keys.reduce((x, k) => x + report[k]!.after * report[k]!.n, 0) / keys.reduce((x, k) => x + report[k]!.n, 0);
    log(`fitted ${keys.length} situation keys on ${data.n.toLocaleString()} real decisions; training log loss ${wb.toFixed(4)} → ${wa.toFixed(4)} → ${a.out}`);
  } else if (a._ === "freqtable") {
    // Outcome frequencies by situation, learned from real training hands (no hole cards).
    const hands = loadFolder(a.dir, Number(a.limit ?? 150000));
    save(a.out, learnFrequencies(hands));
    log(`frequency table from ${hands.length.toLocaleString()} hands → ${a.out}`);
  } else if (a._ === "realactions") {
    const total = Number(a.hands ?? 40000);
    const per = Number(a.chunk ?? 4000);
    const tasks: Task[] = [];
    for (let f = 0; f < total; f += per)
      tasks.push({ kind: "realactions", dir: a.dir, from: f, count: Math.min(per, total - f), freq: a.freq, cal: a.cal ?? null, actionModel: a.am && a.am !== "none" ? a.am : null, bias: a.bias ?? null } as Task);
    let tot: ActionScore | null = null;
    await parallel<ActionScore>(tasks, (r) => {
      tot = tot ? mergeScores(tot, r) : r;
    });
    const t = tot!;
    const out = {
      decisions: t.n,
      logLoss: { model: t.model / t.n, tables: t.table / t.n, realFrequencies: t.freq / t.n, uniform: t.uniform / t.n },
      foldDecisions: t.foldN,
      foldBrier: { model: t.foldBrierModel / t.foldN, tables: t.foldBrierTable / t.foldN, realFrequencies: t.foldBrierFreq / t.foldN },
      foldCalibration: t.foldCalib.filter((b) => b[2] > 30).map((b) => `${Math.round((b[0] / b[2]) * 100)}→${Math.round((b[1] / b[2]) * 100)}`).join(" "),
    };
    console.log(JSON.stringify(out));
    if (a.out) save(a.out, out);
  } else if (a._ === "realeval") {
    const total = Number(a.hands ?? 10000);
    const per = Number(a.chunk ?? 500);
    // --skip: start after the first N hands (the Pluribus training half is never evaluated on).
    const skip = Number(a.skip ?? 0);
    const tasks: Task[] = [];
    for (let f = 0; f < total; f += per)
      tasks.push({
        kind: "realeval",
        dir: a.dir,
        from: skip + f,
        count: Math.min(per, total - f),
        perHand: Number(a.perhand ?? 2),
        cal: a.cal && a.cal !== "none" ? a.cal : null,
        actionModel: a.am && a.am !== "none" ? a.am : null,
        decisionModel: a.dm && a.dm !== "none" ? a.dm : null,
        bias: a.bias ?? null,
        guard: a.guard ?? "on",
      } as Task);
    let tot: RealEval | null = null;
    await parallel<RealEval>(tasks, (r, done) => {
      tot = tot ? mergeRealEval(tot, r) : r;
      if (done % 5 === 0 || done === tasks.length) log(`real-hand decisions scored: ${tot.decisions} (${done}/${tasks.length})`);
    });
    const t = tot!;
    console.log(
      JSON.stringify({
        decisions: t.decisions,
        equityErrorPts: (t.absErr / t.decisions) * 100,
        equityErrorRandomPts: (t.absErrRandom / t.decisions) * 100,
        bitsPerOpponent: t.bits / t.bitsCount,
        realHandRuledOutPct: (t.misses / t.bitsCount) * 100,
        agreeAppPct: (t.agreeApp / t.decisions) * 100,
        agreeSimplePct: (t.agreeSimple / t.decisions) * 100,
        pluribusDecisions: t.pluribusDecisions,
        pluribusAgreeAppPct: (t.pluribusAgreeApp / t.pluribusDecisions) * 100,
        pluribusAgreeSimplePct: (t.pluribusAgreeSimple / t.pluribusDecisions) * 100,
        confusionAppVsPluribus: t.confusion,
      }),
    );
    if (a.out) save(a.out, t);
  } else if (a._ === "realstats") {
    const { hands, stats } = realStats(a.dir, a.limit ? Number(a.limit) : undefined, Number(a.skip ?? 0));
    const shown = hands.filter((h) => Object.keys(h.holes).length > 0).length;
    log(`${hands.length.toLocaleString()} hands parsed (${shown.toLocaleString()} with some hole cards shown)`);
    console.log(JSON.stringify(stats));
    if (a.out) save(a.out, stats);
  } else if (a._ === "check") {
    console.log(check(hands, pop as "A" | "B" | "C"));
  } else {
    console.log("usage: collect | fit | eval | check  (see sim/main.ts)");
  }
}
