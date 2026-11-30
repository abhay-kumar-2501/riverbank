import { describe, expect, it } from "vitest";
import { analyze, validateRequest, type AnalyzeRequest } from "./analyze";
import { setStrategy } from "./decide";

/** The engine without the learned override layer, for tests of its own rules. */
const BASE = { noLearned: true };
import { calculateEquity, exactEquityHeadsUp } from "./equity";
import {
  blindSeats,
  buildRange,
  playersBehind,
  preflopOrder,
  styleMultipliers,
  type HistoryEntry,
  type OpponentRead,
} from "./ranges";

const h = (s: string) => s.split(" ");
const P = (seat: number, street: HistoryEntry["street"], type: HistoryEntry["type"], to: number): HistoryEntry => ({
  seat,
  street,
  type,
  to,
});

// 9-handed: button seat 8 → SB 0, BB 1, UTG 2 … cutoff 7.
const NINE = { buttonSeat: 8, liveSeats: [0, 1, 2, 3, 4, 5, 6, 7, 8] };
const BLINDS = [P(0, "preflop", "post", 1), P(1, "preflop", "post", 2)];
const folds = (...seats: number[]) => seats.map((s) => P(s, "preflop", "fold", 0));

function preflop(hero: string, heroSeat: number, history: HistoryEntry[], toCall: number, pot: number): AnalyzeRequest {
  return {
    hero: h(hero),
    board: [],
    opponents: 8 - history.filter((e) => e.type === "fold").length,
    pot,
    toCall,
    heroStack: 200,
    heroSeat,
    history,
    ...NINE,
  };
}

describe("seats and positions", () => {
  it("finds the blinds and preflop order", () => {
    expect(blindSeats(NINE)).toEqual({ sb: 0, bb: 1 });
    expect(preflopOrder(NINE)).toEqual([2, 3, 4, 5, 6, 7, 8, 0, 1]);
    expect(playersBehind(NINE, 2)).toBe(8);
    expect(playersBehind(NINE, 8)).toBe(2);
  });

  it("makes the button the small blind heads-up", () => {
    expect(blindSeats({ buttonSeat: 3, liveSeats: [3, 5] })).toEqual({ sb: 3, bb: 5 });
  });

  it("reports whether the hero acts last after the flop", () => {
    const flop: AnalyzeRequest = {
      hero: h("Ah Kd"),
      board: h("2c 7d 9s"),
      opponents: 1,
      pot: 13,
      toCall: 0,
      heroStack: 194,
      heroSeat: 8,
      history: [...BLINDS, ...folds(2, 3, 4, 5, 6, 7), P(8, "preflop", "raise", 6), ...folds(0), P(1, "preflop", "call", 6)],
      ...NINE,
    };
    expect(analyze(flop).inPosition).toBe(true);
    expect(analyze({ ...flop, heroSeat: 1 }).inPosition).toBe(false);
  });
});

