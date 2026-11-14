import { describe, expect, it } from "vitest";
import { analyze, validateRequest, type AnalyzeRequest } from "./analyze";
import { cardToInt } from "./cards";
import { calculateEquity } from "./equity";
import { HAND_CLASS_RANKING } from "./handRanks";
import { buildRange, postflopClass, readOpponents, type HistoryEntry } from "./ranges";

const h = (s: string) => s.split(" ");
const ints = (s: string) => h(s).map(cardToInt);

// 6-handed: hero is seat 0, button seat 5, SB seat 0? Keep it simple: blinds are seats 1 and 2.
const blinds: HistoryEntry[] = [
  { seat: 1, street: "preflop", type: "post", to: 1 },
  { seat: 2, street: "preflop", type: "post", to: 2 },
];

describe("hand ranking table", () => {
  it("has all 169 classes once, aces first", () => {
    expect(HAND_CLASS_RANKING).toHaveLength(169);
    expect(new Set(HAND_CLASS_RANKING).size).toBe(169);
    expect(HAND_CLASS_RANKING[0]).toBe("AA");
    expect(HAND_CLASS_RANKING.indexOf("AKs")).toBeLessThan(HAND_CLASS_RANKING.indexOf("72o"));
  });
});

describe("reading opponents", () => {
  it("classifies opens, calls and 3-bets", () => {
    const history: HistoryEntry[] = [
      ...blinds,
      { seat: 3, street: "preflop", type: "raise", to: 6 },
      { seat: 4, street: "preflop", type: "call", to: 6 },
      { seat: 5, street: "preflop", type: "raise", to: 20 },
      { seat: 0, street: "preflop", type: "fold", to: 0 },
      { seat: 1, street: "preflop", type: "fold", to: 1 },
    ];
    const reads = readOpponents(history, 0).reads;
    const bySeat = Object.fromEntries(reads.map((r) => [r.seat, r]));
    expect(bySeat[3].preflopTop).toBe(0.18);
    expect(bySeat[4].preflopTop).toBeCloseTo(0.18 * 0.6);
    expect(bySeat[4].excludeTop).toBeCloseTo(0.054);
    expect(bySeat[5].preflopTop).toBeCloseTo(0.054);
    expect(bySeat[5].preflopLabel).toBe("Re-raised before the flop");
    expect(bySeat[2].preflopTop).toBe(1); // big blind hasn't acted yet
    expect(bySeat[1]).toBeUndefined(); // folded
  });

  it("counts the hero's raise when reading later callers", () => {
    const history: HistoryEntry[] = [
      ...blinds,
      { seat: 0, street: "preflop", type: "raise", to: 6 },
      { seat: 3, street: "preflop", type: "raise", to: 18 },
    ];
    expect(readOpponents(history, 0).reads.find((r) => r.seat === 3)!.preflopLabel).toBe("Re-raised before the flop");
  });

  it("keeps the strongest action per postflop street", () => {
    const history: HistoryEntry[] = [
      ...blinds,
      { seat: 3, street: "preflop", type: "call", to: 2 },
      { seat: 3, street: "flop", type: "check", to: 0 },
      { seat: 3, street: "flop", type: "raise", to: 30 },
    ];
    const r = readOpponents(history, 0).reads.find((x) => x.seat === 3)!;
    // Pot before the flop is 5 (blinds 1 + 2, call 2); raising to 30 is 6× the pot.
    expect(r.streets).toEqual([{ street: "flop", action: "raise", size: 6 }]);
  });
});

