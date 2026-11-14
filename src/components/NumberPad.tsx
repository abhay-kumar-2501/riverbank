"use client";

import { useEffect, useState } from "react";
import { Sheet } from "./Sheet";

export interface PadQuick {
  label: string;
  value: number;
}

/** Calculator-style amount entry; no system keyboard, so nothing shifts on screen. */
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
  confirmLabel: (v: number) => string;
  onConfirm: (v: number) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(String(initial));
  useEffect(() => {
    if (open) setText(String(initial));
  }, [open, initial]);

  const value = parseInt(text || "0", 10);
  const valid = value >= min && value <= max;
  const press = (k: string) => {
    if (k === "⌫") return setText((t) => t.slice(0, -1));
    setText((t) => (t === "0" ? k : (t + k).slice(0, 7)));
  };

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="mb-3 flex items-baseline justify-between rounded-[9px] border border-rule bg-ink-2 px-4 py-3">
        <span className={`num text-[30px] leading-none ${valid ? "text-text" : "text-neg"}`}>{value}</span>
        <span className="num text-[11px] text-text-3">
          {Number.isFinite(max) ? `${min}–${max}` : `min ${min}`}
        </span>
      </div>
      {quick.length > 0 && (
        <div className="mb-1.5 flex gap-1.5">
          {quick.map((q) => (
            <button
              key={q.label}
              onClick={() => setText(String(q.value))}
              className="press num h-10 flex-1 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
            >
              {q.label}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-3 gap-1.5">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"].map((k) => (
          <button
            key={k}
            onClick={() => press(k)}
            className="press num h-12 rounded-[8px] border border-rule bg-ink-2 text-[19px] text-text"
          >
            {k}
          </button>
        ))}
      </div>
      <button
        disabled={!valid}
        onClick={() => onConfirm(value)}
        className="press mt-2 h-[52px] w-full rounded-[9px] bg-brass text-[14px] font-semibold tracking-[0.1em] text-ink-0"
      >
        {confirmLabel(value)}
      </button>
    </Sheet>
  );
}