describe("preflop by position", () => {
  it("folds K-10 offsuit under the gun but raises it on the button", () => {
    const utg = analyze(preflop("Kd Tc", 2, BLINDS, 2, 3));
    expect(utg.advice.action).toBe("fold");
    // Opening ranges are scaled ×1.25 (tuned on real-like players): under the gun plays the top 15%.
    expect(utg.advice.reason).toMatch(/^Your hand beats (\d+)% of hands · too weak with 8 still to act$/);
    expect(Number(utg.advice.reason.match(/beats (\d+)%/)![1])).toBeLessThan(85);

    const btn = analyze(preflop("Kd Tc", 8, [...BLINDS, ...folds(2, 3, 4, 5, 6, 7)], 2, 3));
    expect(btn.advice.action).toBe("raise");
    expect(btn.advice.sizeTo).toBe(5); // raise to 2.5 big blinds
  });

  it("defends the big blind wider against a late raise than an early one", () => {
    const vsButton = [...BLINDS, ...folds(2, 3, 4, 5, 6, 7), P(8, "preflop", "raise", 5), ...folds(0)];
    const vsUtg = [...BLINDS, P(2, "preflop", "raise", 5), ...folds(3, 4, 5, 6, 7, 8, 0)];
    // Position rules of the base engine (the learned layer may add its own adjustments on top).
    expect(analyze(preflop("Kd 8c", 1, vsButton, 3, 6), BASE).advice.action).toBe("call");
    expect(analyze(preflop("Kd 8c", 1, vsUtg, 3, 6), BASE).advice.action).toBe("fold");
  });

  it("re-raises aces, folds weak hands to a re-raise", () => {
    const opened = [...BLINDS, P(2, "preflop", "raise", 5), ...folds(3, 4, 5, 6, 7), P(8, "preflop", "raise", 15)];
    expect(analyze(preflop("As Ah", 0, [...opened], 14, 22), BASE).advice.action).toBe("raise");
    expect(analyze(preflop("Jd 9d", 0, [...opened], 14, 22), BASE).advice.action).toBe("fold");
  });

  it("keeps the learned layer sane: never folds aces, never shoves a weak hand into a re-raise", () => {
    const opened = [...BLINDS, P(2, "preflop", "raise", 5), ...folds(3, 4, 5, 6, 7), P(8, "preflop", "raise", 15)];
    expect(["raise", "call"]).toContain(analyze(preflop("As Ah", 0, [...opened], 14, 22)).advice.action);
    const weak = analyze(preflop("7d 2c", 0, [...opened], 14, 22)).advice;
    expect(weak.action).toBe("fold");
  });

  it("checks a weak hand in the big blind after limps", () => {
    const limped = [...BLINDS, P(2, "preflop", "call", 2), ...folds(3, 4, 5, 6, 7, 8), P(0, "preflop", "call", 2)];
    const r = analyze(preflop("8d 3c", 1, limped, 0, 6));
    expect(r.advice.action).toBe("check");
  });
});

describe("bet size", () => {
  const board = h("Kh 9d 4c 2s 7h");
  const read = (size: number): OpponentRead => ({
    seat: 3,
    preflopTop: 1,
    excludeTop: 0,
    preflopLabel: "",
    streets: [{ street: "river", action: "bet", size }],
  });

  it("a big river bet is more polarized than a small one", () => {
    // Share of medium hands (one pair that isn't top pair) in each range.
    const share = (r: ReturnType<typeof buildRange>) => {
      let medium = 0;
      for (let i = 0; i < r!.cum.length; i++) {
        const w = i === 0 ? r!.cum[0] : r!.cum[i] - r!.cum[i - 1];
        const ranks = [r!.c1[i] >> 2, r!.c2[i] >> 2];
        if (ranks.includes(7) && !ranks.includes(11)) medium += w; // paired the 9, no king
      }
      return medium / r!.total;
    };
    expect(share(buildRange(read(1.2), board, []))).toBeLessThan(share(buildRange(read(0.3), board, [])));
  });
});

