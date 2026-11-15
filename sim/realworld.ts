/**
 * Real-world test with realistic opponents: does following the helper beat playing on your own?
 *
 * The first version of this test (sim/out/trials-1114) used Claude Haiku opponents that
 * were only told a player type in words. Measured afterwards, they played 71% of hands
 * (real players at $0.25/$0.50: 26%) and folded to a bet 17–33% of the time (real: 45–81%),
 * and Haiku misread its own cards about 1 time in 5. So its money results could not be
 * carried over to a table of real people. This version fixes that:
 *
 * - The mix of player types is the mix found in 385,068 real hands (sim/realtypes.ts).
 * - Each opponent is told, as numbers, how real players of its type play: how many hands
 *   from its seat, and how often they fold to a bet of the size it faces.
 * - Every prompt spells out the cards: suited / offsuit / pair, how strong the starting
 *   hand is, and after the flop what the player holds and how many hands it beats.
 * - `--check` measures the opponents with the same code used on the real hands (stats.ts)
 *   and grades each habit against the real number. Only a table that passes is used for
 *   money results.
 *
 * Every deal is played twice from the same seat with the same cards and the same opponents:
 * once following the helper, once by Haiku thinking on its own as a careful player (given
 * the same card facts). The helper starts each 50-deal session with no reads and learns the
 * opponents as it goes, like the live app. Results are shown before and after a 5% rake
 * (at most 3 bb, only when a flop is dealt).
 *
 *   npx esbuild sim/realworld.ts --bundle --platform=node --format=esm --outfile=sim/dist/realworld.mjs
 *   node --env-file=.env.local sim/dist/realworld.mjs --check --sessions 8 --deals 40 --budget 1 --out sim/out/rw2-check.json
 *   node --env-file=.env.local sim/dist/realworld.mjs --sessions 24 --deals 50 --budget 7 --out sim/out/rw2-main.json
 *   (add --mock for a free dry run with random answers)
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { analyze, type AnalyzeRequest } from "../src/lib/poker/analyze";
import { drawType } from "../src/lib/poker/features";
import { heroBoardPct } from "../src/lib/poker/model";
import { handPercentileInts, type PlayerStat } from "../src/lib/poker/ranges";
import type { StyleStat } from "../src/lib/poker/features";
import { playHand, type DecisionView, type HandResult, type Move, type Policy } from "./engine";
import { toMove, toRequest } from "./evaluate";
import { Rng } from "./rng";
import { BB, makeTable, SB, streams } from "./table";
import { updateStyle } from "./actions";
import { POP_A } from "./bots";
import { computeStats, type HandLike, type PopStats } from "./stats";
import { PLAYER_TYPES, type PlayerType, type RealTypes } from "./realtypes";
import { boardFacts, card, holeFacts } from "./cardfacts";

const MODEL = "claude-haiku-5-5";
const PLAYERS = 6;
const HERO = 0;

function args(): Record<string, string> {
  const out: Record<string, string> = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) if (a[i].startsWith("--")) out[a[i].slice(2)] = a[i + 1]?.startsWith("--") ? "" : (a[i + 1] ?? "");
  return out;
}

// ---------- player types ----------

const TYPES: Record<PlayerType, string> = {
  nit: "a very tight, cautious player. You only play premium starting hands, you fold to big bets unless you are very strong, and you almost never bluff.",
  tag: "a solid tight-aggressive player. You play good hands, raise rather than just call, follow up with bets on the flop, and fold when you are clearly beaten.",
  lag: "a loose-aggressive player. You play more hands than most, raise and re-raise a lot, put pressure on opponents and bluff fairly often.",
  fish: "a recreational player out for fun. You play too many hands, often just call instead of raising, chase draws, and overvalue any ace or top pair.",
  station: "a loose, passive player who likes to see showdowns. You call more than you should with pairs and draws and rarely raise, but you still give up hands that missed.",
  maniac: "a very aggressive player. You raise and re-raise often with all kinds of hands, make big bets and bluff a lot.",
  nervous: "a cautious recreational player. You are scared of big pots, often fold to large bets, bet small when strong and check a lot.",
  reg: "an experienced regular. You play a sound, thoughtful strategy, raise your good hands and try to exploit weaker players.",
};

/** How much wider than its overall average a player plays from each 6-max seat (averages to 1). */
const SEAT_WIDTH: Record<string, number> = { Lojack: 0.7, Hijack: 0.85, Cutoff: 1.1, Button: 1.5, "Small blind": 0.9, "Big blind": 0.95 };