describe("postflop classes", () => {
  const board = ints("Kh 9d 4c");
  it.each([
    ["Kd 9s", "twoPair"],
    ["4h 4d", "monster"],
    ["Ks 2c", "topPair"],
    ["Ac Ad", "topPair"],
    ["9h 2s", "weakPair"],
    ["Jh Ts", "air"], // only a Queen makes a straight: a gutshot isn't counted as a draw
    ["Ah Qh", "highCard"], // ace above the board, no pair
  ])("%s on Kh9d4c is %s", (hole, cls) => {
    const [a, b] = ints(hole);
    expect(postflopClass(a, b, board)).toBe(cls);
  });

  it("spots an open-ended straight draw", () => {
    const [a, b] = ints("Th 9s");
    expect(postflopClass(a, b, ints("8c 7d 2h"))).toBe("draw");
  });

  it("ignores a straight draw the board makes on its own", () => {
    // Board 5-6-7-8: a 4 or 9 makes a straight for everyone.
    const [a, b] = ints("Ac Kd");
    expect(postflopClass(a, b, ints("5c 6d 7h 8s"))).toBe("highCard");
  });

  it("spots a flush draw", () => {
    const [a, b] = ints("Ah 2h");
    expect(postflopClass(a, b, ints("Kh 9h 4c"))).toBe("draw");
  });
});

describe("weighted ranges", () => {
  it("a 3-bet range is about 6% of hands and excludes trash", () => {
    const read = { seat: 3, preflopTop: 0.06, excludeTop: 0, preflopLabel: "3-bet", streets: [] };
    const r = buildRange(read, [], [])!;
    expect(r.share).toBeGreaterThan(0.06);
    expect(r.share).toBeLessThan(0.08);
    const has72o = [...r.c1].some((c, i) => {
      const ranks = [c >> 2, r.c2[i] >> 2].sort();
      return ranks[0] === 0 && ranks[1] === 5;
    });
    expect(has72o).toBe(false);
  });

  it("a raise on the flop shifts weight toward strong hands", () => {
    const board = h("Kh 9d 4c");
    const checked = buildRange({ seat: 3, preflopTop: 1, excludeTop: 0, preflopLabel: "", streets: [{ street: "flop", action: "check", size: 0 }] }, board, [])!;
    const raised = buildRange({ seat: 3, preflopTop: 1, excludeTop: 0, preflopLabel: "", streets: [{ street: "flop", action: "raise", size: 0.7 }] }, board, [])!;
    expect(raised.share).toBeLessThan(checked.share);
  });

  it("removes combos that use the hero's or board's cards", () => {
    const r = buildRange({ seat: 3, preflopTop: 1, excludeTop: 0, preflopLabel: "", streets: [] }, h("Kh 9d 4c"), h("As Ad"))!;
    const blocked = new Set(ints("As Ad Kh 9d 4c"));
    expect([...r.c1, ...r.c2].some((c) => blocked.has(c))).toBe(false);
  });
});

describe("equity against ranges", () => {
  it("AKo does worse against a 3-bet range than against a random hand", () => {
    const tight = buildRange({ seat: 3, preflopTop: 0.06, excludeTop: 0, preflopLabel: "3-bet", streets: [] }, [], h("As Kd"))!;
    const vsRange = calculateEquity(h("As Kd"), [], 1, { ranges: [tight], iterations: 30000, timeBudgetMs: 5000 });
    const vsRandom = calculateEquity(h("As Kd"), [], 1, { iterations: 30000, timeBudgetMs: 5000 });
    expect(vsRandom.equity).toBeGreaterThan(0.62);
    expect(vsRange.equity).toBeLessThan(vsRandom.equity - 0.08);
    expect(vsRange.equity).toBeGreaterThan(0.4);
  });

  it("the nuts still wins every time against any range", () => {
    const board = h("Qh Jh Th 2c 3d");
    const read = { seat: 3, preflopTop: 0.18, excludeTop: 0, preflopLabel: "", streets: [{ street: "river" as const, action: "raise" as const, size: 1 }] };
    const r = buildRange(read, board, h("Ah Kh"))!;
    expect(calculateEquity(h("Ah Kh"), board, 1, { ranges: [r], iterations: 5000 }).equity).toBe(1);
  });

  it("mixes ranged and random opponents", () => {
    const tight = buildRange({ seat: 3, preflopTop: 0.03, excludeTop: 0, preflopLabel: "", streets: [] }, [], h("Qs Qd"))!;
    const r = calculateEquity(h("Qs Qd"), [], 3, { ranges: [tight], iterations: 10000, timeBudgetMs: 5000 });
    expect(r.iterations).toBeGreaterThan(9000);
    expect(r.equity).toBeGreaterThan(0.15);
    expect(r.equity).toBeLessThan(0.45);
  });
});

