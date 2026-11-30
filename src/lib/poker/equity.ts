/**
 * Chance to win ("equity"): the share of the pot the hero wins on average.
 * Monte Carlo sampling against random or range-weighted opponent hands, with
 * a 95% margin of 1.96 × the standard error, and an exact count heads-up once
 * the turn is out. See docs/strategy-model.md §1.
 */
import { type Card, cardToInt } from "./cards";
import { categoryOf, evaluateInts } from "./evaluator";
import { sampleCombo, type WeightedRange } from "./ranges";

export interface EquityResult {
  /** Share of the pot you win on average, 0..1 (ties counted fractionally). */
  equity: number;
  win: number;
  tie: number;
  iterations: number;
  /** Probability of finishing with each hand category (index = category). */
  finalHandOdds: number[];
  /** 95% margin of error on `equity` (0 when every possibility was counted). */
  margin: number;
  /** True when every possibility was counted instead of sampled. */
  exact: boolean;
}

/**
 * Monte Carlo equity of `hero` against `opponents` hands, completing the
 * board randomly. Opponents with an entry in `ranges` are dealt hands from
 * that weighted range; the rest get random hands. Stops at `iterations` or
 * after `timeBudgetMs`.
 */
export function calculateEquity(
  hero: Card[],
  board: Card[],
  opponents: number,
  opts: { iterations?: number; timeBudgetMs?: number; ranges?: (WeightedRange | null)[] } = {},
): EquityResult {
  if (hero.length !== 2) throw new Error("Hero needs exactly 2 cards");
  if (board.length > 5) throw new Error("Board has at most 5 cards");

  const heroI = hero.map(cardToInt);
  const boardI = board.map(cardToInt);
  const known = new Set([...heroI, ...boardI]);
  if (known.size !== heroI.length + boardI.length) throw new Error("Duplicate cards");

  const deck: number[] = [];
  for (let i = 0; i < 52; i++) if (!known.has(i)) deck.push(i);

  // Ranged opponents are dealt first, tightest range first (fewest retries).
  const ranged = (opts.ranges ?? [])
    .slice(0, opponents)
    .filter((r): r is WeightedRange => r !== null && r !== undefined)
    .sort((a, b) => a.share - b.share);
  const numRandom = opponents - ranged.length;

  const boardNeeded = 5 - boardI.length;
  const need = boardNeeded + numRandom * 2;
  if (need + ranged.length * 2 > deck.length) throw new Error("Not enough cards left");
  // Shuffle a few extra cards so we can skip any the ranged hands already took.
  const shuffleCount = Math.min(deck.length, need + ranged.length * 2);

  const maxIterations =
    opts.iterations ?? Math.min(40000, Math.max(6000, Math.round(240000 / (opponents + 1))));
  const deadline = Date.now() + (opts.timeBudgetMs ?? 400);

  const heroHand = new Int32Array(7); // [h1, h2, b1..b5]
  heroHand[0] = heroI[0];
  heroHand[1] = heroI[1];
  for (let i = 0; i < boardI.length; i++) heroHand[2 + i] = boardI[i];
  const oppHole = new Int32Array(opponents * 2);
  const oppHand = new Int32Array(7);
  const takenAt = new Int32Array(52); // card → iteration stamp that dealt it
  const finalHandOdds = new Array(9).fill(0);

  let wins = 0;
  let ties = 0;
  let equitySum = 0;
  let equitySq = 0;
  let valid = 0;

  for (let it = 0; it < maxIterations; it++) {
    if ((it & 1023) === 0 && it > 0 && Date.now() > deadline) break;
    const stamp = it + 1;

    // 1. Deal ranged opponents from their weighted ranges, avoiding collisions.
    let dealt = true;
    for (let o = 0; o < ranged.length && dealt; o++) {
      dealt = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        const idx = sampleCombo(ranged[o]);
        const a = ranged[o].c1[idx];
        const b = ranged[o].c2[idx];
        if (takenAt[a] === stamp || takenAt[b] === stamp) continue;
        takenAt[a] = stamp;
        takenAt[b] = stamp;
        oppHole[o * 2] = a;
        oppHole[o * 2 + 1] = b;
        dealt = true;
        break;
      }
    }
    if (!dealt) continue; // ranges too tight to fit together this time

    // 2. Partial Fisher–Yates, then take the first cards nobody holds.
    for (let i = 0; i < shuffleCount; i++) {
      const j = i + Math.floor(Math.random() * (deck.length - i));
      const t = deck[i];
      deck[i] = deck[j];
      deck[j] = t;
    }
    let k = 0;
    const draw = () => {
      while (takenAt[deck[k]] === stamp) k++;
      return deck[k++];
    };
    for (let b = 0; b < boardNeeded; b++) heroHand[2 + boardI.length + b] = draw();
    for (let o = ranged.length; o < opponents; o++) {
      oppHole[o * 2] = draw();
      oppHole[o * 2 + 1] = draw();
    }

    valid++;
    const heroScore = evaluateInts(heroHand, 7);
    finalHandOdds[categoryOf(heroScore)]++;

    let beaten = false;
    let tiedWith = 0;
    for (let o = 0; o < opponents; o++) {
      oppHand[0] = oppHole[o * 2];
      oppHand[1] = oppHole[o * 2 + 1];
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
        equitySq += 1;
      } else {
        ties++;
        const share = 1 / (tiedWith + 1);
        equitySum += share;
        equitySq += share * share;
      }
    }
  }

  if (valid === 0) throw new Error("Opponent ranges could not be dealt together");
  const mean = equitySum / valid;
  const variance = Math.max(0, equitySq / valid - mean * mean);
  return {
    equity: mean,
    win: wins / valid,
    tie: ties / valid,
    iterations: valid,
    finalHandOdds: finalHandOdds.map((n) => n / valid),
    margin: 1.96 * Math.sqrt(variance / valid),
    exact: false,
  };
}