describe("expected-value decisions", () => {
  const checkedDown: HistoryEntry[] = [
    ...BLINDS,
    P(8, "preflop", "raise", 5),
    ...folds(0),
    P(1, "preflop", "call", 5),
    P(1, "flop", "check", 0),
    P(8, "flop", "check", 0),
    P(1, "turn", "check", 0),
    P(8, "turn", "check", 0),
    P(1, "river", "check", 0),
  ];
  const river = (hero: string): AnalyzeRequest => ({
    hero: h(hero),
    board: h("Kd 9s 4c 2h Jd"),
    opponents: 1,
    pot: 11,
    toCall: 0,
    heroStack: 195,
    heroSeat: 8,
    history: checkedDown,
    buttonSeat: 8,
    liveSeats: [0, 1, 8],
  });

  it("bluffs with nothing when the opponent has shown weakness", () => {
    const r = analyze(river("7h 6h"), BASE); // the expected-value engine's own reasoning
    expect(r.advice.action).toBe("bet");
    expect(r.advice.kind).toBe("bluff");
    expect(r.advice.foldChance!).toBeGreaterThan(r.advice.breakEvenFold!);
    expect(r.advice.reason).toMatch(/^Based on their bets · bluff · they fold about \d+% · works above \d+%$/);
  });

  it("bets for value with a strong hand", () => {
    const r = analyze(river("Kh Ks"));
    expect(r.advice.action).toBe("bet");
    expect(r.advice.kind).toBe("value");
  });

  it("lists each option's average result, best first", () => {
    const r = analyze(river("Kh Ks"));
    expect(r.options.map((o) => o.action)).toContain("check");
    for (let i = 1; i < r.options.length; i++) expect(r.options[i - 1].ev).toBeGreaterThanOrEqual(r.options[i].ev);
  });

  it("folds nothing to a big river raise", () => {
    const facing: AnalyzeRequest = {
      ...river("7h 6h"),
      history: [...checkedDown.slice(0, -1), P(1, "river", "bet", 15)],
      pot: 26,
      toCall: 15,
    };
    expect(analyze(facing).advice.action).toBe("fold");
  });

  it("semi-bluffs or value-bets a big draw", () => {
    const r = analyze({
      hero: h("Ah Qh"),
      board: h("Kh 7h 2c"),
      opponents: 1,
      pot: 11,
      toCall: 0,
      heroStack: 195,
      heroSeat: 8,
      history: checkedDown.slice(0, 7).concat(P(1, "flop", "check", 0)).slice(0, 7),
      buttonSeat: 8,
      liveSeats: [0, 1, 8],
    });
    expect(r.advice.action).toBe("bet");
    expect(["semi-bluff", "value"]).toContain(r.advice.kind);
  });
});

describe("precision", () => {
  it("exact heads-up equity matches a big simulation", () => {
    const exact = exactEquityHeadsUp(h("Ah Kd"), h("Kc 9s 4h 2d"), null);
    const mc = calculateEquity(h("Ah Kd"), h("Kc 9s 4h 2d"), 1, { iterations: 40000, timeBudgetMs: 10000 });
    expect(exact.exact).toBe(true);
    expect(exact.margin).toBe(0);
    expect(Math.abs(exact.equity - mc.equity)).toBeLessThan(0.015);
  });

  it("exact equity respects a weighted range", () => {
    const strong = buildRange(
      { seat: 3, preflopTop: 0.05, excludeTop: 0, preflopLabel: "", streets: [] },
      h("Kc 9s 4h 2d 7c"),
      h("Ah Kd"),
    );
    expect(exactEquityHeadsUp(h("Ah Kd"), h("Kc 9s 4h 2d 7c"), strong).equity).toBeLessThan(
      exactEquityHeadsUp(h("Ah Kd"), h("Kc 9s 4h 2d 7c"), null).equity,
    );
  });

  it("reports a small margin for simulations and marks exact results", () => {
    const mc = calculateEquity(h("Ah Kd"), [], 3, { iterations: 30000, timeBudgetMs: 10000 });
    expect(mc.margin).toBeGreaterThan(0.002);
    expect(mc.margin).toBeLessThan(0.01);
    const turn = analyze({ hero: h("Ah Kd"), board: h("Kc 9s 4h 2d"), opponents: 1, pot: 20, toCall: 0, heroStack: 100 });
    expect(turn.exact).toBe(true);
    expect(turn.equityMargin).toBe(0);
  });
});

