import { describe, expect, it } from "vitest";
import { adviseAction, analyze, validateRequest, type AnalyzeRequest } from "./analyze";
import { calculateEquity } from "./equity";
import { CATEGORY_NAMES, categoryOf, describeHand, evaluate } from "./evaluator";
import { findOuts } from "./outs";
import { POST } from "@/app/api/analyze/route";

const h = (s: string) => s.split(" ");

describe("evaluator", () => {
  const cases: [string, string][] = [
    ["As Ks Qs Js Ts 2d 3c", "Straight flush"],
    ["9h 9d 9s 9c Kd 2c 3s", "Four of a kind"],
    ["Kh Kd Ks 7c 7d 2s 3h", "Full house"],
    ["2h 7h 9h Jh Kh Ad Ac", "Flush"],
    ["5d 6c 7h 8s 9d Kc Kh", "Straight"],
    ["Ah 2d 3c 4s 5h 9c Kd", "Straight"],
    ["Qh Qd Qs 8c 5d 2s 3h", "Three of a kind"],
    ["Jh Jd 4s 4c 9d 2s 3h", "Two pair"],
    ["Th Td 4s 8c 9d 2s 3h", "Pair"],
    ["Ah Kd 4s 8c 9d 2s 3h", "High card"],
  ];
  it.each(cases)("%s is %s", (cards, name) => {
    expect(CATEGORY_NAMES[categoryOf(evaluate(h(cards)))]).toBe(name);
  });

  it("orders hands across categories", () => {
    const scores = cases.map(([c]) => evaluate(h(c)));
    for (let i = 1; i < scores.length; i++) expect(scores[i - 1]).toBeGreaterThan(scores[i]);
  });

  it("compares kickers and edge cases", () => {
    expect(evaluate(h("Ah Ad Kc 7s 5d 3c 2h"))).toBeGreaterThan(evaluate(h("Ah Ad Qc 7s 5d 3c 2h")));
    expect(evaluate(h("6h 2d 3c 4s 5h Kc Kd"))).toBeGreaterThan(evaluate(h("Ah 2d 3c 4s 5c Kc 9d")));
    // Three pairs: best two pairs plus the highest remaining card.
    expect(describeHand(h("Kh Kd 7s 7c 3d 3h 2s"))).toBe("Two pair, Kings and Sevens");
    // Both play K-K-7-7 with a 3 kicker.
    expect(evaluate(h("Kh Kd 7s 7c 3d 3h 2s"))).toBe(evaluate(h("Kh Kd 7s 7c 3d 2h 2s")));
    expect(evaluate(h("Kh Kd 7s 7c 4d 3h 3s"))).toBeGreaterThan(evaluate(h("Kh Kd 7s 7c 3d 2h 2s")));
    // Two trips make a full house with the higher trips.
    expect(describeHand(h("Kh Kd Ks 7c 7d 7s 2h"))).toBe("Full house, Kings full of Sevens");
    expect(describeHand(h("As Ks Qs Js Ts"))).toBe("Royal flush");
    // Board plays: split pot.
    expect(evaluate(h("2c 3d As Ks Qs Js Ts"))).toBe(evaluate(h("4c 5d As Ks Qs Js Ts")));
  });

  it("describes partial hands", () => {
    expect(describeHand(h("Ah Ad"))).toBe("Pair of Aces");
    expect(describeHand(h("Ah Kd"))).toBe("Ace high");
  });
});

