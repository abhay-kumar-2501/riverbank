// Plays thousands of random hands through the hand tracker and checks that the
// rules a real table can never break hold after every single step.

import { describe, expect, it } from "vitest";
import {
  act,
  type ActionInput,
  awardPot,
  createGame,
  dealNext,
  type Game,
  legalActions,
  NEXT_STREET,
  potTotal,
  runUntilHero,
  setStack,
  startHand,
  STREET_CARDS,
} from "./game";
import { FULL_DECK } from "./cards";
import { checkCards } from "./validate";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Chips in stacks plus chips still in the middle (pots already paid out don't count twice). */
function totalChips(g: Game) {
  const paid = (g.pots ?? []).filter((p) => p.winners).reduce((t, p) => t + p.amount, 0);
  return g.players.reduce((t, p) => t + p.stack, 0) + potTotal(g) - paid;
}

function checkInvariants(g: Game, total: number) {
  for (const p of g.players) {
    expect(Number.isFinite(p.stack)).toBe(true);
    expect(p.stack).toBeGreaterThanOrEqual(0);
    expect(p.bet).toBeGreaterThanOrEqual(0);
    expect(p.committed).toBeGreaterThanOrEqual(p.bet);
  }
  expect(totalChips(g)).toBe(total);
  if (g.phase === "betting") {
    expect(g.toAct).not.toBeNull();
    const p = g.players[g.toAct!];
    expect(p.folded || p.out || p.allIn).toBe(false);
    const legal = legalActions(g)!;
    expect(legal.toCall).toBeGreaterThanOrEqual(0);
    expect(legal.maxTo).toBeGreaterThanOrEqual(legal.minTo);
  } else {
    expect(g.toAct).toBeNull();
  }
  expect(checkCards(g).filter((i) => i.level === "error")).toEqual([]);
  // Session stats must always satisfy what the engine validates.
  for (const st of g.stats ?? []) {
    expect(st.pfr).toBeLessThanOrEqual(st.vpip);
    expect(st.vpip).toBeLessThanOrEqual(st.hands);
    expect(Number.isInteger(st.postBets ?? 0) && (st.postBets ?? 0) >= 0).toBe(true);
    expect(Number.isInteger(st.postCalls ?? 0) && (st.postCalls ?? 0) >= 0).toBe(true);
  }
}

function randomAction(g: Game, r: () => number): ActionInput {
  const legal = legalActions(g)!;
  const x = r();
  if (x < 0.2) return { type: "fold" };
  if (x < 0.65) return { type: legal.canCheck ? "check" : "call" };
  if (legal.canRaise) {
    const to = legal.minTo + Math.floor(r() * (legal.maxTo - legal.minTo + 1));
    return { type: legal.isBet ? "bet" : "raise", to };
  }
  return { type: "call" };
}

describe("hand tracker under random play", () => {
  it("keeps every chip accounted for and never gets stuck", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const n = 2 + Math.floor(r() * 9);
      const stack = 50 + Math.floor(r() * 400);
      let g = createGame({ numPlayers: n, heroSeat: Math.floor(r() * n), sb: 1, bb: 2, startStack: stack });
      // Uneven stacks make side pots common.
      for (let s = 0; s < n; s++) g = setStack(g, s, 5 + Math.floor(r() * stack));
      g = startHand(g);
      let total = totalChips(g);

      for (let hand = 0; hand < 40; hand++) {
        const deck = [...FULL_DECK].sort(() => r() - 0.5);
        g = { ...g, hero: deck.splice(0, 2) };
        let guard = 0;
        while (g.phase !== "complete") {
          expect(++guard).toBeLessThan(500);
          if (g.phase === "betting") {
            g = r() < 0.05 ? runUntilHero(g, r() < 0.5 ? "fold" : "call") : act(g, randomAction(g, r));
          } else if (g.phase === "deal") {
            const next = NEXT_STREET[g.street]!;
            const cards = r() < 0.1 ? [] : deck.splice(0, STREET_CARDS[next]);
            g = dealNext(g, cards);
          } else if (g.phase === "showdown") {
            const i = g.pots.findIndex((p) => !p.winners);
            const pot = g.pots[i];
            const winners = r() < 0.15 && pot.eligible.length > 1 ? pot.eligible.slice(0, 2) : [pot.eligible[Math.floor(r() * pot.eligible.length)]];
            g = awardPot(g, i, winners);
          }
          checkInvariants(g, total);
        }
        if (g.players.filter((p) => p.stack > 0).length < 2) break;
        g = startHand(g);
        total = totalChips(g);
        checkInvariants(g, total);
      }
    }
  });

  it("refuses moves that don't fit the moment", () => {
    const g = createGame({ numPlayers: 4, heroSeat: 0, sb: 1, bb: 2, startStack: 100 });
    // Nobody can deal or award while betting is open.
    expect(dealNext(g, ["As", "Kd", "2c"])).toBe(g);
    expect(awardPot(g, 0, [0])).toBe(g);
    // Checking while facing a bet does nothing.
    expect(act(g, { type: "check" })).toBe(g);
    // A raise below the minimum is lifted to the minimum, never below.
    const raised = act(g, { type: "raise", to: 1 });
    expect(raised.currentBet).toBe(4);
  });
});
