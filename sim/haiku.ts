/**
 * Haiku match: the helper plays no-limit hold'em against Claude Haiku.
 *
 *   npx esbuild sim/haiku.ts --bundle --platform=node --format=esm --outfile=sim/dist/haiku.mjs
 *   node sim/dist/haiku.mjs --hands 200 [--players 2] [--concurrency 6] [--seed 1] [--effort medium]
 *                           [--pop sim/out/pop-H.json] [--out sim/out/haiku-match.json]
 *
 * Duplicate format: every deal is played twice with the helper and Haiku
 * swapping seats (same cards, same bots), so card luck cancels out and the
 * result measures skill. With --players > 2 the extra seats are simulated
 * players from the given population. The helper keeps running stats on
 * every opponent through the match, as the live app does.
 *
 * Needs Anthropic API credentials (ANTHROPIC_API_KEY or `ant auth login`).
 * Cost is small: roughly 4 Haiku calls per hand per seat swap.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { analyze, type AnalyzeRequest } from "../src/lib/poker/analyze";
import { intToCard } from "../src/lib/poker/cards";
import type { PlayerStat } from "../src/lib/poker/ranges";
import { BotPolicy, POP_A, type Population } from "./bots";
import { playHand, type DecisionView, type Move, type Policy } from "./engine";
import { toMove, toRequest } from "./evaluate";
import { boardFacts, holeFacts } from "./cardfacts";
import { Rng } from "./rng";
import { BB, makeTable, SB, streams } from "./table";
import { updateStyle } from "./actions";
import type { StyleStat } from "../src/lib/poker/features";

const MODEL = "claude-haiku-5-5";

function args(): Record<string, string> {
  const out: Record<string, string> = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) if (a[i].startsWith("--")) out[a[i].slice(2)] = a[i + 1] ?? "";
  return out;
}

// ---------- describing the table to Haiku ----------

const SUIT_NAME: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
const card = (i: number) => {
  const c = intToCard(i);
  return (c[0] === "T" ? "10" : c[0]) + SUIT_NAME[c[1]];
};

function positionNames(seats: number[], button: number): Record<number, string> {
  const n = seats.length;
  const order = seats.map((_, k) => seats[(seats.indexOf(button) + k) % n]);
  const names: Record<number, string> = {};
  if (n === 2) {
    names[order[0]] = "Button/Small blind";
    names[order[1]] = "Big blind";
    return names;
  }
  const late = ["Cutoff", "Hijack", "Lojack", "Middle", "Early+1", "Under the gun"];
  names[order[0]] = "Button";
  names[order[1]] = "Small blind";
  names[order[2]] = "Big blind";
  for (let k = 3; k < n; k++) names[order[k]] = n - k <= late.length ? late[n - k - 1] : "Early";
  return names;
}

function describe(v: DecisionView, labels: Record<number, string>): string {
  const bb = (x: number) => `${+(x / BB).toFixed(1)} bb`;
  const who = (s: number) => (s === v.seat ? "You" : `Player ${s} (${labels[s]})`);
  const lines: string[] = [];
  lines.push(`No-limit Texas hold'em, ${v.liveSeats.length} players, blinds ${SB}/${BB} chips (amounts below are in big blinds).`);
  lines.push(`You are Player ${v.seat}, position: ${labels[v.seat]}.`);
  lines.push(`Your cards: ${holeFacts([v.hole[0], v.hole[1]])}`);
  lines.push(`Board: ${v.board.length ? v.board.map(card).join(" ") : "(none yet - preflop)"}`);
  if (v.board.length) lines.push(...boardFacts([v.hole[0], v.hole[1]], v.board));
  lines.push("Stacks now: " + v.liveSeats.map((s) => `${who(s)} ${bb(v.stacks[s])}`).join(", "));
  lines.push("", "Action so far:");
  let street = "";
  for (const e of v.history) {
    if (e.street !== street) {
      street = e.street;
      lines.push(`  ${street.toUpperCase()}:`);
    }
    const what =
      e.type === "post" ? `posts ${bb(e.to)}` :
      e.type === "bet" ? `bets ${bb(e.to)}` :
      e.type === "raise" ? `raises to ${bb(e.to)}` :
      e.type === "call" ? `calls (total ${bb(e.to)} this street)` : e.type === "check" ? "checks" : "folds";
    const verb = e.seat === v.seat ? what.replace(/^(post|bet|raise|call|check|fold)s/, "$1") : what;
    lines.push(`    ${who(e.seat)} ${verb}`);
  }
  lines.push("", `Pot: ${bb(v.pot)}. To call: ${bb(v.toCall)}. Your stack: ${bb(v.stack)}.`);
  const legal = [v.toCall > 0 ? "fold" : null, v.toCall > 0 ? `call ${bb(v.toCall)}` : "check"].filter(Boolean);
  if (v.maxTo > v.currentBet) legal.push(`raise to between ${bb(Math.min(v.minRaiseTo, v.maxTo))} and ${bb(v.maxTo)} (all-in) as your total bet this street`);
  lines.push(`Legal moves: ${legal.join("; ")}.`);
  return lines.join("\n");
}

const SYSTEM =
  "You are an expert no-limit Texas hold'em player in a cash game. Try to win as many chips as possible. " +
  "Each request shows one decision. Reply with your move; for a raise, give raise_to as your TOTAL bet this street in big blinds.";

const SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["fold", "check", "call", "raise"] },
    raise_to: { type: "number", description: "Total bet this street in big blinds (raise only; 0 otherwise)" },
    reason: { type: "string", description: "One short sentence" },
  },
  required: ["action", "raise_to", "reason"],
  additionalProperties: false,
};

interface HaikuReply {
  action: "fold" | "check" | "call" | "raise";
  raise_to: number;
  reason: string;
}

let clientInstance: Anthropic | null = null;
const client = { get messages() { return (clientInstance ??= new Anthropic()).messages; } };
let calls = 0;
let illegal = 0;
let inputTokens = 0;
let outputTokens = 0;

let mockRng: Rng | null = null;

/** --mock: a simple stand-in that calls or checks most of the time (tests the harness with no API calls). */
function mockReply(v: DecisionView): HaikuReply {
  const r = mockRng!.next();
  if (r < 0.15 && v.maxTo > v.currentBet) return { action: "raise", raise_to: (v.minRaiseTo / BB) * 1.5, reason: "mock" };
  if (r < 0.3 && v.toCall > 0) return { action: "fold", raise_to: 0, reason: "mock" };
  return { action: v.toCall > 0 ? "call" : "check", raise_to: 0, reason: "mock" };
}