describe("equity", () => {
  it("AA vs one random hand is about 85%", () => {
    const r = calculateEquity(h("Ah Ad"), [], 1, { iterations: 40000, timeBudgetMs: 5000 });
    expect(r.equity).toBeGreaterThan(0.83);
    expect(r.equity).toBeLessThan(0.87);
  });

  it("72o vs one random hand is about 35%", () => {
    const r = calculateEquity(h("7h 2d"), [], 1, { iterations: 40000, timeBudgetMs: 5000 });
    expect(r.equity).toBeGreaterThan(0.33);
    expect(r.equity).toBeLessThan(0.37);
  });

  it("the nuts on the river always wins", () => {
    const r = calculateEquity(h("Ah Kh"), h("Qh Jh Th 2c 3d"), 3, { iterations: 5000 });
    expect(r.equity).toBe(1);
  });

  it("finishing-hand odds add up to 1", () => {
    const r = calculateEquity(h("8s 9s"), h("Ts Js 2d"), 2, { iterations: 5000 });
    expect(r.finalHandOdds.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });

  it("rejects duplicate cards", () => {
    expect(() => calculateEquity(h("Ah Ah"), [], 1)).toThrow();
  });
});

describe("outs", () => {
  it("counts a flush draw as 9 outs", () => {
    const r = findOuts(h("Ah Kh"), h("2h 7h Qc"))!;
    const flush = r.groups.find((g) => g.label === "Flush")!;
    expect(flush.cards).toHaveLength(9);
    expect(r.byRiver).toBeGreaterThan(0.45); // 9 flush outs + pair outs
  });

  it("counts an open-ended straight draw as 8 outs", () => {
    const r = findOuts(h("8c 9d"), h("Th Js 2c"))!;
    expect(r.groups.find((g) => g.label === "Straight")!.cards).toHaveLength(8);
  });

  it("ignores cards that only improve the board", () => {
    // Hero holds AK, board 7-7-2: another 2 makes two pair on the board for everyone.
    const r = findOuts(h("Ah Kd"), h("7c 7d 2s"))!;
    expect(r.groups.flatMap((g) => g.cards)).not.toContain("2h");
  });

  it("returns null preflop and on the river", () => {
    expect(findOuts(h("Ah Kd"), [])).toBeNull();
    expect(findOuts(h("Ah Kd"), h("2c 3d 4h 5s 9c"))).toBeNull();
  });
});

describe("advice", () => {
  const base: AnalyzeRequest = { hero: h("Ah Ad"), board: [], opponents: 1, pot: 100, toCall: 0, heroStack: 1000 };

  it("calls when equity beats pot odds", () => {
    // Need 50/(150+50) = 25%.
    expect(adviseAction(0.4, { ...base, pot: 150, toCall: 50 }, "flop").action).toBe("call");
  });
  it("folds when equity is short of pot odds", () => {
    expect(adviseAction(0.1, { ...base, pot: 150, toCall: 50 }, "river").action).toBe("fold");
  });
  it("raises with a big edge", () => {
    expect(adviseAction(0.85, { ...base, pot: 150, toCall: 50 }, "flop").action).toBe("raise");
  });
  it("bets or checks when not facing a bet", () => {
    expect(adviseAction(0.85, base, "flop").action).toBe("bet");
    expect(adviseAction(0.3, base, "flop").action).toBe("check");
  });
  it("uses the all-in amount when the call is bigger than the stack", () => {
    // Facing 500 with 100 left: effective call 100 into 600 → need ~14%.
    expect(adviseAction(0.2, { ...base, pot: 600, toCall: 500, heroStack: 100 }, "turn").action).toBe("call");
  });
});

describe("advice: sizing and preflop", () => {
  const base: AnalyzeRequest = { hero: h("Ah Kh"), board: [], opponents: 8, pot: 3, toCall: 2, heroStack: 200 };

  it("caps a bet at the stack and calls it all-in", () => {
    // Multiway flop, pot 624, only 122 behind: 2/3 pot would be ~412.
    const a = adviseAction(0.5, { ...base, board: h("2c 7d 9s"), opponents: 3, pot: 624, toCall: 0, heroStack: 122 }, "flop");
    expect(a.action).toBe("bet");
    expect(a.label).toBe("All-in");
    expect(a.sizeTo).toBe(122);
  });

  it("caps a raise at the stack", () => {
    const a = adviseAction(0.9, { ...base, board: h("2c 7d 9s"), opponents: 1, pot: 100, toCall: 50, heroStack: 80 }, "flop");
    expect(a.action).toBe("raise");
    expect(a.label).toBe("All-in");
    expect(a.sizeTo).toBe(80);
  });

  it("keeps a normal bet size when the stack is deep", () => {
    const a = adviseAction(0.5, { ...base, board: h("2c 7d 9s"), opponents: 3, pot: 60, toCall: 0, heroStack: 500 }, "flop");
    expect(a.label).toBe("Bet");
    expect(a.sizeTo).toBe(40);
  });

  it("raises AKs 9-handed facing just the big blind", () => {
    expect(adviseAction(0.227, base, "preflop").action).toBe("raise");
    expect(analyze(base).advice.action).toBe("raise");
  });

  it("raises AKs when folded to it against 7 opponents", () => {
    expect(adviseAction(0.25, { ...base, opponents: 7 }, "preflop").action).toBe("raise");
  });

  it("folds 72o 9-handed", () => {
    expect(analyze({ ...base, hero: h("7h 2d") }).advice.action).toBe("fold");
  });

  it("uses pot odds for a big preflop call", () => {
    // Facing an all-in for the whole stack heads-up: AA calls, 72o folds.
    const shove = { ...base, opponents: 1, pot: 203, toCall: 200, heroStack: 200 };
    expect(adviseAction(0.85, shove, "preflop").label).toBe("All-in");
    expect(adviseAction(0.35, shove, "preflop").action).toBe("fold");
  });
});

describe("analyze + API", () => {
  it("validates requests", () => {
    expect(validateRequest({ ...{ hero: ["Ah"], board: [], opponents: 1, pot: 0, toCall: 0, heroStack: 0 } })).toBeTypeOf("string");
    expect(validateRequest({ hero: ["Ah", "Kd"], board: ["2c"], opponents: 1, pot: 0, toCall: 0, heroStack: 0 })).toBeTypeOf("string");
    expect(validateRequest({ hero: ["Ah", "Kd"], board: ["Ah", "2c", "3c"], opponents: 1, pot: 0, toCall: 0, heroStack: 0 })).toBeTypeOf("string");
    expect(validateRequest({ hero: ["Ah", "Kd"], board: [], opponents: 0, pot: 0, toCall: 0, heroStack: 0 })).toBeTypeOf("string");
    expect(validateRequest({ hero: ["Ah", "Kd"], board: [], opponents: 2, pot: 3, toCall: 2, heroStack: 100 })).toBeTypeOf("object");
  });

  it("analyze returns a full response", () => {
    const r = analyze({ hero: h("Ah Kh"), board: h("2h 7h Qc"), opponents: 2, pot: 60, toCall: 20, heroStack: 400 });
    expect(r.handName).toBe("Ace high");
    expect(r.potOdds).toBeCloseTo(0.25);
    expect(r.outs?.total).toBeGreaterThanOrEqual(9);
    expect(r.equity).toBeGreaterThan(0.4);
    expect(r.fairShare).toBeCloseTo(1 / 3);
    expect(["call", "raise"]).toContain(r.advice.action);
  });

  it("POST /api/analyze answers 200 and 400", async () => {
    const ok = await POST(
      new Request("http://x/api/analyze", {
        method: "POST",
        body: JSON.stringify({ hero: ["Qs", "Qd"], board: [], opponents: 5, pot: 3, toCall: 2, heroStack: 200 }),
      }),
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.handName).toBe("Pair of Queens");
    expect(body.advice.action).toBeTypeOf("string");

    const bad = await POST(new Request("http://x/api/analyze", { method: "POST", body: "nope" }));
    expect(bad.status).toBe(400);
  });
});

describe("beginner-friendly wording", () => {
  const JARGON = /\b(equity|fair share|value|ranges?|implied|pot odds|ev|3-bet|4-bet|limp(ed)?)\b/i;
  const streets = ["preflop", "flop", "turn", "river"] as const;
  const boards = { preflop: [], flop: h("2c 7d 9s"), turn: h("2c 7d 9s Jh"), river: h("2c 7d 9s Jh 3c") };

  it("uses short labels and plain reasons in every kind of spot", () => {
    const seen = new Set<string>();
    for (const street of streets)
      for (const equity of [0.05, 0.2, 0.35, 0.5, 0.65, 0.9])
        for (const opponents of [1, 3, 8])
          for (const [pot, toCall, heroStack] of [[30, 0, 500], [30, 10, 500], [30, 10, 12], [100, 80, 120], [600, 0, 50]]) {
            const a = adviseAction(equity, { hero: h("Ah Kh"), board: boards[street], opponents, pot, toCall, heroStack }, street);
            expect(a.label.split(" ").length).toBeLessThanOrEqual(2);
            expect(["Raise", "Call", "Fold", "Check", "Bet", "All-in"]).toContain(a.label);
            expect(a.reason).not.toMatch(JARGON);
            expect(a.reason.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(2);
            seen.add(a.action);
          }
    expect([...seen].sort()).toEqual(["bet", "call", "check", "fold", "raise"]);
  });
});
