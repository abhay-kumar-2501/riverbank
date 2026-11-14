"use client";

import { useState } from "react";
import type { Config } from "@/lib/poker/game";
import { seatPoint } from "@/lib/seatLayout";

const BLIND_PRESETS: [number, number][] = [
  [1, 2],
  [2, 5],
  [5, 10],
  [25, 50],
];
const STACK_BB = [50, 100, 150, 200];

export interface SetupResult {
  config: Config;
  button: number;
}

export function Setup({
  initial,
  onStart,
}: {
  initial?: SetupResult | null;
  onStart: (r: SetupResult) => void;
}) {
  const [n, setN] = useState(initial?.config.numPlayers ?? 6);
  const [hero, setHero] = useState(initial?.config.heroSeat ?? 0);
  const [button, setButton] = useState(initial?.button ?? 5);
  const [placing, setPlacing] = useState<"hero" | "button">("hero");
  const [sb, setSb] = useState(initial?.config.sb ?? 1);
  const [bb, setBb] = useState(initial?.config.bb ?? 2);
  const [stackBb, setStackBb] = useState(
    initial ? Math.round(initial.config.startStack / initial.config.bb) : 100,
  );

  const changeN = (v: number) => {
    setN(v);
    if (hero >= v) setHero(0);
    if (button >= v) setButton(v - 1);
  };

  const tapSeat = (s: number) => {
    if (placing === "hero") setHero(s);
    else setButton(s);
  };

  const valid = sb > 0 && bb >= sb && stackBb > 0;

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-[520px] flex-col px-4 pt-[max(16px,env(safe-area-inset-top))]">
      <header className="flex items-baseline justify-between border-b border-rule pb-3">
        <div>
          <div className="text-[13px] font-semibold tracking-[0.22em] text-text">HOLD&apos;EM DESK</div>
          <div className="cap mt-1">New session</div>
        </div>
        <div className="cap">No-limit · Texas</div>
      </header>

      <section className="mt-5">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="cap">Players at the table</span>
          <span className="num text-[13px] text-text-2">{n}-max</span>
        </div>
        <div className="grid grid-cols-9 overflow-hidden rounded-[8px] border border-rule">
          {Array.from({ length: 9 }, (_, i) => i + 2).map((v) => (
            <button
              key={v}
              onClick={() => changeN(v)}
              className={`press num h-11 border-r border-rule text-[15px] last:border-r-0 ${
                v === n ? "bg-brass text-ink-0 font-semibold" : "bg-ink-1 text-text-2"
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <span className="cap">Tap a seat to place</span>
          <div className="flex overflow-hidden rounded-[6px] border border-rule text-[12px]">
            {(["hero", "button"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPlacing(m)}
                className={`press px-3 py-1.5 ${placing === m ? "bg-ink-3 text-text" : "bg-ink-1 text-text-3"}`}
              >
                {m === "hero" ? "You" : "Dealer"}
              </button>
            ))}
          </div>
        </div>
        <div className="relative mx-auto aspect-[1.55] w-full">
          <div className="felt absolute inset-[13%] rounded-[50%]" />
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="text-center">
              <div className="cap">Blinds</div>
              <div className="num mt-1 text-[15px] text-text">
                {sb}/{bb}
              </div>
            </div>
          </div>
          {Array.from({ length: n }, (_, s) => {
            const p = seatPoint(s, hero, n, 42, 40);
            const isHero = s === hero;
            const isBtn = s === button;
            return (
              <button
                key={s}
                onClick={() => tapSeat(s)}
                className={`press absolute flex h-10 w-12 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-[7px] border ${
                  isHero ? "border-brass bg-brass-dim" : "border-rule bg-ink-2"
                }`}
                style={{ left: `${p.x}%`, top: `${p.y}%` }}
              >
                <span className={`num text-[11px] ${isHero ? "text-brass" : "text-text-2"}`}>
                  {isHero ? "YOU" : `S${s + 1}`}
                </span>
                {isBtn && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-text text-[9px] font-bold text-ink-0">
                    D
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-4">
        <span className="cap">Blinds</span>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {BLIND_PRESETS.map(([a, b]) => (
            <button
              key={`${a}/${b}`}
              onClick={() => {
                setSb(a);
                setBb(b);
              }}
              className={`press num h-10 rounded-[7px] border text-[14px] ${
                sb === a && bb === b ? "border-brass text-brass" : "border-rule bg-ink-1 text-text-2"
              }`}
            >
              {a}/{b}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <NumField label="Small blind" value={sb} onChange={setSb} />
          <NumField label="Big blind" value={bb} onChange={setBb} />
        </div>
      </section>

      <section className="mt-4">
        <div className="flex items-baseline justify-between">
          <span className="cap">Starting stack</span>
          <span className="num text-[13px] text-text-2">{stackBb * bb} chips</span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {STACK_BB.map((v) => (
            <button
              key={v}
              onClick={() => setStackBb(v)}
              className={`press num h-10 rounded-[7px] border text-[14px] ${
                stackBb === v ? "border-brass text-brass" : "border-rule bg-ink-1 text-text-2"
              }`}
            >
              {v}bb
            </button>
          ))}
        </div>
      </section>

      <div className="flex-1" />

      <div className="safe-bottom sticky bottom-0 -mx-4 mt-6 border-t border-rule bg-ink-0 px-4 pt-3">
        <button
          disabled={!valid}
          onClick={() =>
            onStart({
              config: { numPlayers: n, heroSeat: hero, sb, bb, startStack: stackBb * bb },
              button,
            })
          }
          className="press h-[52px] w-full rounded-[9px] bg-brass text-[14px] font-semibold tracking-[0.12em] text-ink-0"
        >
          OPEN TABLE
        </button>
      </div>
    </main>
  );
}

function NumField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex h-11 items-center justify-between rounded-[7px] border border-rule bg-ink-1 px-3">
      <span className="text-[12px] text-text-3">{label}</span>
      <input
        inputMode="numeric"
        className="num w-16 bg-transparent text-right text-[16px] text-text outline-none"
        value={value || ""}
        onChange={(e) => onChange(Math.max(0, parseInt(e.target.value.replace(/\D/g, "") || "0", 10)))}
      />
    </label>
  );
}