describe("player tendencies", () => {
  it("shrinks small samples toward a typical player", () => {
    expect(styleMultipliers(undefined)).toEqual({ vpip: 1, pfr: 1 });
    const fewHands = styleMultipliers({ seat: 3, hands: 5, vpip: 5, pfr: 5 });
    const manyHands = styleMultipliers({ seat: 3, hands: 200, vpip: 120, pfr: 80 });
    expect(fewHands.vpip).toBeLessThan(1.8);
    expect(manyHands.vpip).toBeGreaterThan(2.2);
    expect(manyHands.pfr).toBeGreaterThan(2.2);
  });

  it("widens a loose raiser's range", () => {
    const history = [...BLINDS, P(2, "preflop", "raise", 5)];
    const base = { hero: h("Ad Qc"), board: [], opponents: 8, pot: 8, toCall: 5, heroStack: 200, heroSeat: 5, history, ...NINE };
    const tight = analyze(base).reads.find((r) => r.seat === 2)!;
    const loose = analyze({ ...base, playerStats: [{ seat: 2, hands: 150, vpip: 90, pfr: 70 }] }).reads.find(
      (r) => r.seat === 2,
    )!;
    expect(loose.rangeShare).toBeGreaterThan(tight.rangeShare * 1.8);
  });
});

describe("validation of table fields", () => {
  const base = { hero: ["Ah", "Kd"], board: [], opponents: 1, pot: 3, toCall: 2, heroStack: 100 };
  it("checks seats and stats", () => {
    expect(validateRequest({ ...base, buttonSeat: 3 })).toBe("liveSeats must list 2-10 seats (0-9)");
    expect(validateRequest({ ...base, buttonSeat: 3, liveSeats: [1, 2] })).toBe("liveSeats must include buttonSeat");
    expect(validateRequest({ ...base, playerStats: [{ seat: 1, hands: 5, vpip: 6, pfr: 1 }] })).toBe(
      "playerStats must have pfr ≤ vpip ≤ hands",
    );
    expect(typeof validateRequest({ ...base, buttonSeat: 3, liveSeats: [1, 3], playerStats: [] })).toBe("object");
  });
});

