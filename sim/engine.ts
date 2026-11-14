import { evaluateInts } from "../src/lib/poker/evaluator";
import type { HistoryEntry, Street } from "../src/lib/poker/ranges";
import type { Rng } from "./rng";

/**
 * Lean no-limit hold'em hand engine for simulation. Same rules as the live
 * tracker (blinds, minimum raises, all-ins, side pots) and the same action
 * log format, so the app's analysis can be run on simulated hands as-is.
 */

export interface DecisionView {
  seat: number;
  street: Street;
  hole: [number, number];
  /** Board cards visible now. */
  board: number[];
  pot: number;
  toCall: number;
  stack: number;
  streetTo: number;
  currentBet: number;
  minRaiseTo: number;
  maxTo: number;
  history: HistoryEntry[];
  button: number;
  liveSeats: number[];
  /** Players not folded (including this one). */
  inHand: number;
  /** Players still able to act (not folded, not all-in), including this one. */
  canAct: number;
  bigBlind: number;
  /** Raises so far this street (preflop includes the opening raise). */
  raisesThisStreet: number;
  /** Seats acting after this one on this street that are still in the hand (for position). */
  actsAfter: number;
  /** Current stacks of every seat. */
  stacks: Record<number, number>;
}

export type Move = { type: "fold" } | { type: "check" } | { type: "call" } | { type: "raise"; to: number };

export interface Policy {
  decide(view: DecisionView): Move;
}

export interface HandSetup {
  seats: number[];
  button: number;
  stacks: Record<number, number>;
  policies: Record<number, Policy>;
  sb: number;
  bb: number;
  deckRng: Rng;
  /** Called once after the deal (the evaluator uses it to score reads; bots never see it). */
  reveal?: (holes: Record<number, [number, number]>, board: number[]) => void;
}

export interface HandResult {
  history: HistoryEntry[];
  holes: Record<number, [number, number]>;
  board: number[];
  net: Record<number, number>;
  showdown: boolean;
  /** Seats still in at the end. */
  finalists: number[];
}

interface P {
  seat: number;
  stack: number;
  start: number;
  hole: [number, number];
  folded: boolean;
  allIn: boolean;
  streetTo: number;
  total: number;
  acted: boolean;
}

const STREETS: Street[] = ["preflop", "flop", "turn", "river"];
const BOARD_COUNT: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

