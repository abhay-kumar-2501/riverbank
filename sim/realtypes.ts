/**
 * Real player types, measured from real hands.
 *
 * Every player with enough hands is sorted into one of the eight types the Haiku test
 * table uses, by how many hands they play (VPIP) and how often those are raises
 * (PFR / VPIP). Each type's statistics are then measured on the same real hands,
 * with the same code as the simulated and Haiku tables (stats.ts). The result gives
 * the realistic test table two things: how common each type is at a real table, and
 * how each type actually plays, so the Haiku opponents can be told real numbers and
 * checked against them.
 *
 *   node sim/dist/realtypes.mjs --dir sim/data/phh-dataset/data/handhq/ABS-2009-07-01_2009-07-23_50NLH_OBFU --out sim/real-types.json
 */
import { writeFileSync } from "node:fs";
import { loadFolder } from "./realstats";
import { computeStats, type PopStats } from "./stats";

export const PLAYER_TYPES = ["nit", "tag", "lag", "fish", "station", "maniac", "nervous", "reg"] as const;
export type PlayerType = (typeof PLAYER_TYPES)[number];

/** Type from a player's VPIP and PFR (shares of hands, 0–1). */
export function classify(vpip: number, pfr: number): PlayerType {
  const ratio = vpip > 0 ? pfr / vpip : 0;
  if (vpip < 0.13) return "nit";
  if (vpip < 0.27 && ratio >= 0.7) return "reg";
  if (vpip < 0.25) return ratio >= 0.45 ? "tag" : "nervous";
  if (vpip < 0.4) return ratio >= 0.5 ? "lag" : "fish";
  return ratio >= 0.45 ? "maniac" : "station";
}

export interface RealTypes {
  source: string;
  hands: number;
  minHands: number;
  players: number;
  /** Share of seats taken by each type, among players with at least minHands hands. */
  weights: Record<PlayerType, number>;
  stats: Record<PlayerType, PopStats>;
  /** Every classified player together. */
  all: PopStats;
}

function main() {
  const a: Record<string, string> = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[i + 1] ?? "";
  const minHands = Number(a.min ?? 200);
  const hands = loadFolder(a.dir, a.limit ? Number(a.limit) : undefined);

  // Each player's VPIP and PFR, counted the way stats.ts counts them.
  const per = new Map<string, { hands: number; vpip: number; pfr: number }>();
  for (const h of hands) {
    const vol = new Set<number>();
    const raised = new Set<number>();
    for (const e of h.history) {
      if (e.street !== "preflop") break;
      if (e.type === "call" || e.type === "raise") vol.add(e.seat);
      if (e.type === "raise") raised.add(e.seat);
    }
    for (const s of h.seats) {
      const id = h.players[s];
      if (!id) continue;
      const p = per.get(id) ?? { hands: 0, vpip: 0, pfr: 0 };
      p.hands++;
      if (vol.has(s)) p.vpip++;
      if (raised.has(s)) p.pfr++;
      per.set(id, p);
    }
  }
  const typeOf = new Map<string, PlayerType>();
  for (const [id, p] of per) if (p.hands >= minHands) typeOf.set(id, classify(p.vpip / p.hands, p.pfr / p.hands));

  const seatsOf = Object.fromEntries(PLAYER_TYPES.map((t) => [t, 0])) as Record<PlayerType, number>;
  let classifiedSeats = 0;
  for (const h of hands)
    for (const s of h.seats) {
      const t = typeOf.get(h.players[s]);
      if (!t) continue;
      seatsOf[t]++;
      classifiedSeats++;
    }
  const weights = Object.fromEntries(PLAYER_TYPES.map((t) => [t, seatsOf[t] / Math.max(1, classifiedSeats)])) as Record<PlayerType, number>;
  const stats = Object.fromEntries(
    PLAYER_TYPES.map((t) => [t, computeStats(hands, 50, (h, s) => typeOf.get(h.players![s]) === t)]),
  ) as Record<PlayerType, PopStats>;
  const all = computeStats(hands, 50, (h, s) => typeOf.has(h.players![s]));

  const out: RealTypes = { source: a.dir, hands: hands.length, minHands, players: typeOf.size, weights, stats, all };
  if (a.out) writeFileSync(a.out, JSON.stringify(out, null, 1));
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`.padStart(5);
  console.log(`${hands.length.toLocaleString()} hands, ${typeOf.size} players with ${minHands}+ hands`);
  console.log("type      share  VPIP  PFR   fold to cbet  fold to bet (small/med/large/over)  showdown");
  for (const t of [...PLAYER_TYPES, "all"] as const) {
    const st = t === "all" ? all : stats[t];
    const w = t === "all" ? 1 : weights[t];
    console.log(`${t.padEnd(9)}${pct(w)} ${pct(st.vpip)} ${pct(st.pfr)}  ${pct(st.foldToCbet)}         ${st.foldToBet.map(pct).join(" ")}        ${pct(st.wentToShowdown)}`);
  }
}

if (process.argv[1]?.includes("realtypes")) main();
