import { describe, expect, it } from "vitest";
import { cardToInt } from "./cards";
import { boardStrengths, decisionRows, drawType, handStateIndex, HAND_STATES, OUTCOMES } from "./features";
import { loadGbdt, predictProba, predictValue } from "./gbdt";
import { candidateMoves } from "./learned";
import type { HistoryEntry } from "./ranges";

const ints = (s: string) => s.split(" ").map(cardToInt);
const P = (seat: number, street: HistoryEntry["street"], type: HistoryEntry["type"], to: number): HistoryEntry => ({ seat, street, type, to });

describe("board strengths", () => {
  const board = ints("Kh 9d 4c");
  const hs = boardStrengths(board);
  const at = (h: string) => {
    const [a, b] = ints(h);
    return hs[a * 52 + b];
  };
  it("ranks sets above pairs above nothing", () => {
    expect(at("Ks Kd")).toBeGreaterThan(0.99);
    expect(at("Ah Kd")).toBeGreaterThan(at("9s 8s"));
    expect(at("9s 8s")).toBeGreaterThan(at("7s 6s"));
    expect(at("3s 2h")).toBeLessThan(0.1);
  });
  it("is symmetric in card order and within 0..1", () => {
    const [a, b] = ints("Ah Kd");
    expect(hs[a * 52 + b]).toBe(hs[b * 52 + a]);
    for (const v of hs) expect(v >= 0 && v <= 1).toBe(true);
  });
});

describe("draw types and hand states", () => {
  it("separates flush, straight and combo draws", () => {
    const [a, b] = ints("Ah 2h");
    expect(drawType(a, b, ints("Kh 9h 4c"))).toBe(1);
    const [c, d] = ints("Th 9s");
    expect(drawType(c, d, ints("8c 7d 2h"))).toBe(2);
    const [e, f] = ints("Th 9h");
    expect(drawType(e, f, ints("8h 7h 2c"))).toBe(3);
    expect(drawType(e, f, ints("8h 7h 2c 3d Ks"))).toBe(0); // no draws on the river
  });
  it("maps strength and draw to one of 80 states", () => {
    expect(handStateIndex(0, 0)).toBe(0);
    expect(handStateIndex(1, 3)).toBe(HAND_STATES - 1);
  });
});

describe("decision rows", () => {
  it("describes each postflop decision with the right outcome", () => {
    const history = [
      P(1, "preflop", "post", 1),
      P(2, "preflop", "post", 2),
      P(0, "preflop", "raise", 6),
      P(1, "preflop", "fold", 1),
      P(2, "preflop", "call", 6),
      P(2, "flop", "check", 0),
      P(0, "flop", "bet", 9),
      P(2, "flop", "raise", 30),
      P(0, "flop", "fold", 9),
    ];
    const rows = decisionRows(history, ints("Kh 9d 4c"), -1, { buttonSeat: 0, liveSeats: [0, 1, 2] }, { 0: 200, 1: 200, 2: 200 });
    expect(rows.map((r) => `${r.seat}:${OUTCOMES[r.outcome]}`)).toEqual(["2:check", "0:bet1", "2:raise1", "0:fold"]); // pot 13: a 9 bet is 69% of it
    const bet = rows[1].situation;
    expect(bet[0]).toBe(1); // flop
    expect(bet[1]).toBe(0); // not facing a bet
    expect(bet[4]).toBe(1); // preflop raiser
    expect(bet[5]).toBe(1); // acts last (button)
    expect(rows[3].situation[1]).toBe(1); // facing the raise
  });
});

describe("move menu", () => {
  it("offers fold, call and three sizes plus all-in when facing a bet", () => {
    const m = candidateMoves({ street: "flop", pot: 30, toCall: 10, stack: 200, streetTo: 0, currentBet: 10, bigBlind: 2 });
    expect(m.map((x) => x.id)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(m[1].to).toBe(10);
    expect(m.at(-1)!.to).toBe(200);
  });
  it("drops sizes bigger than the stack", () => {
    const m = candidateMoves({ street: "river", pot: 100, toCall: 0, stack: 50, streetTo: 0, currentBet: 0, bigBlind: 2 });
    expect(m.map((x) => x.id)).toEqual([1, 2, 5]);
  });
});

describe("tree model runtime", () => {
  // Two tiny hand-made trees per class (2 classes) and one regression tree.
  const json = {
    kind: "gbdt-multiclass",
    numClass: 2,
    features: ["a"],
    trees: [
      { f: [0, -1, -1], t: [0.5, 0, 0], l: [1, -1, -1], r: [2, -1, -1], v: [0, 1, -1] },
      { f: [-1], t: [0], l: [-1], r: [-1], v: [0] },
    ],
  };
  it("predicts class probabilities with a softmax", () => {
    const m = loadGbdt(json)!;
    const p = predictProba(m, Float32Array.from([0]), new Float64Array(2));
    expect(p[0]).toBeCloseTo(Math.E / (Math.E + 1));
    expect(p[0] + p[1]).toBeCloseTo(1);
    expect(predictValue(m, Float32Array.from([1]))).toBe(-1);
  });
});
