import { describe, expect, it } from "vitest";
import { formatMoney, parseMoney } from "../money";
import { checkCards, checkProposed } from "./validate";

const base = { hero: [] as string[], board: [] as string[], street: "preflop" as const, phase: "betting" as const };

describe("card sanity checks", () => {
  it("passes a normal hand", () => {
    expect(checkCards({ ...base, hero: ["As", "Kd"], board: ["2c", "7h", "9s"], street: "flop" })).toEqual([]);
  });
  it("flags a card in your hand and on the board", () => {
    const issues = checkCards({ ...base, hero: ["As", "Kd"], board: ["As", "7h", "9s"], street: "flop" });
    expect(issues[0]).toMatchObject({ level: "error", fix: "board" });
  });
  it("flags duplicates in your hand and on the board", () => {
    expect(checkCards({ ...base, hero: ["As", "As"] })[0].level).toBe("error");
    expect(checkCards({ ...base, board: ["7h", "7h", "2c"], street: "flop" })[0].level).toBe("error");
  });
  it("flags unreadable cards", () => {
    expect(checkCards({ ...base, hero: ["Zz", "Kd"] })[0]).toMatchObject({ level: "error", fix: "hero" });
  });
  it("flags a board that's ahead of the betting", () => {
    expect(checkCards({ ...base, board: ["2c", "7h", "9s"], street: "preflop" })[0].level).toBe("error");
  });
  it("warns about missing shared cards and a half-entered hand", () => {
    expect(checkCards({ ...base, board: ["2c"], street: "turn" })[0]).toMatchObject({ level: "warn", boardCount: 4 });
    expect(checkCards({ ...base, hero: ["As"] })[0].level).toBe("warn");
  });
  it("checks camera proposals", () => {
    expect(checkProposed(["As", "As"], [])).toMatch(/twice/);
    expect(checkProposed(["As"], ["As"])).toMatch(/already/);
    expect(checkProposed(["Xx"], [])).toMatch(/read/);
    expect(checkProposed(["As", "Kd"], [])).toBeNull();
  });
});

describe("money parsing", () => {
  const usd = { unit: 100, symbol: "$" };
  it("reads decimals and stray characters", () => {
    expect(parseMoney("0.25", usd)).toBe(25);
    expect(parseMoney("$1,250.5", usd)).toBe(125050);
    expect(parseMoney("", usd)).toBeNull();
    expect(parseMoney(".", usd)).toBeNull();
  });
  it("formats whole and fractional amounts", () => {
    expect(formatMoney(2500, usd)).toBe("$25");
    expect(formatMoney(2550, usd)).toBe("$25.50");
    expect(formatMoney(-75, usd)).toBe("−$0.75");
    expect(formatMoney(1200, { unit: 1, symbol: "" })).toBe("1,200");
  });
});