const pct = (x: number) => `${Math.round(x * 100)}%`;

function habits(t: PlayerType, real: PopStats): string {
  const [s, m, l, o] = real.foldToBet;
  return [
    `Real players of your type play about ${pct(real.vpip)} of their hands and raise before the flop with about ${pct(real.pfr)}.`,
    `After the flop, facing a bet, they fold about ${pct(s)} of the time to a small bet (under 40% of the pot), ${pct(m)} to a medium bet (40–80%), ${pct(l)} to a pot-sized bet and ${pct(o)} to an overbet.`,
    `They fold to a continuation bet on the flop about ${pct(real.foldToCbet)} of the time.`,
    "Play like them: these habits matter more than any single hand. You are only asked about hands a player of your type would still be playing.",
  ].join(" ");
}

// ---------- keeping each opponent's habits real ----------
//
// Told the real numbers in words, Haiku still played 67% of hands and folded to bets 14–22%
// of the time (first check, sim/out/fix2/rw2-check1). So the frequencies are kept real by rule
// and Haiku plays the rest: a hand a real player of its type would not play from that seat is
// folded without asking, and facing a bet after the flop the weakest holdings fold at the real
// rate for that bet size. Every other decision (call or raise, sizes, bluffs, checks) is
// Haiku's; when asked, it almost never folds on its own (about 1 in 100 answers), so the fold
// rates come from these rules. GATE holds the calibration knobs. Postflop cut-off multipliers
// tried on separate sessions (fold to small / medium / pot-sized bet, real ≈ 47 / 64 / 74%):
//   [1.45, 1.20, 1.25] → 29 / 48 / 78%   (check 2, sessions 0–9)
//   [1.80, 1.47, 1.25] → 67 / 78 / 80%   (check 3, sessions 10–19)
//   [1.62, 1.34, 1.25] → 67 / 65 / 90%   (check 4, sessions 20–29)
// Only 30–50 small bets are faced per 400 deals, so the small-bet numbers carry ±8–10 points;
// the values below interpolate the three. The money run (sessions 100+) grades the table again
// on its own hands, so the knobs are never judged on the hands they were tuned on.

export const GATE = {
  /** Range width multipliers when facing one raise and facing a re-raise or more. */
  facingRaise: 0.8,
  facingReraise: 0.3,
  /**
   * Multiplies the real fold rate to get the strength cut-off for folding to a bet, per bet
   * size (small, medium, pot-sized, overbet). Players who reach the flop hold better than
   * random hands, so the cut-off sits above the fold rate, most for small bets.
   */
  postflop: [1.55, 1.34, 1.15, 1.1],
  /** Cut-off share kept for hands with a draw (draws continue more). */
  drawShare: 0.5,
};

/** A forced fold (or free check) when a real player of this type would not continue, else null. */
export function gate(v: DecisionView, real: PopStats, seatLabel: string): Move | null {
  const hole = [v.hole[0], v.hole[1]] as [number, number];
  if (v.board.length === 0) {
    if (v.toCall <= 0) return null;
    const raises = v.history.filter((e) => e.street === "preflop" && e.type === "raise").length;
    let width = real.vpip * (SEAT_WIDTH[seatLabel] ?? 1);
    if (raises === 1) width *= GATE.facingRaise;
    else if (raises >= 2) width *= GATE.facingReraise;
    return handPercentileInts(hole[0], hole[1]) > Math.min(0.95, width) ? { type: "fold" } : null;
  }
  if (v.toCall <= 0) return null;
  const size = v.toCall / Math.max(1, v.pot - v.toCall);
  const bucket = size < 0.4 ? 0 : size < 0.8 ? 1 : size < 1.25 ? 2 : 3;
  const draw = v.board.length < 5 && drawType(hole[0], hole[1], v.board) > 0;
  const cut = Math.min(0.97, real.foldToBet[bucket] * GATE.postflop[bucket]) * (draw ? GATE.drawShare : 1);
  return heroBoardPct(hole[0], hole[1], v.board) < cut ? { type: "fold" } : null;
}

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
const FORMAT = "Each request shows one decision. Reply with your move; for a raise, give raise_to as your TOTAL bet this street in big blinds.";
const oppSystem = (t: PlayerType, real: PopStats) =>
  `You are playing no-limit Texas hold'em in a live $0.25/$0.50 cash game. Stay in character: you are ${TYPES[t]} ${habits(t, real)} ${FORMAT}`;
