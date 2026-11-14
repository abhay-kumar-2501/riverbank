import { BotPolicy, type Population } from "./bots";
import { playHand, type Policy } from "./engine";
import { Rng } from "./rng";
import { computeStats, type HandLike, type PopStats } from "./stats";
import { BB, makeTable, SB, streams } from "./table";

/** Statistics of a simulated population, measured exactly like the real data (sessions of 150 hands). */
export function simStats(seed: number, sessions: number, pop: Population): PopStats {
  const hands: HandLike[] = [];
  for (let j = 0; j < sessions; j++) {
    const base = makeTable(seed + j, pop);
    const n = base.seats.length;
    const sRng = new Rng(seed * 13 + j);
    for (let h = 0; h < 150; h++) {
      const stacks: Record<number, number> = {};
      for (const s of base.seats) stacks[s] = Math.round(sRng.chance(0.1) ? sRng.range(15, 40) : sRng.range(40, 200)) * BB;
      const rng = streams((seed + j) * 1000 + h);
      const policies: Record<number, Policy> = {};
      for (const s of base.seats) policies[s] = new BotPolicy(base.personas[s], rng.bot(s));
      const r = playHand({ seats: base.seats, button: (base.button + h) % n, stacks, policies, sb: SB, bb: BB, deckRng: rng.deck });
      hands.push({ seats: base.seats, history: r.history, players: base.seats.map((s) => `${j}:${s}`) });
    }
  }
  return computeStats(hands);
}
