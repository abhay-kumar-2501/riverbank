import { handPercentileInts, POST_CLASSES, postflopClass, scanHistory } from "../src/lib/poker/ranges";
import type { Population } from "./bots";
import { BotPolicy } from "./bots";
import { playHand, type Policy } from "./engine";
import { BB, makeTable, SB, streams } from "./table";

/** Raw counts gathered from all-bot hands, later turned into probability tables. */
export interface Counts {
  hands: number;
  bins: number;
  /** Preflop key → count of hands per percentile bin. */
  preflop: Record<string, number[]>;
  /** Context → outcome → count per hand group. */
  post: Record<string, Record<string, number[]>>;
}

export const BINS = 40;

export function emptyCounts(): Counts {
  return { hands: 0, bins: BINS, preflop: {}, post: {} };
}

export function mergeCounts(a: Counts, b: Counts): Counts {
  a.hands += b.hands;
  for (const [k, arr] of Object.entries(b.preflop)) {
    const t = (a.preflop[k] ??= new Array(BINS).fill(0));
    arr.forEach((v, i) => (t[i] += v));
  }
  for (const [ctx, outs] of Object.entries(b.post)) {
    const c = (a.post[ctx] ??= {});
    for (const [o, arr] of Object.entries(outs)) {
      const t = (c[o] ??= new Array(POST_CLASSES.length).fill(0));
      arr.forEach((v, i) => (t[i] += v));
    }
  }
  return a;
}

/** Play `count` all-bot hands starting at `seed` and count who did what with which hands. */
export function collect(seed: number, count: number, pop: Population): Counts {
  const counts = emptyCounts();
  for (let i = 0; i < count; i++) {
    const spec = makeTable(seed + i, pop);
    const rng = streams(spec.seed);
    const policies: Record<number, Policy> = {};
    for (const s of spec.seats) policies[s] = new BotPolicy(spec.personas[s], rng.bot(s));
    const result = playHand({
      seats: spec.seats,
      button: spec.button,
      stacks: spec.stacks,
      policies,
      sb: SB,
      bb: BB,
      deckRng: rng.deck,
    });
    counts.hands++;

    const scan = scanHistory(result.history, -1, { buttonSeat: spec.button, liveSeats: spec.seats });
    const boards = { flop: result.board.slice(0, 3), turn: result.board.slice(0, 4), river: result.board };
    for (const read of scan.all) {
      const [a, b] = result.holes[read.seat];
      const pct = handPercentileInts(a, b);
      const bin = Math.min(BINS - 1, Math.floor(pct * BINS));
      for (const key of read.preflopKeys ?? []) (counts.preflop[key] ??= new Array(BINS).fill(0))[bin]++;
      for (const d of read.decisions ?? []) {
        const ci = POST_CLASSES.indexOf(postflopClass(a, b, boards[d.street]));
        const ctx = (counts.post[d.context] ??= {});
        (ctx[d.outcome] ??= new Array(POST_CLASSES.length).fill(0))[ci]++;
      }
    }
  }
  return counts;
}
