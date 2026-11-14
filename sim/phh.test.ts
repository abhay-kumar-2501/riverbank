import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intToCard } from "../src/lib/poker/cards";
import { readHands } from "./phh";
import { computeStats } from "./stats";

// Pluribus hand 35 from the PHH dataset (MIT licence), 50/100 blinds.
const PLURIBUS_35 = `variant = 'NT'
ante_trimming_status = true
antes = [0, 0, 0, 0, 0, 0]
blinds_or_straddles = [50, 100, 0, 0, 0, 0]
min_bet = 100
starting_stacks = [10000, 10000, 10000, 10000, 10000, 10000]
actions = ['d dh p1 AsKd', 'd dh p2 5sJs', 'd dh p3 4sTd', 'd dh p4 5cQs', 'd dh p5 Ks7h', 'd dh p6 7s8h', 'p3 f', 'p4 f', 'p5 f', 'p6 f', 'p1 cbr 250', 'p2 cc', 'd db Jh3c4d', 'p1 cbr 250', 'p2 cc', 'd db Qc', 'p1 cc', 'p2 cc', 'd db Kc', 'p1 cbr 750', 'p2 cc', 'p1 sm AsKd', 'p2 sm']
hand = 35
players = ['Pluribus', 'Eddie', 'MrBrown', 'MrBlue', 'Bill', 'MrPink']
finishing_stacks = [11250, 8750, 10000, 10000, 10000, 10000]
`;

describe("PHH hand histories", () => {
  const dir = mkdtempSync(join(tmpdir(), "phh-"));
  const file = join(dir, "35.phh");
  writeFileSync(file, PLURIBUS_35);
  const [hand] = readHands(file);

  it("converts seats, blinds and stacks (big blind = 2)", () => {
    expect(hand.seats).toEqual([0, 1, 2, 3, 4, 5]);
    expect(hand.button).toBe(5);
    expect(hand.stacks[0]).toBe(200);
    expect(hand.history.slice(0, 2)).toEqual([
      { seat: 0, street: "preflop", type: "post", to: 1 },
      { seat: 1, street: "preflop", type: "post", to: 2 },
    ]);
  });

  it("converts actions into the app's log", () => {
    const pre = hand.history.filter((e) => e.street === "preflop").map((e) => `${e.seat}:${e.type}:${e.to}`);
    expect(pre).toEqual(["0:post:1", "1:post:2", "2:fold:0", "3:fold:0", "4:fold:0", "5:fold:0", "0:raise:5", "1:call:5"]);
    const flop = hand.history.filter((e) => e.street === "flop").map((e) => `${e.seat}:${e.type}:${e.to}`);
    expect(flop).toEqual(["0:bet:5", "1:call:5"]);
    const turn = hand.history.filter((e) => e.street === "turn").map((e) => e.type);
    expect(turn).toEqual(["check", "check"]);
  });

  it("keeps every revealed card and the board", () => {
    expect(hand.holes[0].map(intToCard)).toEqual(["As", "Kd"]);
    expect(hand.holes[4].map(intToCard)).toEqual(["Ks", "7h"]);
    expect(hand.board.map(intToCard)).toEqual(["Jh", "3c", "4d", "Qc", "Kc"]);
    expect(hand.players[0]).toBe("Pluribus");
  });

  it("feeds the population statistics", () => {
    const s = computeStats([hand], 1);
    expect(s.vpip).toBeCloseTo(2 / 6);
    expect(s.pfr).toBeCloseTo(1 / 6);
    expect(s.cbet).toBe(1);
  });
});
