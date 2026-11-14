import { type Card, cardToInt } from "./cards";
import { categoryOf, evaluateInts } from "./evaluator";

export interface EquityResult {
  /** Share of the pot you win on average, 0..1 (ties counted fractionally). */
  equity: number;
  win: number;
  tie: number;
  iterations: number;
  /** Probability of finishing with each hand category (index = category). */
  finalHandOdds: number[];
}

/**
 * Monte Carlo equity of `hero` against `opponents` random hands, completing
 * the board randomly. Stops at `iterations` or after `timeBudgetMs`.
 */
export function calculateEquity(
  hero: Card[],
  board: Card[],
  opponents: number,
  opts: { iterations?: number; timeBudgetMs?: number } = {},
): EquityResult {
  if (hero.length !== 2) throw new Error("Hero needs exactly 2 cards");
  if (board.length > 5) throw new Error("Board has at most 5 cards");

  const heroI = hero.map(cardToInt);
  const boardI = board.map(cardToInt);
  const known = new Set([...heroI, ...boardI]);
  if (known.size !== heroI.length + boardI.length) throw new Error("Duplicate cards");

  const deck: number[] = [];
  for (let i = 0; i < 52; i++) if (!known.has(i)) deck.push(i);

  const boardNeeded = 5 - boardI.length;
  const need = boardNeeded + opponents * 2;
  if (need > deck.length) throw new Error("Not enough cards left");

  const maxIterations =
    opts.iterations ?? Math.min(40000, Math.max(6000, Math.round(240000 / (opponents + 1))));
  const deadline = Date.now() + (opts.timeBudgetMs ?? 400);

  const heroHand = new Int32Array(7); // [h1, h2, b1..b5]
  heroHand[0] = heroI[0];
  heroHand[1] = heroI[1];
  for (let i = 0; i < boardI.length; i++) heroHand[2 + i] = boardI[i];
  const oppHand = new Int32Array(7);
  const finalHandOdds = new Array(9).fill(0);

  let wins = 0;
  let ties = 0;
  let equitySum = 0;
  let it = 0;

  for (; it < maxIterations; it++) {
    if ((it & 1023) === 0 && it > 0 && Date.now() > deadline) break;

    // Partial Fisher–Yates: the first `need` cards become a uniform random draw.
    for (let i = 0; i < need; i++) {
      const j = i + Math.floor(Math.random() * (deck.length - i));
      const t = deck[i];
      deck[i] = deck[j];
      deck[j] = t;
    }

    let k = 0;
    for (let b = 0; b < boardNeeded; b++) heroHand[2 + boardI.length + b] = deck[k++];
    const heroScore = evaluateInts(heroHand, 7);
    finalHandOdds[categoryOf(heroScore)]++;

    let beaten = false;
    let tiedWith = 0;
    for (let o = 0; o < opponents; o++) {
      oppHand[0] = deck[k++];
      oppHand[1] = deck[k++];
      for (let b = 2; b < 7; b++) oppHand[b] = heroHand[b];
      const s = evaluateInts(oppHand, 7);
      if (s > heroScore) {
        beaten = true;
        break;
      }
      if (s === heroScore) tiedWith++;
    }

    if (!beaten) {
      if (tiedWith === 0) {
        wins++;
        equitySum += 1;
      } else {
        ties++;
        equitySum += 1 / (tiedWith + 1);
      }
    }
  }

  return {
    equity: equitySum / it,
    win: wins / it,
    tie: ties / it,
    iterations: it,
    finalHandOdds: finalHandOdds.map((n) => n / it),
  };
}
