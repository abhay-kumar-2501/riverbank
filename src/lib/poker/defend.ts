import type { Card } from "./cards";
import { cardToInt } from "./cards";

/**
 * Facing one raise before the flop: does a strong player keep this hand?
 *
 * A logistic model fitted to what Pluribus and the professionals it played actually did
 * (hands 0–4,999 of the Pluribus set; 12,094 decisions; 6 players, about 100 big blinds
 * deep). On the held-out hands 5,000–9,999 (11,990 decisions) it matches their fold or
 * play choice 93.5% of the time; the older position rule matched 85.9%, and only 74% in
 * the big blind. The rule it replaces ranked hands by raw strength alone, so it folded
 * suited connectors that strong players always defend (65s: 30 of 30 from the big blind)
 * and played weak offsuit hands they fold (K4o: 14 of 73). Fitting script and data:
 * sim/preflopcheck.ts, sim/fit_defend.py.
 *
 * What it uses: the hand (rank, pair, suited, connected, ace, both broadway), the seat
 * (big blind, small blind, or acting after the raiser), the price of the call, how wide
 * the raiser's range is (their seat, and their raising record this session), and how
 * many other players are still in. A raiser who has been raising a lot widens their
 * range and so widens the hands worth playing back.
 */

const COEF = {
  logPct: -1.9286,
  pct: -3.54,
  pair: 6.4134,
  pairRank: -2.4344,
  high: -1.555,
  low: 1.6138,
  suited: 4.2185,
  connected: 3.5499,
  suitedConnected: 0.7587,
  ace: 1.7924,
  bothBroadway: 0.532,
  bb: 3.1022,
  sb: -1.7853,
  bbLogPct: 0.0269,
  sbLogPct: 0.0213,
  logPrice: -2.6835,
  bbLogPrice: 0.4267,
  logRaiserTop: 2.238,
  extraPlayers: -0.9354,
  extraLogPct: 0.068,
};
const INTERCEPT = -4.0231;

/** The data were about 100 big blinds deep; below this, playable hands lose the chips they win later. */
export const DEFEND_MIN_STACK_BB = 50;

export interface DefendInput {
  hero: Card[];
  /** handPercentile of the hero's hand. */
  pct: number;
  seat: "bb" | "sb" | "after";
  /** call / (pot + call). */
  price: number;
  /** Share of hands the raiser is estimated to raise with. */
  raiserTop: number;
  /** Opponents still in the hand (folded players excluded, players yet to act included). */
  opponents: number;
}

/** Chance a strong player keeps the hand (calls or re-raises) rather than folding. */
export function defendChance(d: DefendInput): number {
  const a = cardToInt(d.hero[0]);
  const b = cardToInt(d.hero[1]);
  const ra = a >> 2;
  const rb = b >> 2;
  const hi = Math.max(ra, rb);
  const lo = Math.min(ra, rb);
  const pair = ra === rb ? 1 : 0;
  const suited = (a & 3) === (b & 3) ? 1 : 0;
  const connected = pair ? 0 : Math.max(0, 4 - (hi - lo)) / 3;
  const bb = d.seat === "bb" ? 1 : 0;
  const sb = d.seat === "sb" ? 1 : 0;
  const lp = Math.log(Math.max(d.pct, 0.005));
  const lprice = Math.log(Math.max(0.01, d.price));
  const extra = Math.max(0, d.opponents - 1);
  const z =
    INTERCEPT +
    COEF.logPct * lp +
    COEF.pct * d.pct +
    COEF.pair * pair +
    COEF.pairRank * ((pair * lo) / 12) +
    COEF.high * (hi / 12) +
    COEF.low * (lo / 12) +
    COEF.suited * suited +
    COEF.connected * connected +
    COEF.suitedConnected * suited * connected +
    COEF.ace * (hi === 12 ? 1 : 0) +
    COEF.bothBroadway * (lo >= 8 ? 1 : 0) +
    COEF.bb * bb +
    COEF.sb * sb +
    COEF.bbLogPct * bb * lp +
    COEF.sbLogPct * sb * lp +
    COEF.logPrice * lprice +
    COEF.bbLogPrice * bb * lprice +
    COEF.logRaiserTop * Math.log(Math.max(0.02, d.raiserTop)) +
    COEF.extraPlayers * extra +
    COEF.extraLogPct * extra * lp;
  return 1 / (1 + Math.exp(-z));
}