export function playHand(setup: HandSetup): HandResult {
  const { seats, button, sb, bb, deckRng } = setup;
  const order = [...seats].sort((x, y) => x - y);
  const clockwiseFrom = (from: number) => [...order.filter((s) => s > from), ...order.filter((s) => s <= from)];

  // Deal.
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = deckRng.int(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  let k = 0;
  const players = new Map<number, P>();
  for (const seat of order) {
    const stack = setup.stacks[seat];
    players.set(seat, {
      seat,
      stack,
      start: stack,
      hole: [deck[k++], deck[k++]],
      folded: false,
      allIn: false,
      streetTo: 0,
      total: 0,
      acted: false,
    });
  }
  const board = deck.slice(k, k + 5);
  if (setup.reveal) {
    const holes: Record<number, [number, number]> = {};
    for (const p of players.values()) holes[p.seat] = p.hole;
    setup.reveal(holes, board);
  }

  const history: HistoryEntry[] = [];
  const afterButton = clockwiseFrom(button);
  const sbSeat = order.length === 2 ? button : afterButton[0];
  const bbSeat = order.length === 2 ? afterButton[0] : afterButton[1];

  const pay = (p: P, amount: number) => {
    const a = Math.min(amount, p.stack);
    p.stack -= a;
    p.streetTo += a;
    p.total += a;
    if (p.stack === 0) p.allIn = true;
    return a;
  };

  // Blinds.
  pay(players.get(sbSeat)!, sb);
  history.push({ seat: sbSeat, street: "preflop", type: "post", to: players.get(sbSeat)!.streetTo });
  pay(players.get(bbSeat)!, bb);
  history.push({ seat: bbSeat, street: "preflop", type: "post", to: players.get(bbSeat)!.streetTo });

  const alive = () => [...players.values()].filter((p) => !p.folded);
  const actors = () => alive().filter((p) => !p.allIn);
  const potTotal = () => [...players.values()].reduce((n, p) => n + p.total, 0);

  let ended = false;
  for (const street of STREETS) {
    if (alive().length <= 1) {
      ended = true;
      break;
    }
    let currentBet = 0;
    let minRaise = bb;
    let raises = 0;
    if (street === "preflop") {
      currentBet = Math.max(...[...players.values()].map((p) => p.streetTo));
      currentBet = Math.max(currentBet, bb);
    } else {
      for (const p of players.values()) {
        p.streetTo = 0;
        p.acted = false;
      }
    }
    // A betting round only happens when at least two players can still act
    // (or one can act and must respond to a bet).
    const actOrder = street === "preflop" ? clockwiseFrom(bbSeat) : clockwiseFrom(button);
    const needs = (p: P) => !p.folded && !p.allIn && (!p.acted || p.streetTo < currentBet);
    if (actors().length >= 2 || actors().some((p) => p.streetTo < currentBet)) {
      let idx = 0;
      let guard = 0;
      while (guard++ < 200) {
        if (alive().length <= 1) break;
        const pending = actOrder.filter((s) => needs(players.get(s)!));
        if (pending.length === 0) break;
        // Only one player can act and owes nothing: nobody to bet against.
        if (actors().length === 1 && actors()[0].streetTo >= currentBet) break;
        // Next seat in order from idx that needs to act.
        let seat = -1;
        for (let t = 0; t < actOrder.length; t++) {
          const s = actOrder[(idx + t) % actOrder.length];
          if (needs(players.get(s)!)) {
            seat = s;
            idx = (idx + t) % actOrder.length;
            break;
          }
        }
        if (seat < 0) break;
        const p = players.get(seat)!;
        const toCall = Math.max(0, currentBet - p.streetTo);
        const maxTo = p.streetTo + p.stack;
        const minRaiseTo = Math.min(maxTo, currentBet + minRaise);
        const after = actOrder.slice(idx + 1).filter((s) => !players.get(s)!.folded).length;
        const view: DecisionView = {
          seat,
          street,
          hole: p.hole,
          board: board.slice(0, BOARD_COUNT[street]),
          pot: potTotal(),
          toCall,
          stack: p.stack,
          streetTo: p.streetTo,
          currentBet,
          minRaiseTo,
          maxTo,
          history,
          button,
          liveSeats: order,
          inHand: alive().length,
          canAct: actors().length,
          bigBlind: bb,
          raisesThisStreet: raises,
          actsAfter: after,
          stacks: Object.fromEntries([...players.values()].map((q) => [q.seat, q.stack])),
        };
        let move = setup.policies[seat].decide(view);
        if (move.type === "check" && toCall > 0) move = { type: "fold" };
        if (move.type === "raise") {
          const to = Math.round(Math.min(maxTo, Math.max(minRaiseTo, move.to)));
          if (to <= currentBet || maxTo <= currentBet) move = { type: "call" };
          else move = { type: "raise", to };
        }
        if (move.type === "call" && toCall === 0) move = { type: "check" };

        if (move.type === "fold") {
          p.folded = true;
          history.push({ seat, street, type: "fold", to: p.streetTo });
        } else if (move.type === "check") {
          history.push({ seat, street, type: "check", to: p.streetTo });
        } else if (move.type === "call") {
          pay(p, toCall);
          history.push({ seat, street, type: "call", to: p.streetTo });
        } else {
          const to = move.to;
          const increment = to - currentBet;
          pay(p, to - p.streetTo);
          if (increment >= minRaise) minRaise = increment;
          history.push({ seat, street, type: currentBet === 0 ? "bet" : "raise", to: p.streetTo });
          currentBet = p.streetTo;
          raises++;
          for (const q of players.values()) if (q !== p && !q.folded && !q.allIn) q.acted = false;
        }
        p.acted = true;
        idx = (idx + 1) % actOrder.length;
      }
    }
    // Return any uncalled part of the biggest bet this street.
    const sorted = [...players.values()].sort((x, y) => y.streetTo - x.streetTo);
    const excess = sorted[0].streetTo - (sorted[1]?.streetTo ?? 0);
    if (excess > 0) {
      sorted[0].stack += excess;
      sorted[0].streetTo -= excess;
      sorted[0].total -= excess;
      if (sorted[0].stack > 0) sorted[0].allIn = false;
    }
  }

  // Award pots.
  const finalists = alive();
  const showdown = !ended && finalists.length > 1;
  if (finalists.length === 1) {
    finalists[0].stack += potTotal();
  } else {
    const scores = new Map<number, number>();
    const hand = new Int32Array(7);
    for (const p of finalists) {
      hand[0] = p.hole[0];
      hand[1] = p.hole[1];
      for (let i = 0; i < 5; i++) hand[2 + i] = board[i];
      scores.set(p.seat, evaluateInts(hand, 7));
    }
    const levels = [...new Set(finalists.map((p) => p.total))].sort((x, y) => x - y);
    let prev = 0;
    const all = [...players.values()];
    for (const level of levels) {
      let amount = 0;
      for (const q of all) amount += Math.max(0, Math.min(q.total, level) - Math.min(q.total, prev));
      const eligible = finalists.filter((p) => p.total >= level);
      const best = Math.max(...eligible.map((p) => scores.get(p.seat)!));
      const winners = eligible.filter((p) => scores.get(p.seat) === best);
      const share = Math.floor(amount / winners.length);
      let rem = amount - share * winners.length;
      for (const w of clockwiseFrom(button).map((s) => players.get(s)!).filter((q) => winners.includes(q))) {
        w.stack += share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
      }
      prev = level;
    }
  }

  const net: Record<number, number> = {};
  const holes: Record<number, [number, number]> = {};
  for (const p of players.values()) {
    net[p.seat] = p.stack - p.start;
    holes[p.seat] = p.hole;
  }
  return { history, holes, board, net, showdown, finalists: finalists.map((p) => p.seat) };
}