/**
 * Exact equity against one opponent once the turn or river is out: every
 * opponent hand (weighted by `range`, or all hands equally when null) and
 * every river card is checked, so there is no sampling error.
 */
export function exactEquityHeadsUp(hero: Card[], board: Card[], range: WeightedRange | null): EquityResult {
  if (hero.length !== 2 || board.length < 4) throw new Error("Exact equity needs 2 hole cards and 4-5 board cards");
  const heroI = hero.map(cardToInt);
  const boardI = board.map(cardToInt);
  const known = new Set([...heroI, ...boardI]);

  const opp: [number, number, number][] = [];
  if (range) {
    for (let i = 0; i < range.cum.length; i++) {
      const a = range.c1[i];
      const b = range.c2[i];
      if (known.has(a) || known.has(b)) continue;
      opp.push([a, b, i === 0 ? range.cum[0] : range.cum[i] - range.cum[i - 1]]);
    }
  } else {
    for (let a = 0; a < 52; a++)
      for (let b = a + 1; b < 52; b++) if (!known.has(a) && !known.has(b)) opp.push([a, b, 1]);
  }

  const heroHand = new Int32Array(7);
  const oppHand = new Int32Array(7);
  heroHand[0] = heroI[0];
  heroHand[1] = heroI[1];
  for (let i = 0; i < boardI.length; i++) {
    heroHand[2 + i] = boardI[i];
    oppHand[2 + i] = boardI[i];
  }
  const rivers = board.length === 4 ? [...Array(52).keys()].filter((c) => !known.has(c)) : [-1];
  const finalHandOdds = new Array(9).fill(0);

  let total = 0;
  let wins = 0;
  let ties = 0;
  let count = 0;
  for (const [a, b, w] of opp) {
    oppHand[0] = a;
    oppHand[1] = b;
    for (const r of rivers) {
      if (r === a || r === b) continue;
      if (r >= 0) {
        heroHand[6] = r;
        oppHand[6] = r;
      }
      const hs = evaluateInts(heroHand, 7);
      const os = evaluateInts(oppHand, 7);
      total += w;
      finalHandOdds[categoryOf(hs)] += w;
      if (hs > os) wins += w;
      else if (hs === os) ties += w;
      count++;
    }
  }
  if (total === 0) throw new Error("No opponent hands left to compare against");
  return {
    equity: (wins + ties / 2) / total,
    win: wins / total,
    tie: ties / total,
    iterations: count,
    finalHandOdds: finalHandOdds.map((n) => n / total),
    margin: 0,
    exact: true,
  };
}
