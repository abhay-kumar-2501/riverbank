import { adviseAction, analyze, buildOpponentModel, type AnalyzeRequest } from "../src/lib/poker/analyze";
import { intToCard } from "../src/lib/poker/cards";
import { calculateEquity } from "../src/lib/poker/equity";
import { comboWeight, type HistoryEntry } from "../src/lib/poker/ranges";
import { trueEquity } from "./evaluate";
import type { RealHand } from "./phh";
import { Rng } from "./rng";

/**
 * Accuracy on real hands with every card known (Pluribus vs professionals).
 * Replays each hand's log and, at sampled decisions, asks the app what it
 * thinks: how much its reads know about the real hands, how close its win
 * chance is to the truth, and whether its advice matches what was played.
 */

export interface RealEval {
  decisions: number;
  absErr: number;
  absErrRandom: number;
  bits: number;
  bitsCount: number;
  misses: number;
  /** Agreement with the player's actual action category (fold / check-call / bet-raise). */
  agreeApp: number;
  agreeSimple: number;
  /** Same, only for Pluribus's own decisions. */
  pluribusDecisions: number;
  pluribusAgreeApp: number;
  pluribusAgreeSimple: number;
  /** Confusion counts app→actual, 3×3, for Pluribus decisions. */
  confusion: number[];
}

export function emptyRealEval(): RealEval {
  return {
    decisions: 0,
    absErr: 0,
    absErrRandom: 0,
    bits: 0,
    bitsCount: 0,
    misses: 0,
    agreeApp: 0,
    agreeSimple: 0,
    pluribusDecisions: 0,
    pluribusAgreeApp: 0,
    pluribusAgreeSimple: 0,
    confusion: new Array(9).fill(0),
  };
}

const category = (type: string) => (type === "fold" ? 0 : type === "check" || type === "call" ? 1 : 2);

export function evaluateReal(hands: RealHand[], seed: number, perHand = 2): RealEval {
  const res = emptyRealEval();
  const rng = new Rng(seed);
  const FAST = { iterations: 3000, evIterations: 1500 };
  for (const hand of hands) {
    const decisions = hand.history.map((e, i) => ({ e, i })).filter(({ e }) => e.type !== "post" && hand.holes[e.seat]);
    if (decisions.length === 0) continue;
    const picks = new Set<number>();
    while (picks.size < Math.min(perHand, decisions.length)) picks.add(rng.int(decisions.length));
    for (const k of picks) {
      const { e, i } = decisions[k];
      const before: HistoryEntry[] = hand.history.slice(0, i);
      const seat = e.seat;
      const boardCount = e.street === "preflop" ? 0 : e.street === "flop" ? 3 : e.street === "turn" ? 4 : 5;
      const board = hand.board.slice(0, boardCount);
      // Chips each seat has put in, and what the decider owes.
      const put = new Map<number, number>();
      const streetTo = new Map<string, number>();
      let currentBet = 0;
      for (const x of before) {
        if (x.type === "post" || x.type === "call" || x.type === "bet" || x.type === "raise") {
          const key = `${x.street}:${x.seat}`;
          put.set(x.seat, (put.get(x.seat) ?? 0) + Math.max(0, x.to - (streetTo.get(key) ?? 0)));
          streetTo.set(key, x.to);
        }
        if (x.street === e.street) currentBet = Math.max(currentBet, x.to);
      }
      const folded = new Set(before.filter((x) => x.type === "fold").map((x) => x.seat));
      const live = hand.seats.filter((s) => s !== seat && !folded.has(s));
      if (live.length === 0) continue;
      const myTo = streetTo.get(`${e.street}:${seat}`) ?? 0;
      const pot = [...put.values()].reduce((a, b) => a + b, 0);
      const stacks: Record<string, number> = {};
      for (const s of hand.seats) stacks[s] = hand.stacks[s] - (put.get(s) ?? 0);
      const heroStack = stacks[seat];
      if (heroStack <= 0) continue;
      const req: AnalyzeRequest = {
        hero: hand.holes[seat].map(intToCard),
        board: board.map(intToCard),
        opponents: live.length,
        pot,
        toCall: Math.max(0, currentBet - myTo),
        heroStack,
        history: before,
        heroSeat: seat,
        buttonSeat: hand.button,
        liveSeats: hand.seats,
        stacks,
      };
      let r;
      try {
        r = analyze(req, FAST);
      } catch {
        continue;
      }
      res.decisions++;
      const opps = live.filter((s) => hand.holes[s]).map((s) => hand.holes[s]);
      if (opps.length === live.length) {
        const truth = trueEquity(hand.holes[seat], opps, board, rng);
        res.absErr += Math.abs(r.equity - truth);
        res.absErrRandom += Math.abs((r.equityVsRandom ?? r.equity) - truth);
      }
      // Reads: probability given to each opponent's real hand vs any two cards.
      const model = buildOpponentModel(req);
      (model.reading?.reads ?? []).slice(0, model.ranges.length).forEach((read, j) => {
        const real = hand.holes[read.seat];
        if (!real) return;
        const range = model.ranges[j];
        let w = 0;
        for (let t = 0; t < range.cum.length; t++) {
          const a = range.c1[t];
          const b = range.c2[t];
          if ((a === real[0] && b === real[1]) || (a === real[1] && b === real[0])) {
            w = comboWeight(range, t);
            break;
          }
        }
        const p = w / range.total;
        const uniform = 1 / range.cum.length;
        if (p < uniform * 0.01) res.misses++;
        res.bits += Math.log2(Math.max(p, uniform * 0.001) / uniform);
        res.bitsCount++;
      });
      // Advice vs what was actually played.
      const actual = category(e.type);
      const app = category(r.advice.action === "bet" ? "raise" : r.advice.action);
      const eqSimple = calculateEquity(req.hero, req.board, req.opponents, { iterations: 2000 }).equity;
      const street = boardCount === 0 ? "preflop" : boardCount === 3 ? "flop" : boardCount === 4 ? "turn" : "river";
      const simple = category(adviseAction(eqSimple, { ...req, history: undefined }, street).action.replace("bet", "raise"));
      res.agreeApp += Number(app === actual);
      res.agreeSimple += Number(simple === actual);
      if (hand.players[seat] === "Pluribus") {
        res.pluribusDecisions++;
        res.pluribusAgreeApp += Number(app === actual);
        res.pluribusAgreeSimple += Number(simple === actual);
        res.confusion[app * 3 + actual]++;
      }
    }
  }
  return res;
}

export function mergeRealEval(a: RealEval, b: RealEval): RealEval {
  for (const k of Object.keys(a) as (keyof RealEval)[]) {
    if (k === "confusion") a.confusion = a.confusion.map((v, i) => v + b.confusion[i]);
    else (a[k] as number) += b[k] as number;
  }
  return a;
}