const BASELINE_SYSTEM = `You are a careful, thoughtful no-limit Texas hold'em player in a live cash game. Try to win as many chips as possible. ${FORMAT}`;

// ---------- describing the table ----------

function positionNames(seats: number[], button: number): Record<number, string> {
  const n = seats.length;
  const order = seats.map((_, k) => seats[(seats.indexOf(button) + k) % n]);
  const late = ["Cutoff", "Hijack", "Lojack", "Middle", "Early+1", "Under the gun"];
  const names: Record<number, string> = { [order[0]]: "Button", [order[1]]: "Small blind", [order[2]]: "Big blind" };
  for (let k = 3; k < n; k++) names[order[k]] = n - k <= late.length ? late[n - k - 1] : "Early";
  return names;
}

function describe(v: DecisionView, labels: Record<number, string>, real: PopStats | null): string {
  const bb = (x: number) => `${+(x / BB).toFixed(1)} bb`;
  const who = (s: number) => (s === v.seat ? "You" : `Player ${s} (${labels[s]})`);
  const hole = [v.hole[0], v.hole[1]] as [number, number];
  const lines: string[] = [];
  lines.push(`No-limit Texas hold'em, ${v.liveSeats.length} players, blinds ${SB}/${BB} chips (amounts below are in big blinds).`);
  lines.push(`You are Player ${v.seat}, position: ${labels[v.seat]}.`);
  lines.push(`Your cards: ${holeFacts(hole)}`);
  if (v.board.length === 0) {
    const better = 1 - handPercentileInts(hole[0], hole[1]);
    lines.push(`This starting hand is better than about ${pct(better)} of all starting hands.`);
    if (real) {
      const width = Math.min(0.95, real.vpip * (SEAT_WIDTH[labels[v.seat]] ?? 1));
      lines.push(`From your seat, players of your type usually play about the best ${pct(width)} of starting hands.`);
    }
    lines.push("Board: (none yet - preflop)");
  } else {
    lines.push(`Board: ${v.board.map(card).join(" ")}`);
    lines.push(...boardFacts(hole, v.board));
  }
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
  let price = "";
  if (v.toCall > 0 && v.board.length > 0) {
    const size = v.toCall / Math.max(1, v.pot - v.toCall);
    price = ` (a bet of about ${pct(size)} of the pot before it)`;
  }
  lines.push("", `Pot: ${bb(v.pot)}. To call: ${bb(v.toCall)}${price}. Your stack: ${bb(v.stack)}.`);
  const legal = [v.toCall > 0 ? "fold" : null, v.toCall > 0 ? `call ${bb(v.toCall)}` : "check"].filter(Boolean);
  if (v.maxTo > v.currentBet) legal.push(`raise to between ${bb(Math.min(v.minRaiseTo, v.maxTo))} and ${bb(v.maxTo)} (all-in) as your total bet this street`);
  lines.push(`Legal moves: ${legal.join("; ")}.`);
  return lines.join("\n");
}

// ---------- asking Haiku ----------

interface Reply { action: "fold" | "check" | "call" | "raise"; raise_to: number; reason: string }
let clientInstance: Anthropic | null = null;
const cost = { calls: 0, gated: 0, repaired: 0, oppIn: 0, oppOut: 0, baseIn: 0, baseOut: 0 };
const dollars = () => ((cost.oppIn + cost.baseIn) / 1e6) * 0.1 + ((cost.oppOut + cost.baseOut) / 1e6) * 0.5;
let mockRng: Rng | null = null;
let logFile: string | null = null;

let mockStyle = "random";
function mockReply(v: DecisionView): Reply {
  const r = mockRng!.next();
  if (mockStyle === "caller") {
    // Stand-in for how Haiku behaved without the gates: calls almost everything.
    if (r < 0.1 && v.maxTo > v.currentBet) return { action: "raise", raise_to: (v.minRaiseTo / BB) * 1.2, reason: "mock" };
    if (r < 0.15 && v.toCall > 0) return { action: "fold", raise_to: 0, reason: "mock" };
    return { action: v.toCall > 0 ? "call" : "check", raise_to: 0, reason: "mock" };
  }
  if (r < 0.15 && v.maxTo > v.currentBet) return { action: "raise", raise_to: (v.minRaiseTo / BB) * 1.5, reason: "mock" };
  if (r < 0.55 && v.toCall > 0) return { action: "fold", raise_to: 0, reason: "mock" };
  return { action: v.toCall > 0 ? "call" : "check", raise_to: 0, reason: "mock" };
}

