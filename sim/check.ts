import { BotPolicy, POP_A, POP_B, POP_C } from "./bots";
import { playHand, type Policy } from "./engine";
import { BB, makeTable, SB, streams } from "./table";

/** Engine sanity check: chip conservation and realistic-looking player stats. */
export function check(hands: number, popName: "A" | "B" | "C") {
  const pop = { A: POP_A, B: POP_B, C: POP_C }[popName];
  let leaks = 0, showdowns = 0, actions = 0, flops = 0;
  const byType: Record<string, { hands: number; vpip: number; pfr: number; won: number }> = {};
  const t0 = Date.now();
  for (let i = 0; i < hands; i++) {
    const spec = makeTable(1_000_000 + i, pop);
    const rng = streams(spec.seed);
    const policies: Record<number, Policy> = {};
    for (const s of spec.seats) policies[s] = new BotPolicy(spec.personas[s], rng.bot(s));
    const r = playHand({ seats: spec.seats, button: spec.button, stacks: spec.stacks, policies, sb: SB, bb: BB, deckRng: rng.deck });
    const sum = Object.values(r.net).reduce((a, b) => a + b, 0);
    if (sum !== 0) leaks++;
    if (r.showdown) showdowns++;
    if (r.history.some((e) => e.street === "flop")) flops++;
    actions += r.history.length;
    for (const s of spec.seats) {
      const t = (byType[spec.personas[s].type] ??= { hands: 0, vpip: 0, pfr: 0, won: 0 });
      t.hands++;
      const pre = r.history.filter((e) => e.street === "preflop" && e.seat === s);
      if (pre.some((e) => e.type === "call" || e.type === "raise")) t.vpip++;
      if (pre.some((e) => e.type === "raise")) t.pfr++;
      t.won += r.net[s] / BB;
    }
  }
  const ms = Date.now() - t0;
  const lines = [
    `${hands} hands in ${ms} ms (${Math.round((hands / ms) * 1000)} hands/s on one core)`,
    `chip leaks: ${leaks} · showdown ${((showdowns / hands) * 100).toFixed(1)}% · saw flop ${((flops / hands) * 100).toFixed(1)}% · ${(actions / hands).toFixed(1)} log entries/hand`,
    ...Object.entries(byType).map(
      ([k, t]) => `${k.padEnd(8)} VPIP ${((t.vpip / t.hands) * 100).toFixed(0).padStart(3)}%  PFR ${((t.pfr / t.hands) * 100).toFixed(0).padStart(3)}%  ${((t.won / t.hands) * 100).toFixed(1).padStart(7)} bb/100`,
    ),
  ];
  return lines.join("\n");
}