describe("analyze with history", () => {
  const river: AnalyzeRequest = {
    hero: h("Ah Qc"),
    board: h("Kh 9d 4c 2s Qd"),
    opponents: 1,
    pot: 120,
    toCall: 80,
    heroStack: 400,
    heroSeat: 0,
    history: [
      ...blinds,
      { seat: 0, street: "preflop", type: "raise", to: 6 },
      { seat: 2, street: "preflop", type: "call", to: 6 },
      { seat: 1, street: "preflop", type: "fold", to: 1 },
      { seat: 2, street: "flop", type: "check", to: 0 },
      { seat: 0, street: "flop", type: "check", to: 0 },
      { seat: 2, street: "turn", type: "check", to: 0 },
      { seat: 0, street: "turn", type: "check", to: 0 },
      { seat: 2, street: "river", type: "bet", to: 40 },
      { seat: 0, street: "river", type: "raise", to: 120 },
      { seat: 2, street: "river", type: "raise", to: 200 },
    ],
  };

  it("lowers equity when an opponent raises the river", () => {
    const r = analyze(river, { noLearned: true }); // the reason text below is the base engine's
    expect(r.equityVsRandom).not.toBeNull();
    expect(r.equity).toBeLessThan(r.equityVsRandom! - 0.1);
    expect(r.reads).toHaveLength(1);
    expect(r.reads[0].seat).toBe(2);
    expect(r.reads[0].summary).toBe("Called a raise · checked on the flop · checked on the turn · raised on the river");
    expect(r.advice.reason).toMatch(/^Based on their bets · /);
  });

  it("matches the random-hand result without history", () => {
    const r = analyze({ ...river, history: undefined, heroSeat: undefined });
    expect(r.equityVsRandom).toBeNull();
    expect(r.reads).toEqual([]);
  });

  it("validates history", () => {
    const base = { hero: ["Ah", "Kd"], board: [], opponents: 1, pot: 3, toCall: 2, heroStack: 100 };
    expect(validateRequest({ ...base, history: [] })).toBe("heroSeat (0-9) is required with history");
    expect(validateRequest({ ...base, heroSeat: 0, history: [{ seat: 1, street: "pre", type: "call", to: 2 }] })).toBe(
      "history street is invalid",
    );
    expect(validateRequest({ ...base, heroSeat: 0, history: [{ seat: 1, street: "preflop", type: "shove", to: 2 }] })).toBe(
      "history type is invalid",
    );
    expect(typeof validateRequest({ ...base, heroSeat: 0, history: blinds })).toBe("object");
  });

  it("stays fast with several narrowed opponents", () => {
    const r = analyze({
      hero: h("Ts Th"),
      board: h("9c 5d 2h"),
      opponents: 3,
      pot: 60,
      toCall: 20,
      heroStack: 300,
      heroSeat: 0,
      history: [
        ...blinds,
        { seat: 3, street: "preflop", type: "raise", to: 6 },
        { seat: 4, street: "preflop", type: "call", to: 6 },
        { seat: 0, street: "preflop", type: "call", to: 6 },
        { seat: 2, street: "preflop", type: "call", to: 6 },
        { seat: 1, street: "preflop", type: "fold", to: 1 },
        { seat: 2, street: "flop", type: "check", to: 0 },
        { seat: 3, street: "flop", type: "bet", to: 20 },
        { seat: 4, street: "flop", type: "call", to: 20 },
      ],
    });
    expect(r.reads.map((x) => x.seat).sort()).toEqual([2, 3, 4]);
    expect(r.ms).toBeLessThan(1500);
  });
});
