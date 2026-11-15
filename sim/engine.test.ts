import { describe, expect, it } from "vitest";
import { cardToInt } from "../src/lib/poker/cards";
import { scanHistory } from "../src/lib/poker/ranges";
import { BotPolicy, handStrength, makePersona, POP_A, POP_B } from "./bots";
import { playHand, type DecisionView, type Move, type Policy } from "./engine";
import { Rng } from "./rng";
import { BB, makeTable, SB, streams } from "./table";

function botHand(seed: number, pop = POP_A) {
  const spec = makeTable(seed, pop);
  const rng = streams(spec.seed);
  const policies: Record<number, Policy> = {};
  for (const s of spec.seats) policies[s] = new BotPolicy(spec.personas[s], rng.bot(s));
  return { spec, result: playHand({ seats: spec.seats, button: spec.button, stacks: spec.stacks, policies, sb: SB, bb: BB, deckRng: rng.deck }) };
}

/** A scripted player: plays a fixed list of moves, then checks/calls. */
class Script implements Policy {
  views: DecisionView[] = [];
  constructor(private moves: Move[]) {}
  decide(v: DecisionView): Move {
    this.views.push(v);
    return this.moves.shift() ?? { type: "call" };
  }
}

describe("simulator engine", () => {
  it("never creates or loses chips over thousands of hands", () => {
    for (let i = 0; i < 3000; i++) {
      const { result } = botHand(7_000_000 + i, i % 2 ? POP_A : POP_B);
      expect(Object.values(result.net).reduce((a, b) => a + b, 0)).toBe(0);
    }
  });

  it("replays a seed exactly", () => {
    expect(botHand(42).result).toEqual(botHand(42).result);
  });

  it("posts blinds and acts in the right order", () => {
    const scripts = [new Script([]), new Script([]), new Script([{ type: "fold" }]), new Script([{ type: "fold" }])];
    const r = playHand({
      seats: [0, 1, 2, 3],
      button: 3,
      stacks: { 0: 200, 1: 200, 2: 200, 3: 200 },
      policies: Object.fromEntries(scripts.map((p, i) => [i, p])),
      sb: SB,
      bb: BB,
      deckRng: new Rng(1),
    });
    // Button 3 → small blind 0, big blind 1, first to act 2.
    expect(r.history.slice(0, 4).map((e) => `${e.seat}:${e.type}:${e.to}`)).toEqual(["0:post:1", "1:post:2", "2:fold:0", "3:fold:0"]);
    expect(scripts[1].views[0].toCall).toBe(0); // big blind gets the option
  });

  it("returns an uncalled bet and splits side pots correctly", () => {
    // Button 2 → small blind 0, big blind 1; seat 2 acts first preflop.
    // Seat 2 calls 2, seat 0 shoves 20, seat 1 calls, seat 2 calls 20.
    // On the flop seat 1 bets 100 (seat 0 is all-in) and seat 2 folds.
    const p0 = new Script([{ type: "raise", to: 20 }]);
    const p1 = new Script([{ type: "call" }, { type: "raise", to: 100 }]);
    const p2 = new Script([{ type: "call" }, { type: "call" }, { type: "fold" }]);
    const r = playHand({
      seats: [0, 1, 2],
      button: 2,
      stacks: { 0: 20, 1: 300, 2: 300 },
      policies: { 0: p0, 1: p1, 2: p2 },
      sb: SB,
      bb: BB,
      deckRng: new Rng(9),
    });
    expect(Object.values(r.net).reduce((a, b) => a + b, 0)).toBe(0);
    // Seat 2 put in 20 preflop and nothing more; seat 1's uncalled 100 came back,
    // so seats 0 and 1 played for the 60-chip main pot only.
    expect(r.net[2]).toBe(-20);
    expect([40, 10, -20]).toContain(r.net[1]);
    expect([40, 10, -20]).toContain(r.net[0]);
  });

  it("writes logs the live app can read", () => {
    const { spec, result } = botHand(123);
    const scan = scanHistory(result.history, -1, { buttonSeat: spec.button, liveSeats: spec.seats });
    for (const read of scan.all) {
      for (const d of read.decisions ?? []) expect(d.context).toMatch(/^(flop|turn|river)\|(open|facing[0-3])\|(hu|mw)\|[AC][io]$/);
    }
  });
});

describe("simulated players", () => {
  it("draw fresh personalities with random bluffing, often none", () => {
    const rng = new Rng(5);
    const ps = Array.from({ length: 2000 }, () => makePersona(rng, POP_A));
    const none = ps.filter((p) => p.bluff === 0).length / ps.length;
    expect(none).toBeGreaterThan(0.25);
    expect(none).toBeLessThan(0.35);
    expect(new Set(ps.map((p) => p.type)).size).toBe(9); // 8 types + fully random players
  });

  it("measures hand strength sensibly", () => {
    const hs = (hole: string, board: string) =>
      handStrength([cardToInt(hole.slice(0, 2)), cardToInt(hole.slice(3))], board.split(" ").map(cardToInt));
    expect(hs("Ah Ad", "Ac 7d 2s")).toBeGreaterThan(0.98);
    expect(hs("7h 2d", "Ac Kd Qs")).toBeLessThan(0.15);
  });
});

describe("card facts for language-model players", () => {
  it("spells out suited, offsuit and pairs, and what the hand is on the board", async () => {
    const { cardToInt } = await import("../src/lib/poker/cards");
    const { boardFacts, holeFacts } = await import("./cardfacts");
    const c = (s: string) => s.split(" ").map((x) => cardToInt(x as never));
    expect(holeFacts(c("Jc 7c") as [number, number])).toBe("J♣ 7♣ (suited: both clubs)");
    expect(holeFacts(c("Ah Kd") as [number, number])).toBe("A♥ K♦ (offsuit: different suits)");
    expect(holeFacts(c("4s 4c") as [number, number])).toBe("4♠ 4♣ (a pair of fours)");
    expect(boardFacts(c("Ah Kd") as [number, number], c("Ac 7s 2h"))[0]).toBe("What you have: Pair of Aces (top pair).");
    // A pair on the board is not the player's own pair.
    expect(boardFacts(c("Th Kh") as [number, number], c("Ac As 3s"))[0]).toContain("all on the board");
    expect(boardFacts(c("8h 9h") as [number, number], c("Th Jd 2h")).join(" ")).toContain("a flush draw and a straight draw");
  });
});