async function askHaiku(v: DecisionView, labels: Record<number, string>, effort: string, log: string | null): Promise<Move> {
  const prompt = describe(v, labels);
  let reply: HaikuReply | null = mockRng ? mockReply(v) : null;
  for (let attempt = 0; attempt < 3 && !reply; attempt++) {
    try {
      const r = await client.messages.create({
        model: MODEL,
        max_tokens: 8000,
        system: SYSTEM,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort: effort as "low" | "medium" | "high", format: { type: "json_schema", schema: SCHEMA } },
      });
      calls++;
      inputTokens += r.usage.input_tokens;
      outputTokens += r.usage.output_tokens;
      if (r.stop_reason === "refusal") break;
      const text = r.content.find((b) => b.type === "text");
      if (text && text.type === "text") reply = JSON.parse(text.text) as HaikuReply;
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError || err instanceof Anthropic.APIConnectionError) {
        await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  const move = legalize(v, reply);
  if (log) appendFileSync(log, JSON.stringify({ prompt, reply, move }) + "\n");
  return move;
}

/** Turn Haiku's reply into a legal move (illegal choices are counted and repaired). */
function legalize(v: DecisionView, r: HaikuReply | null): Move {
  if (!r) {
    illegal++;
    return v.toCall > 0 ? { type: "fold" } : { type: "check" };
  }
  if (r.action === "fold") return v.toCall > 0 ? { type: "fold" } : (illegal++, { type: "check" });
  if (r.action === "check") return v.toCall > 0 ? (illegal++, { type: "fold" }) : { type: "check" };
  if (r.action === "call") return v.toCall > 0 ? { type: "call" } : (illegal++, { type: "check" });
  if (v.maxTo <= v.currentBet) return { type: "call" };
  const want = Math.round(r.raise_to * BB);
  const to = Math.max(Math.min(v.minRaiseTo, v.maxTo), Math.min(v.maxTo, want));
  if (to !== want) illegal++;
  return { type: "raise", to };
}

// ---------- the helper ----------

class Helper implements Policy {
  constructor(private stats: Map<number, StyleStat>) {}
  decide(v: DecisionView): Move {
    const req: AnalyzeRequest = toRequest(v, true);
    req.playerStats = [...this.stats.values()].filter((s) => s.seat !== v.seat && v.liveSeats.includes(s.seat)) as PlayerStat[];
    const r = analyze(req, { iterations: 4000, evIterations: 2000 });
    return toMove(v, r.advice.action, r.advice.sizeTo);
  }
}

// ---------- async play by replay ----------

class NeedDecision {
  constructor(public view: DecisionView) {}
}

/**
 * The hand engine is synchronous, so Haiku's turns are handled by replay:
 * play until Haiku must act, ask it, then replay the hand from the start
 * with the answers so far. Decks and bots use seeded streams, and every
 * earlier move is pinned, so each replay reaches the same spot.
 */
async function playDeal(
  seed: number,
  pop: Population,
  players: number,
  haikuSeat: number,
  helperSeat: number,
  stats: Map<number, StyleStat>,
  effort: string,
  log: string | null,
) {
  const spec = makeTable(seed, { ...pop, sizes: [2, 3, 4, 5, 6, 7, 8, 9].map((n) => (n === players ? 1 : 0)) });
  const labels = positionNames(spec.seats, spec.button);
  const pinned: Record<number, Move[]> = {};
  for (;;) {
    const rng = streams(spec.seed);
    const used: Record<number, number> = {};
    const pin = (seat: number, inner: Policy | null): Policy => ({
      decide(v) {
        const k = (used[seat] = (used[seat] ?? 0) + 1) - 1;
        const list = (pinned[seat] ??= []);
        if (inner === null) {
          if (k < list.length) return list[k];
          throw new NeedDecision(v);
        }
        const m = inner.decide(v); // always called, so bot random streams advance identically
        if (k < list.length) return list[k];
        list.push(m);
        return m;
      },
    });
    const policies: Record<number, Policy> = {};
    for (const s of spec.seats) {
      if (s === haikuSeat) policies[s] = pin(s, null);
      else if (s === helperSeat) policies[s] = pin(s, new Helper(stats));
      else policies[s] = pin(s, new BotPolicy(spec.personas[s], rng.bot(s)));
    }
    try {
      const hand = playHand({ seats: spec.seats, button: spec.button, stacks: spec.stacks, policies, sb: SB, bb: BB, deckRng: rng.deck });
      return { hand, spec };
    } catch (e) {
      if (!(e instanceof NeedDecision)) throw e;
      (pinned[haikuSeat] ??= []).push(await askHaiku(e.view, labels, effort, log));
    }
  }
}

async function main() {
  const a = args();
  const hands = Number(a.hands ?? 100);
  const players = Math.min(9, Math.max(2, Number(a.players ?? 2)));
  const conc = Number(a.concurrency ?? 6);
  const seed0 = Number(a.seed ?? 1) * 1_000_003 + 900_000_000; // far from every training/eval seed
  const effort = a.effort ?? "medium";
  if ("mock" in a) mockRng = new Rng(7);
  const out = a.out ?? "sim/out/haiku-match.json";
  const log = a.log ?? out.replace(/\.json$/, ".decisions.jsonl");
  writeFileSync(log, "");
  const popJson = a.pop ? JSON.parse(readFileSync(a.pop, "utf8")) : null;
  const pop: Population = popJson ? (popJson.population ?? popJson) : POP_A;

  // Helper's running reads on each seat, kept separately for each seat arrangement.
  const statsBySide = [new Map<number, StyleStat>(), new Map<number, StyleStat>()];
  const results: { deal: number; helperFirst: number; helperSecond: number }[] = [];
  let next = 0;
  const t0 = Date.now();

  async function worker() {
    while (next < hands) {
      const i = next++;
      const seed = seed0 + i;
      const net: number[] = [];
      for (const side of [0, 1]) {
        const haikuSeat = side === 0 ? 0 : 1;
        const helperSeat = side === 0 ? 1 : 0;
        const { hand, spec } = await playDeal(seed, pop, players, haikuSeat, helperSeat, statsBySide[side], effort, log);
        updateStyle(statsBySide[side], hand.history, spec.seats);
        net.push(hand.net[helperSeat] / BB);
      }
      results.push({ deal: i, helperFirst: net[0], helperSecond: net[1] });
      if (results.length % 10 === 0) report(false);
    }
  }

  function report(final: boolean) {
    const per = results.map((r) => (r.helperFirst + r.helperSecond) / 2);
    const n = per.length;
    const mean = per.reduce((s, x) => s + x, 0) / Math.max(1, n);
    const sd = Math.sqrt(per.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, n - 1));
    const summary = {
      model: MODEL,
      effort,
      players,
      deals: n,
      handsPlayed: n * 2,
      helperBbPer100: +(mean * 100).toFixed(1),
      se: +((sd / Math.sqrt(Math.max(1, n))) * 100).toFixed(1),
      haikuCalls: calls,
      haikuIllegalMoves: illegal,
      tokens: { input: inputTokens, output: outputTokens },
      minutes: +((Date.now() - t0) / 60000).toFixed(1),
    };
    console.log(
      `${final ? "FINAL " : ""}${n} deals (${n * 2} hands): helper ${summary.helperBbPer100 >= 0 ? "+" : ""}${summary.helperBbPer100} ± ${summary.se} bb/100 vs Haiku · ${calls} Haiku calls, ${illegal} repaired · ${summary.minutes} min`,
    );
    if (final) writeFileSync(out, JSON.stringify({ summary, results }, null, 1));
  }

  await Promise.all(Array.from({ length: conc }, worker));
  report(true);
  console.log(`saved ${out} (Haiku's prompts and replies: ${log})`);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
