"use client";

import { useEffect, useState } from "react";
import { formatMoney, moneyInput, parseMoney, useMoneyFormat } from "@/lib/money";
import { Sheet } from "./Sheet";

export interface PadQuick {
  label: string;
  /** Amount in money units (cents for currencies). */
  value: number;
}

/**
 * Calculator-style amount entry in the game's currency, decimals included.
 * No system keyboard, so nothing on screen shifts. All amounts are in units.
 */
export function NumberPad({
  open,
  title,
  initial,
  min = 0,
  max = Infinity,
  quick = [],
  confirmLabel,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  initial: number;
  min?: number;
  max?: number;
  quick?: PadQuick[];
  confirmLabel: (units: number) => string;
  onConfirm: (units: number) => void;
  onClose: () => void;
}) {
  const f = useMoneyFormat();
  const decimals = f.unit > 1;
  const [text, setText] = useState(moneyInput(initial, f));
  useEffect(() => {
    if (open) setText(moneyInput(initial, f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  const value = parseMoney(text, f) ?? 0;
  const valid = value >= min && value <= max;

  const press = (k: string) => {
    if (k === "⌫") return setText((t) => t.slice(0, -1));
    setText((t) => {
      if (k === ".") return t.includes(".") ? t : (t || "0") + ".";
      const next = t === "0" ? k : t + k;
      const [, frac] = next.split(".");
      if (frac && frac.length > 2) return t;
      return next.slice(0, 9);
    });
  };

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="mb-3 flex items-baseline justify-between rounded-[10px] border border-rule bg-ink-2 px-4 py-3">
        <span className={`num text-[30px] leading-none ${valid ? "text-text" : "text-neg"}`}>
          {f.symbol}
          {text || "0"}
        </span>
        <span className="num text-[11px] text-text-3">
          {Number.isFinite(max)
            ? `${formatMoney(min, f)} – ${formatMoney(max, f)}`
            : min > 0
              ? `min ${formatMoney(min, f)}`
              : ""}
        </span>
      </div>
      {quick.length > 0 && (
        <div className="mb-1.5 flex gap-1.5">
          {quick.map((q) => (
            <button
              key={q.label}
              onClick={() => setText(moneyInput(q.value, f))}
              className="press num h-10 min-w-0 flex-1 truncate rounded-[8px] border border-rule bg-ink-1 px-1 text-[12px] text-text-2"
            >
              {q.label}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", decimals ? "." : "00", "0", "⌫"].map((k) => (
          <button
            key={k}
            onClick={() => press(k === "00" ? "00" : k)}
            className="press num h-12 rounded-[8px] border border-rule bg-ink-2 text-[19px] text-text"
          >
            {k}
          </button>
        ))}
      </div>
      <button
        disabled={!valid}
        onClick={() => onConfirm(value)}
        className="press mt-2 h-[52px] w-full rounded-[10px] bg-brass text-[15px] font-semibold text-on-brass"
      >
        {confirmLabel(value)}
      </button>
    </Sheet>
  );
}
