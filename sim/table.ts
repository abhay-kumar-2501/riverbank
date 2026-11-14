import { makePersona, type Persona, type Population } from "./bots";
import { Rng } from "./rng";

/** One simulated deal: table size, seats, stacks and every player's personality. */
export interface TableSpec {
  seed: number;
  seats: number[];
  button: number;
  heroSeat: number;
  stacks: Record<number, number>;
  personas: Record<number, Persona>;
}

export const SB = 1;
export const BB = 2;

const SIZES = [2, 3, 4, 5, 6, 7, 8, 9];
const SIZE_WEIGHTS = [0.1, 0.05, 0.05, 0.1, 0.4, 0.05, 0.05, 0.2];

export function makeTable(seed: number, pop: Population): TableSpec {
  const rng = new Rng(seed * 2654435761 + 17);
  const n = rng.weighted(SIZES, pop.sizes ?? SIZE_WEIGHTS);
  const seats = Array.from({ length: n }, (_, i) => i);
  const stacks: Record<number, number> = {};
  const personas: Record<number, Persona> = {};
  for (const s of seats) {
    const bbs = rng.chance(0.1) ? rng.range(15, 40) : rng.range(40, 200);
    stacks[s] = Math.round(bbs) * BB;
    personas[s] = makePersona(rng, pop);
  }
  return { seed, seats, button: rng.int(n), heroSeat: rng.int(n), stacks, personas };
}

/**
 * Independent random streams for the deck and for each seat's choices.
 * A stream per seat keeps every opponent's random choices aligned when the
 * hero's moves differ between replays (common random numbers).
 */
export function streams(seed: number) {
  return {
    deck: new Rng(seed * 40503 + 7),
    bot: (seat: number) => new Rng(seed * 69069 + seat * 7919 + 3),
  };
}
