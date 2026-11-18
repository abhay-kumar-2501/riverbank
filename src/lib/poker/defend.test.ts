import { afterEach, describe, expect, it } from "vitest";
import { analyze, setPreflopBluffGuard, type AnalyzeRequest } from "./analyze";
import { setStrategy } from "./decide";
import { defendChance } from "./defend";
import type { HistoryEntry, PlayerStat } from "./ranges";

/** The engine without the learned override layer, for tests of its own rules. */
const BASE = { noLearned: true };
const h = (s: string) => s.split(" ");
const P = (seat: number, type: HistoryEntry["type"], to: number): HistoryEntry => ({ seat, street: "preflop", type, to });
const folds = (...seats: number[]) => seats.map((s) => P(s, "fold", 0));

// 6-handed, like the hands the model was fitted on: button 5 → SB 0, BB 1, UTG 2, HJ 3, CO 4.
const SIX = { buttonSeat: 5, liveSeats: [0, 1, 2, 3, 4, 5] };
const BLINDS = [P(0, "post", 1), P(1, "post", 2)];

function facing(hero: string, heroSeat: number, history: HistoryEntry[], toCall: number, pot: number, stack = 200, playerStats?: PlayerStat[]): AnalyzeRequest {
  const folded = new Set(history.filter((e) => e.type === "fold").map((e) => e.seat));
  const stacks = Object.fromEntries(SIX.liveSeats.map((s) => [String(s), stack]));
  return {
    hero: h(hero),
    board: [],
    opponents: SIX.liveSeats.filter((s) => s !== heroSeat && !folded.has(s)).length,
    pot,
    toCall,
    heroStack: stack,
    heroSeat,
    history,
    stacks,
    playerStats,
    ...SIX,
  };
}

const buttonOpen = [...BLINDS, ...folds(2, 3, 4), P(5, "raise", 5), ...folds(0)];
const utgOpen = [...BLINDS, P(2, "raise", 5), ...folds(3, 4, 5, 0)];
const action = (r: AnalyzeRequest) => analyze(r, BASE).advice.action;

afterEach(() => {
  setStrategy(null);
  setPreflopBluffGuard(false);
});

describe("defending against one raise", () => {
  it("defends suited connectors from the big blind, as strong players do", () => {
    expect(action(facing("6h 5h", 1, buttonOpen, 3, 8))).toBe("call");
    expect(action(facing("4s 3s", 1, buttonOpen, 3, 8))).toBe("call");
    // The older position rule folded both.
    setStrategy({ defendModel: false });
    expect(action(facing("6h 5h", 1, buttonOpen, 3, 8))).toBe("fold");
  });

  it("folds weak offsuit hands that only look strong", () => {
    expect(action(facing("Kd 4c", 1, utgOpen, 3, 8))).toBe("fold");
    expect(action(facing("Qd 3c", 1, buttonOpen, 3, 8))).toBe("fold");
    expect(action(facing("7d 2c", 1, buttonOpen, 3, 8))).toBe("fold");
  });

  it("still folds most hands after the raiser when the raiser opened first", () => {
    const coOpen = [...BLINDS, ...folds(2, 3), P(4, "raise", 5)];
    expect(action(facing("Jd 7c", 5, coOpen, 5, 8))).toBe("fold");
    expect(action(facing("8s 3s", 5, coOpen, 5, 8))).toBe("fold");
    expect(["call", "raise"]).toContain(action(facing("9s 9d", 5, coOpen, 5, 8)));
  });

  it("plays back wider against a player who has been raising a lot", () => {
    const hand = "Qd Tc";
    const coOpen = [...BLINDS, ...folds(2, 3), P(4, "raise", 5)];
    expect(action(facing(hand, 5, coOpen, 5, 8))).toBe("fold");
    // Seat 4 raised 30 of their last 60 hands.
    const maniac: PlayerStat[] = [{ seat: 4, hands: 60, vpip: 34, pfr: 30 }];
    const r = analyze(facing(hand, 5, coOpen, 5, 8, 200, maniac), BASE).advice;
    expect(r.action).toBe("call");
    expect(r.reason).toMatch(/they raise a lot of hands/);
  });

  it("gives a cheaper raise a wider defence", () => {
    const minRaise = [...BLINDS, ...folds(2, 3, 4), P(5, "raise", 4), ...folds(0)];
    const big = [...BLINDS, ...folds(2, 3, 4), P(5, "raise", 10), ...folds(0)];
    const vsMin = defendChance({ hero: h("Jd 6c"), pct: 0.5, seat: "bb", price: 2 / 7, raiserTop: 0.45, opponents: 1 });
    const vsBig = defendChance({ hero: h("Jd 6c"), pct: 0.5, seat: "bb", price: 6 / 15, raiserTop: 0.45, opponents: 1 });
    expect(vsMin).toBeGreaterThan(vsBig);
    expect(action(facing("Td 7c", 1, minRaise, 2, 7))).toBe("call");
    expect(action(facing("Td 7c", 1, big, 8, 13))).toBe("fold");
  });

  it("uses the older rule when stacks are short (the model was fitted 100 big blinds deep)", () => {
    expect(action(facing("4s 3s", 1, buttonOpen, 3, 8, 40))).toBe("fold");
  });

  it("with the preflop bluff limit on, the learned layer may not turn a fold into a re-raise", () => {
    setPreflopBluffGuard(true);
    for (const hand of ["Qd 3c", "Jc 4d", "9h 2s", "Kd 4c"]) {
      expect(analyze(facing(hand, 1, buttonOpen, 3, 8)).advice.action).not.toBe("raise");
    }
  });
});
