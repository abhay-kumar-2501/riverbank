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

describe("real-data bias correction", () => {
  it("keys situations by street, facing, price and players", async () => {
    const { situationKey } = await import("./features");
    const facing = new Float32Array(19);
    facing.set([2, 1, 0.3, 3]);
    expect(situationKey(facing)).toBe("2|1|2|mw");
    const open = new Float32Array(19);
    open.set([1, 0, 0, 2]);
    expect(situationKey(open)).toBe("1|0|-|hu");
  });

  it("shifts predicted outcomes and switches off cleanly", async () => {
    const { setActionModel, setOutcomeBias, outcomeDistribution } = await import("./model");
    // A one-tree, 11-class model that predicts every outcome equally.
    const trees = Array.from({ length: 11 }, () => ({ f: [-1], t: [0], l: [-1], r: [-1], v: [0] }));
    setActionModel({ kind: "gbdt-multiclass", numClass: 11, features: [], trees });
    const situation = new Float32Array(19);
    situation.set([1, 1, 0.25, 2]); // flop, facing a bet, price bucket 1, heads-up
    const read = { seat: 3, preflopTop: 1, excludeTop: 0, preflopLabel: "", streets: [], rows: [] };
    const board = ["Kh", "9d", "4c"];
    try {
      setOutcomeBias(null); // start from no correction (the installed one may cover this situation)
      const plain = outcomeDistribution(read, board, situation)!;
      setOutcomeBias({ bias: { "1|1|1|hu": [0, 0, 0, 0, 0, Math.log(3), 0, 0, 0, 0, 0] } });
      const biased = outcomeDistribution(read, board, situation)!;
      expect(biased[5]! / biased[6]!).toBeCloseTo(3 * (plain[5]! / plain[6]!), 5); // folds ×3 relative to calls
      setOutcomeBias(null);
      expect(outcomeDistribution(read, board, situation)![5]).toBeCloseTo(plain[5]!, 10);
    } finally {
      setActionModel(null);
      setOutcomeBias(null);
    }
  });
});

describe("fold tracking", () => {
  it("counts bets and raises faced after the flop, and folds to them", async () => {
    const { postflopFacing } = await import("./facing");
    const h: HistoryEntry[] = [
      P(0, "preflop", "post", 1),
      P(1, "preflop", "post", 2),
      P(0, "preflop", "raise", 6), // preflop raises don't count
      P(1, "preflop", "call", 6),
      P(1, "flop", "check", 0), // checked to: nothing faced
      P(0, "flop", "bet", 4),
      P(1, "flop", "call", 4), // seat 1 faces a bet and calls
      P(1, "turn", "bet", 10),
      P(0, "turn", "raise", 30), // seat 0 faces a bet and raises
      P(1, "turn", "fold", 0), // seat 1 faces the raise and folds
    ];
    expect(postflopFacing(h, 1)).toEqual({ faced: 2, folds: 1 });
    expect(postflopFacing(h, 0)).toEqual({ faced: 1, folds: 0 });
  });

  it("moves fold chances toward each player's own record, more as it grows", async () => {
    const { foldShift, shiftFold, REAL_FOLD_RATE } = await import("./model");
    expect(foldShift(undefined)).toBe(0);
    expect(foldShift({ seat: 1, hands: 30, vpip: 10, pfr: 2 })).toBe(0);
    // A player who folded 2 of 40 times when bet into: far fewer folds than a typical player.
    const station = foldShift({ seat: 1, hands: 60, vpip: 40, pfr: 3, postFaced: 40, postFolds: 2 });
    expect(shiftFold(0.6, station)).toBeLessThan(0.35);
    // Few observations move it only a little.
    const short = foldShift({ seat: 1, hands: 5, vpip: 3, pfr: 0, postFaced: 3, postFolds: 0 });
    expect(short).toBeLessThan(0);
    expect(shiftFold(0.6, short)).toBeGreaterThan(0.5);
    // A typical record leaves it alone; a tight one raises folds.
    const typical = foldShift({ seat: 1, hands: 60, vpip: 15, pfr: 6, postFaced: 50, postFolds: Math.round(50 * REAL_FOLD_RATE) });
    expect(Math.abs(typical)).toBeLessThan(0.05);
    expect(foldShift({ seat: 1, hands: 60, vpip: 8, pfr: 5, postFaced: 30, postFolds: 27 })).toBeGreaterThan(0.5);
  });
});