describe("learned decision model", () => {
  // A tiny hand-made regression model: big gain for the "large" move (action id 4), nothing otherwise.
  const json = {
    kind: "gbdt-regression",
    numClass: 1,
    features: [],
    trees: [{ f: [24, -1, 24, -1, -1], t: [3.5, 0, 4.5, 0, 0], l: [1, -1, 3, -1, -1], r: [2, -1, 4, -1, -1], v: [0, 0, 0, 5, 0] }],
  };
  const flop: AnalyzeRequest = {
    hero: h("Ah Kd"),
    board: h("2c 7d 9s"),
    opponents: 1,
    pot: 13,
    toCall: 0,
    heroStack: 194,
    heroSeat: 8,
    history: [...BLINDS, ...folds(2, 3, 4, 5, 6, 7), P(8, "preflop", "raise", 5), ...folds(0), P(1, "preflop", "call", 5), P(1, "flop", "check", 0)],
    ...NINE,
  };

  it("overrides the advice only when its predicted gain is clear, and explains it in a phrase", async () => {
    const { setDecisionModel } = await import("./learned");
    setDecisionModel(json);
    try {
      const r = analyze(flop);
      expect(r.decision?.learned).toBe(true);
      expect(r.decision!.moves[r.decision!.chosen].id).toBe(4);
      expect(r.advice.action).toBe("bet");
      expect(r.advice.reason).toMatch(/· (betting|raising|going all-in|a (bigger|smaller) (bet|raise)) beats (folding|checking|calling|a (bigger|smaller) one) by [\d.]+ big blinds?$/);
      expect(r.advice.reason.length).toBeLessThanOrEqual(64);
      expect(analyze(flop, { noLearned: true }).decision?.learned ?? false).toBe(false);
    } finally {
      setDecisionModel(null);
    }
  });

  it("leaves the advice alone without a model", () => {
    expect(analyze(flop).decision?.learned ?? false).toBe(false);
  });

  it("never lets the learned layer turn a deep-stacked preflop move into an all-in", async () => {
    const { setDecisionModel } = await import("./learned");
    // A stub model that always prefers all-in (action id 5) by 5 big blinds.
    const prefersShove = {
      kind: "gbdt-regression",
      numClass: 1,
      features: [],
      trees: [{ f: [24, -1, -1], t: [4.5, 0, 0], l: [1, -1, -1], r: [2, -1, -1], v: [0, 0, 5] }],
    };
    setDecisionModel(prefersShove);
    try {
      const deep = preflop("As Ah", 2, [...BLINDS], 2, 3); // 100 big blinds
      expect(analyze(deep).advice.label).not.toBe("All-in");
      expect(analyze(deep).decision?.learned ?? false).toBe(false);
      const short = { ...deep, heroStack: 36 }; // 18 big blinds: shoving is a normal play
      expect(analyze(short).advice.label).toBe("All-in");
    } finally {
      setDecisionModel(null);
    }
  });

  it("never lets the learned layer turn a bluff into an all-in many times the pot", async () => {
    const { setDecisionModel } = await import("./learned");
    const prefersShove = {
      kind: "gbdt-regression",
      numClass: 1,
      features: [],
      trees: [{ f: [24, -1, -1], t: [4.5, 0, 0], l: [1, -1, -1], r: [2, -1, -1], v: [0, 0, 5] }],
    };
    const river = (hero: string): AnalyzeRequest => ({
      hero: h(hero),
      board: h("Kd 9s 4c 2h Jd"),
      opponents: 1,
      pot: 11,
      toCall: 0,
      heroStack: 195,
      heroSeat: 8,
      history: [...BLINDS, ...folds(2, 3, 4, 5, 6, 7), P(8, "preflop", "raise", 5), ...folds(0), P(1, "preflop", "call", 5), P(1, "flop", "check", 0), P(8, "flop", "check", 0), P(1, "turn", "check", 0), P(8, "turn", "check", 0), P(1, "river", "check", 0)],
      buttonSeat: 8,
      liveSeats: [0, 1, 8],
    });
    setDecisionModel(prefersShove);
    try {
      expect(analyze(river("7h 6h")).advice.label).not.toBe("All-in"); // nothing: no 18× pot bluff
      expect(analyze(river("Kh Ks")).advice.label).toBe("All-in"); // a set may still shove for value
    } finally {
      setDecisionModel(null);
    }
  });

  // TEMPORARY: remove with the wet-board guard in analyze.ts.
  it("keeps the engine's raise on a wet board before the river instead of a learned slow-play", async () => {
    const { setDecisionModel } = await import("./learned");
    const { setWetBoardGuard } = await import("./analyze");
    // A stub model that always prefers check/call (action id 1) by 5 big blinds.
    const prefersCall = {
      kind: "gbdt-regression",
      numClass: 1,
      features: [],
      trees: [{ f: [24, 24, -1, -1, -1], t: [1.5, 0.5, 0, 0, 0], l: [1, 2, -1, -1, -1], r: [4, 3, -1, -1, -1], v: [0, 0, 0, 5, 0] }],
    };
    const turn = (board: string): AnalyzeRequest => ({
      hero: h("4s 4c"),
      board: h(board),
      opponents: 1,
      pot: 75,
      toCall: 48,
      heroStack: 152,
      heroSeat: 8,
      history: [
        ...BLINDS,
        ...folds(2, 3, 4, 5, 6, 7),
        P(8, "preflop", "raise", 5),
        ...folds(0),
        P(1, "preflop", "call", 5),
        P(1, "flop", "check", 0),
        P(8, "flop", "bet", 8),
        P(1, "flop", "call", 8),
        P(1, "turn", "bet", 48),
      ],
      ...NINE,
    });
    setDecisionModel(prefersCall);
    try {
      const wet = turn("Qd 9h 4h 2c"); // two hearts: a flush draw is out there
      expect(analyze(wet, BASE).advice.action).toBe("raise");
      expect(analyze(wet).advice.action).toBe("raise");
      expect(analyze(wet).decision?.learned ?? false).toBe(false);
      setWetBoardGuard(false);
      expect(analyze(wet).advice.action).toBe("call");
      setWetBoardGuard(true);
      // A dry board (no two of a suit, no straight draw): the learned call still applies.
      const dry = turn("Kd 8s 4h 2c");
      expect(analyze(dry).advice.action).toBe("call");
    } finally {
      setWetBoardGuard(true);
      setDecisionModel(null);
    }
  });
});

