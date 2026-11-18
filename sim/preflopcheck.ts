/**
 * Facing one raise before the flop: how often does the helper say fold, compared with
 * Pluribus and the professionals it played? Replays real hands (every card known),
 * asks the app at each decision where exactly one player has raised, and groups the
 * spots by seat, raise size and players already in.
 *
 *   node sim/dist/preflopcheck.mjs --dir sim/data/phh-dataset/data/pluribus [--skip 0 --hands 5000] [--strategy JSON]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { analyze, type AnalyzeRequest } from "../src/lib/poker/analyze";
import { intToCard } from "../src/lib/poker/cards";
import { decidePreflop, setStrategy } from "../src/lib/poker/decide";
import { setDecisionModel } from "../src/lib/poker/learned";
import { setActionModel, setOutcomeBias } from "../src/lib/poker/model";
import { blindSeats, handPercentile, postflopOrder, readOpponents, setCalibration, type HistoryEntry } from "../src/lib/poker/ranges";
import { loadFolder } from "./realstats";

const a: Record<string, string> = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[i + 1] ?? "";
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
setCalibration(json("src/lib/poker/calibration.json"));
setActionModel(json("src/lib/poker/actionModel.json"));
setOutcomeBias(json("src/lib/poker/outcomeBias.json"));
setDecisionModel(json("src/lib/poker/decisionModel.json"));
if (a.strategy) setStrategy(JSON.parse(a.strategy));

const skip = Number(a.skip ?? 0);
const hands = loadFolder(a.dir, skip + Number(a.hands ?? 100000)).slice(skip);
const FAST = { iterations: 2000, evIterations: 1000 };
const cat = (t: string) => (t === "fold" ? "fold" : t === "check" || t === "call" ? "call" : "raise");

interface Row {
  who: "pluribus" | "pro";
  seat: string;
  size: string;
  callers: number;
  hand: number;
  actual: string;
  engine: string;
  app: string;
  learned: boolean;
  eq: number;
  need: number;
  callers2: number;
  raiserTop: number;
  sizeBb: number;
  hi: number;
  handIndex: number;
  stackBb: number;
}
const rows: Row[] = [];

for (const [hi, hand] of hands.entries()) {
  const put = new Map<number, number>();
  let currentBet = 0;
  let raises = 0;
  let callers = 0;
  let raiser = -1;
  let raiseTo = 0;
  const acted = new Set<number>();
  const folded = new Set<number>();
  for (let i = 0; i < hand.history.length; i++) {
    const e = hand.history[i];
    if (e.street !== "preflop") break;
    if (e.type !== "post" && raises === 1 && !acted.has(e.seat) && hand.holes[e.seat] && e.seat !== raiser) {
      const before: HistoryEntry[] = hand.history.slice(0, i);
      const myTo = put.get(e.seat) ?? 0;
      const pot = [...put.values()].reduce((x, y) => x + y, 0);
      const stacks: Record<string, number> = {};
      for (const s of hand.seats) stacks[s] = hand.stacks[s] - (put.get(s) ?? 0);
      const live = hand.seats.filter((s) => s !== e.seat && !folded.has(s));
      const req: AnalyzeRequest = {
        hero: hand.holes[e.seat].map(intToCard),
        board: [],
        opponents: live.length,
        pot,
        toCall: Math.max(0, currentBet - myTo),
        heroStack: stacks[e.seat],
        history: before,
        heroSeat: e.seat,
        buttonSeat: hand.button,
        liveSeats: hand.seats,
        stacks,
      };
      try {
        const r = analyze(req, FAST);
        const ctx = { buttonSeat: hand.button, liveSeats: hand.seats };
        const reading = readOpponents(before, e.seat, ctx);
        const eng = decidePreflop({
          hero: req.hero,
          heroSeat: e.seat,
          ctx,
          reading,
          pot,
          toCall: req.toCall,
          heroStack: req.heroStack,
          equity: r.equity,
          opponents: live.length,
          bigBlind: 2,
          opponentStacks: live.map((s) => stacks[s]),
        });
        const { bb, sb } = blindSeats(ctx);
        const order = postflopOrder(ctx);
        const seat = e.seat === bb ? "BB" : e.seat === sb ? "SB" : order.indexOf(e.seat) > order.indexOf(raiser) ? "IP" : "OOP";
        const sizeBb = raiseTo / 2;
        rows.push({
          who: hand.players[e.seat] === "Pluribus" ? "pluribus" : "pro",
          seat,
          size: sizeBb <= 2.25 ? "min" : sizeBb <= 3.25 ? "2.5-3x" : "3x+",
          callers,
          hand: handPercentile(req.hero),
          actual: cat(e.type),
          engine: cat(eng.action),
          app: cat(r.advice.action),
          learned: Boolean(r.decision?.learned),
          eq: r.equity,
          need: Math.min(req.toCall, req.heroStack) / (pot + Math.min(req.toCall, req.heroStack)),
          callers2: live.length,
          raiserTop: reading.lastRaiseTop ?? 0.18,
          sizeBb,
          hi: hand.holes[e.seat][0] * 100 + hand.holes[e.seat][1],
          handIndex: skip + hi,
          stackBb: Math.min(req.heroStack, Math.max(...live.map((s) => stacks[s]))) / 2,
        });
      } catch {
        // skip unreadable spots
      }
    }
    if (e.type !== "post") acted.add(e.seat);
    if (e.type === "fold") folded.add(e.seat);
    if (e.type === "call" && raises === 1) callers++;
    if (e.type === "raise" || e.type === "bet") {
      raises++;
      raiser = e.seat;
      raiseTo = e.to;
    }
    if (e.type === "post" || e.type === "call" || e.type === "raise" || e.type === "bet") {
      put.set(e.seat, Math.max(put.get(e.seat) ?? 0, e.to));
      currentBet = Math.max(currentBet, e.to);
    }
  }
}

if (a.out) writeFileSync(a.out, JSON.stringify(rows));
const group = (label: string, f: (r: Row) => boolean) => {
  const g = rows.filter(f);
  if (g.length < 20) return;
  const p = (k: "actual" | "engine" | "app", v: string) => `${((100 * g.filter((r) => r[k] === v).length) / g.length).toFixed(0)}%`.padStart(4);
  console.log(
    `${label.padEnd(26)} n=${String(g.length).padStart(5)}  fold: real ${p("actual", "fold")}  engine ${p("engine", "fold")}  app ${p("app", "fold")}   raise: real ${p("actual", "raise")} app ${p("app", "raise")}`,
  );
};
console.log(`${rows.length} spots facing one raise`);
for (const who of ["pluribus", "pro"] as const) {
  group(`${who} all`, (r) => r.who === who);
  for (const seat of ["BB", "SB", "IP", "OOP"]) group(`${who} ${seat}`, (r) => r.who === who && r.seat === seat);
  for (const size of ["min", "2.5-3x", "3x+"]) group(`${who} ${size}`, (r) => r.who === who && r.size === size);
  group(`${who} callers 1+`, (r) => r.who === who && r.callers > 0);
}
