"use client";

import { createContext, useContext } from "react";
import type { Config } from "@/lib/poker/game";

export interface MoneyFormat {
  /** Smallest units per whole amount: 100 for cents, 1 for plain chips. */
  unit: number;
  /** "$", "€", "£", "₹" … or "" for chips. */
  symbol: string;
}

export const CURRENCIES = [
  { symbol: "$", label: "$" },
  { symbol: "€", label: "€" },
  { symbol: "£", label: "£" },
  { symbol: "₹", label: "₹" },
  { symbol: "", label: "Chips" },
] as const;

export const CHIPS: MoneyFormat = { unit: 1, symbol: "" };

export function formatOf(config: Config): MoneyFormat {
  return { unit: config.unit ?? 1, symbol: config.currency ?? "" };
}

/** 2550 with $ and unit 100 → "$25.50"; 2500 → "$25". */
export function formatMoney(units: number, f: MoneyFormat): string {
  const v = units / f.unit;
  const abs = Math.abs(v);
  const text = Number.isInteger(abs)
    ? abs.toLocaleString("en-US")
    : abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < 0 ? "−" : ""}${f.symbol}${text}`;
}

/** Sign for a gain or loss: "+" above zero, "−" below, nothing for zero. */
export function signOf(n: number): string {
  return n > 0 ? "+" : n < 0 ? "−" : "";
}

/** "25.5" → 2550 with unit 100. Returns null for anything that isn't a number. */
export function parseMoney(text: string, f: MoneyFormat): number | null {
  const clean = text.replace(/[^\d.]/g, "");
  if (!clean || clean === ".") return null;
  const n = Number.parseFloat(clean);
  if (!Number.isFinite(n)) return null;
  const units = Math.round(n * f.unit);
  // Beyond a hundred million is a typo, not a stake; refuse rather than overflow the maths.
  return units > 100_000_000 * f.unit ? null : units;
}

/** Plain number for an input field: 2550 → "25.50", 2500 → "25". */
export function moneyInput(units: number, f: MoneyFormat): string {
  const v = units / f.unit;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

const MoneyContext = createContext<MoneyFormat>(CHIPS);

export const MoneyProvider = MoneyContext.Provider;

/** Formatter for the current game's currency. */
export function useMoney(): (units: number) => string {
  const f = useContext(MoneyContext);
  return (units: number) => formatMoney(units, f);
}

export function useMoneyFormat(): MoneyFormat {
  return useContext(MoneyContext);
}