describe("players who never fold (fold tracking)", () => {
  // Hero raised on the button, the big blind called, hero bet the flop and was called,
  // then it checked through to the river.
  const river = (hero: string, stats: AnalyzeRequest["playerStats"]): AnalyzeRequest => ({
    hero: h(hero),
    board: h("Kd 7c 2h 4s 9d"),
    opponents: 1,
    pot: 19,
    toCall: 0,
    heroStack: 188,
    heroSeat: 8,
    history: [
      ...BLINDS,
      ...folds(2, 3, 4, 5, 6, 7),
      P(8, "preflop", "raise", 5),
      ...folds(0),
      P(1, "preflop", "call", 5),
      P(1, "flop", "check", 0),
      P(8, "flop", "bet", 7),
      P(1, "flop", "call", 7),
      P(1, "turn", "check", 0),
      P(8, "turn", "check", 0),
      P(1, "river", "check", 0),
    ],
    playerStats: stats,
    ...NINE,
  });
  const noRecord = [{ seat: 1, hands: 80, vpip: 24, pfr: 6, postBets: 8, postCalls: 30 }];
  const neverFolds = [{ ...noRecord[0], postFaced: 40, postFolds: 3 }];

  it("stops bluffing a player who has almost never folded to a bet", () => {
    const vsUnknown = analyze(river("6h 5h", noRecord), BASE).advice;
    expect(vsUnknown.action).toBe("bet");
    expect(vsUnknown.kind).toBe("bluff");
    expect(analyze(river("6h 5h", neverFolds), BASE).advice.action).toBe("check");
  });

  it("still bets strong hands for value, and drops bets that relied on folds", () => {
    // Top pair, top kicker: a value bet either way.
    expect(analyze(river("As Ks", noRecord), BASE).advice.action).toBe("bet");
    expect(analyze(river("As Ks", neverFolds), BASE).advice.action).toBe("bet");
    // A missed draw with a jack high bluffs an unknown player, not a station.
    expect(analyze(river("Js Ts", noRecord), BASE).advice.kind).toBe("bluff");
    expect(analyze(river("Js Ts", neverFolds), BASE).advice.action).toBe("check");
  });

  it("rejects fold counts larger than the bets faced", () => {
    const bad = { ...river("3d 3c", [{ ...noRecord[0], postFaced: 3, postFolds: 5 }]) };
    expect(typeof validateRequest(bad)).toBe("string");
    expect(typeof validateRequest(river("3d 3c", neverFolds))).toBe("object");
  });

  it("offers the bigger value size only with a strong hand against a player who never folds", () => {
    setStrategy({ stationBetSizes: [1.5] });
    try {
      const big = Math.round(1.5 * 19);
      const sizes = (hero: string, stats: AnalyzeRequest["playerStats"]) =>
        (analyze(river(hero, stats), BASE).options ?? []).filter((o) => o.action === "bet").map((o) => o.amount);
      // A set of kings against a station: the 1.5x pot bet is on the table.
      expect(sizes("Kh Ks", neverFolds)).toContain(big);
      // Same hand against an unknown player, or a weak hand against the station: never.
      expect(sizes("Kh Ks", noRecord)).not.toContain(big);
      expect(sizes("6h 5h", neverFolds)).not.toContain(big);
    } finally {
      setStrategy(null);
    }
  });
});