async function ask(v: DecisionView, prompt: string, system: string, effort: "low" | "medium", role: "opp" | "base", tag: string): Promise<Move> {
  let reply: Reply | null = mockRng ? mockReply(v) : null;
  for (let attempt = 0; attempt < 6 && !reply; attempt++) {
    try {
      const r = await (clientInstance ??= new Anthropic()).messages.create({
        model: MODEL,
        max_tokens: 8000,
        system,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort, format: { type: "json_schema", schema: SCHEMA } },
      });
      cost.calls++;
      if (role === "opp") { cost.oppIn += r.usage.input_tokens; cost.oppOut += r.usage.output_tokens; }
      else { cost.baseIn += r.usage.input_tokens; cost.baseOut += r.usage.output_tokens; }
      if (r.stop_reason === "refusal") break;
      const text = r.content.find((b) => b.type === "text");
      if (text && text.type === "text") {
        try { reply = JSON.parse(text.text) as Reply; } catch { /* retry */ }
      }
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError || err instanceof Anthropic.APIConnectionError) {
        await new Promise((res) => setTimeout(res, 3000 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  const move = legalize(v, reply);
  if (logFile) appendFileSync(logFile, JSON.stringify({ tag, role, prompt, reply, move }) + "\n");
  return move;
}

function legalize(v: DecisionView, r: Reply | null): Move {
  if (!r) { cost.repaired++; return v.toCall > 0 ? { type: "fold" } : { type: "check" }; }
  if (r.action === "fold") return v.toCall > 0 ? { type: "fold" } : { type: "check" };
  if (r.action === "check") return v.toCall > 0 ? { type: "fold" } : { type: "check" };
  if (r.action === "call") return v.toCall > 0 ? { type: "call" } : { type: "check" };
  if (v.maxTo <= v.currentBet) return { type: "call" };
  const want = Math.round(r.raise_to * BB);
  return { type: "raise", to: Math.max(Math.min(v.minRaiseTo, v.maxTo), Math.min(v.maxTo, want)) };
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

class NeedDecision { constructor(public view: DecisionView) {} }

/** Play one deal; Haiku seats are handled by replaying the hand with every answer so far pinned. */
async function playDeal(seed: number, heroIsHelper: boolean, stats: Map<number, StyleStat>, types: Record<number, PlayerType>, real: RealTypes, tag: string): Promise<HandResult & { seats: number[] }> {
  const spec = makeTable(seed, { ...POP_A, sizes: [0, 0, 0, 0, 1, 0, 0, 0] });
  const labels = positionNames(spec.seats, spec.button);
  const pinned: Record<number, Move[]> = {};
  const helper = new Helper(stats);
  for (;;) {
    const used: Record<number, number> = {};
    const policies: Record<number, Policy> = {};
    for (const s of spec.seats) {
      policies[s] = {
        decide(v) {
          const k = (used[s] = (used[s] ?? 0) + 1) - 1;
          const list = (pinned[s] ??= []);
          if (k < list.length) return list[k];
          if (s === HERO && heroIsHelper) { const m = helper.decide(v); list.push(m); return m; }
          throw new NeedDecision(v);
        },
      };
    }
    try {
      return { ...playHand({ seats: spec.seats, button: spec.button, stacks: spec.stacks, policies, sb: SB, bb: BB, deckRng: streams(spec.seed).deck }), seats: spec.seats };
    } catch (e) {
      if (!(e instanceof NeedDecision)) throw e;
      const s = e.view.seat;
      let m: Move;
      if (s === HERO) m = await ask(e.view, describe(e.view, labels, null), BASELINE_SYSTEM, "medium", "base", tag);
      else {
        const t = types[s];
        const gated = gate(e.view, real.stats[t], labels[s]);
        if (gated) {
          m = gated;
          cost.gated++;
          if (logFile) appendFileSync(logFile, JSON.stringify({ tag, role: "opp", gated: true, seat: s, type: t, street: e.view.street, toCall: e.view.toCall, move: m }) + "\n");
        } else m = await ask(e.view, describe(e.view, labels, real.stats[t]), oppSystem(t, real.stats[t]), "low", "opp", tag);
      }
      (pinned[s] ??= []).push(m);
    }
  }
}

/** Hero's result in bb, before and after rake (5% of the pot, max 3 bb, no flop no fee). */
function heroResult(h: HandResult): { raw: number; raked: number } {
  const raw = h.net[HERO] / BB;
  if (h.board.length < 3 || raw <= 0) return { raw, raked: raw };
  const put: Record<number, number> = {};
  const streetMax: Record<string, number> = {};
  for (const e of h.history) {
    const key = `${e.seat}|${e.street}`;
    streetMax[key] = Math.max(streetMax[key] ?? 0, e.to);
  }
  for (const [key, to] of Object.entries(streetMax)) {
    const seat = Number(key.split("|")[0]);
    put[seat] = (put[seat] ?? 0) + to;
  }
  const pot = Object.values(put).reduce((a, b) => a + b, 0);
  const rake = Math.min(0.05 * pot, 3 * BB);
  const heroGross = h.net[HERO] + (put[HERO] ?? 0);
  return { raw, raked: raw - (rake * heroGross) / pot / BB };
}

// ---------- checking the opponents against real players ----------

interface Check { stat: string; table: number; real: number; tolerance: number; ok: boolean }

/** Grade the opponents' measured habits against the real players' (same code, same definitions). */
export function checkTable(table: PopStats, real: PopStats): Check[] {
  const rows: [string, number, number, number][] = [
    ["Hands played (VPIP)", table.vpip, real.vpip, 0.06],
    ["Raised before the flop (PFR)", table.pfr, real.pfr, 0.05],
    ["Fold to a flop continuation bet", table.foldToCbet, real.foldToCbet, 0.12],
    ["Fold to a small bet", table.foldToBet[0], real.foldToBet[0], 0.12],
    ["Fold to a medium bet", table.foldToBet[1], real.foldToBet[1], 0.12],
    ["Fold to a pot-sized bet", table.foldToBet[2], real.foldToBet[2], 0.15],
    ["Reached showdown (after the flop)", table.wentToShowdown, real.wentToShowdown, 0.12],
  ];
  return rows.map(([stat, t, r, tol]) => ({ stat, table: t, real: r, tolerance: tol, ok: Math.abs(t - r) <= tol }));
}

/** Real numbers for the same type mix as the table actually seated (weights by seat). */
function realForMix(real: RealTypes, seated: Record<PlayerType, number>): PopStats {
  const total = Object.values(seated).reduce((a, b) => a + b, 0) || 1;
  const w = (t: PlayerType) => seated[t] / total;
  const mix = (f: (s: PopStats) => number) => PLAYER_TYPES.reduce((s, t) => s + w(t) * f(real.stats[t]), 0);
  return {
    ...real.all,
    vpip: mix((s) => s.vpip),
    pfr: mix((s) => s.pfr),
    foldToCbet: mix((s) => s.foldToCbet),
    wentToShowdown: mix((s) => s.wentToShowdown),
    foldToBet: [0, 1, 2, 3].map((i) => mix((s) => s.foldToBet[i])),
  };
}

// ---------- main ----------

async function main() {
  const a = args();
  const sessions = Number(a.sessions ?? 20);
  const deals = Number(a.deals ?? 50);
  const budget = Number(a.budget ?? 5);
  const firstSession = Number(a.first ?? 0);
  const checkOnly = "check" in a;
  if ("mock" in a) {
    mockRng = new Rng(7);
    mockStyle = a.mock || "random";
  }
  const out = a.out ?? "sim/out/rw2.json";
  logFile = out.replace(/\.json$/, ".decisions.jsonl");
  writeFileSync(logFile, "");
  const real = JSON.parse(readFileSync(a.types ?? "sim/real-types.json", "utf8")) as RealTypes;
  if (a.gate) Object.assign(GATE, JSON.parse(a.gate));
  const typeWeights = PLAYER_TYPES.map((t) => real.weights[t]);

  type Row = { session: number; deal: number; types: string; helper: number; baseline: number | null; helperRaked: number; baselineRaked: number | null };
  const rows: Row[] = [];
  const oppHands: (HandLike & { types: Record<number, PlayerType> })[] = [];
  const seated = Object.fromEntries(PLAYER_TYPES.map((t) => [t, 0])) as Record<PlayerType, number>;
  const t0 = Date.now();
  let stopped = false;

  async function runSession(sIdx: number) {
    const rng = new Rng(78_000 + sIdx);
    const types: Record<number, PlayerType> = {};
    for (let s = 1; s < PLAYERS; s++) types[s] = rng.weighted([...PLAYER_TYPES], typeWeights);
    const typeList = [1, 2, 3, 4, 5].map((s) => types[s]).join(",");
    const statsHelper = new Map<number, StyleStat>();
    const statsBase = new Map<number, StyleStat>();
    for (let d = 0; d < deals; d++) {
      if (dollars() >= budget) { stopped = true; return; }
      const seed = 960_000_000 + sIdx * 1000 + d;
      const tag = `s${sIdx}d${d}`;
      const [hh, hb] = await Promise.all([
        playDeal(seed, true, statsHelper, types, real, tag + "H"),
        checkOnly ? Promise.resolve(null) : playDeal(seed, false, statsBase, types, real, tag + "B"),
      ]);
      updateStyle(statsHelper, hh.history, [0, 1, 2, 3, 4, 5]);
      if (hb) updateStyle(statsBase, hb.history, [0, 1, 2, 3, 4, 5]);
      oppHands.push({ seats: hh.seats, history: hh.history, types });
      for (let s = 1; s < PLAYERS; s++) seated[types[s]]++;
      const rh = heroResult(hh);
      const rb = hb ? heroResult(hb) : null;
      rows.push({ session: sIdx, deal: d, types: typeList, helper: rh.raw, baseline: rb?.raw ?? null, helperRaked: rh.raked, baselineRaked: rb?.raked ?? null });
      if (rows.length % 25 === 0) report(false);
    }
  }

  function stat(x: number[]) {
    const n = x.length, m = x.reduce((s, v) => s + v, 0) / Math.max(1, n);
    const sd = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, n - 1));
    return { per100: +(m * 100).toFixed(1), se: +((sd / Math.sqrt(Math.max(1, n))) * 100).toFixed(1) };
  }
  function tableCheck() {
    const opp = computeStats(oppHands, 50, (_h, s) => s !== HERO);
    const target = realForMix(real, seated);
    const byType = Object.fromEntries(
      PLAYER_TYPES.map((t) => [t, computeStats(oppHands, 50, (h, s) => s !== HERO && (h as (typeof oppHands)[number]).types[s] === t)]),
    );
    return { opp, target, checks: checkTable(opp, target), byType };
  }
  function report(final: boolean) {
    const paired = rows.filter((r) => r.baseline !== null);
    const summary = {
      deals: rows.length,
      helper: stat(rows.map((r) => r.helper)),
      baseline: paired.length ? stat(paired.map((r) => r.baseline!)) : null,
      difference: paired.length ? stat(paired.map((r) => r.helper - r.baseline!)) : null,
      helperAfterRake: stat(rows.map((r) => r.helperRaked)),
      differenceAfterRake: paired.length ? stat(paired.map((r) => r.helperRaked - r.baselineRaked!)) : null,
      haikuCalls: cost.calls,
      gatedDecisions: cost.gated,
      repaired: cost.repaired,
      tokens: { oppIn: cost.oppIn, oppOut: cost.oppOut, baseIn: cost.baseIn, baseOut: cost.baseOut },
      dollars: +dollars().toFixed(2),
      stoppedForBudget: stopped,
      minutes: +((Date.now() - t0) / 60000).toFixed(1),
    };
    const s = summary;
    const diff = s.difference ? ` · on its own ${s.baseline!.per100} · difference ${s.difference.per100} ± ${s.difference.se} bb/100 (after rake ${s.differenceAfterRake!.per100})` : "";
    console.log(`${final ? "FINAL " : ""}${s.deals} deals: helper ${s.helper.per100} ± ${s.helper.se}${diff} · ${s.haikuCalls} calls, ${s.gatedDecisions} folds by rule, ${s.repaired} repaired · $${s.dollars} · ${s.minutes} min`);
    if (!final) return;
    const check = tableCheck();
    console.log("\nOpponents vs real players of the same types (same definitions):");
    for (const c of check.checks)
      console.log(`  ${c.ok ? "ok  " : "OFF "} ${c.stat.padEnd(36)} table ${pct(c.table).padStart(4)}  real ${pct(c.real).padStart(4)}  (±${pct(c.tolerance)})`);
    const passed = check.checks.every((c) => c.ok);
    console.log(passed ? "Table passes: its money results can stand in for a real table of these player types." : "Table does NOT pass: treat money results with caution.");
    writeFileSync(out, JSON.stringify({ summary, realistic: passed, check, rows }, null, 1));
  }

  let nextSession = firstSession;
  const conc = Number(a.concurrency ?? 8);
  await Promise.all(Array.from({ length: conc }, async () => {
    while (nextSession < firstSession + sessions && !stopped) await runSession(nextSession++);
  }));
  report(true);
}

if (process.argv[1]?.includes("realworld")) void main().catch((e) => { console.error(e); process.exit(1); });
