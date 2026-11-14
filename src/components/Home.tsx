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
const STACK_BB = [50, 100, 200];

export interface SetupResult {
  config: Config;
  button: number;
}

export interface ResumeInfo {
  handNo: number;
  players: number;
  onResume: () => void;
}

/**
 * Landing screen. One decision up front (how many players), everything
 * else has a sensible default and lives behind "Table details".
 */
export function Home({
  initial,
  resume,
  onStart,
}: {
  initial?: SetupResult | null;
  resume?: ResumeInfo | null;
  onStart: (r: SetupResult) => void;
}) {
  const [n, setN] = useState(initial?.config.numPlayers ?? 6);
  const [hero, setHero] = useState(initial?.config.heroSeat ?? 0);
  const [button, setButton] = useState(initial?.button ?? (initial?.config.numPlayers ?? 6) - 1);
  const [placing, setPlacing] = useState<"hero" | "button">("button");
  const [sb, setSb] = useState(initial?.config.sb ?? 1);
  const [bb, setBb] = useState(initial?.config.bb ?? 2);
  const [stackBb, setStackBb] = useState(
    initial ? Math.round(initial.config.startStack / initial.config.bb) : 100,
  );
  const [details, setDetails] = useState(false);

  const changeN = (v: number) => {
    setN(v);
    setHero((h) => (h >= v ? 0 : h));
    setButton((b) => (b >= v ? v - 1 : b));
  };

  const start = () =>
    onStart({ config: { numPlayers: n, heroSeat: hero, sb, bb, startStack: stackBb * bb }, button });

  const dealerName = button === hero ? "you" : `Seat ${button + 1}`;

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-[520px] flex-col px-5 pt-[max(18px,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Mark />
          <span className="text-[12px] font-semibold tracking-[0.24em] text-text">HOLD&apos;EM DESK</span>
        </div>
        <span className="cap">Texas Hold&apos;em</span>
      </header>

      <section className="mt-9">
        <h1 className="font-display text-[40px] leading-[1.02] tracking-[-0.01em] text-text">
          Know your odds
          <br />
          <span className="text-brass">on every hand.</span>
        </h1>
        <p className="mt-3 max-w-[34ch] text-[14px] leading-relaxed text-text-2">
          Record what each player does. We show your chance of winning and suggest your move in plain English.
        </p>
      </section>

      {resume && (
        <button
          onClick={resume.onResume}
          className="press mt-6 flex items-center justify-between rounded-[10px] border border-rule bg-ink-1 px-4 py-3 text-left"
        >
          <div>
            <div className="text-[14px] font-medium text-text">Continue your game</div>
            <div className="num mt-0.5 text-[12px] text-text-3">
              Hand {resume.handNo} · {resume.players} players
            </div>
          </div>
          <Arrow />
        </button>
      )}

      <section className="mt-7">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-medium text-text">How many players?</h2>
          <span className="text-[12px] text-text-3">Count yourself too</span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {Array.from({ length: 9 }, (_, i) => i + 2).map((v) => (
            <button
              key={v}
              onClick={() => changeN(v)}
              aria-pressed={v === n}
              className={`press num flex h-[58px] items-center justify-center rounded-[10px] border text-[22px] ${
                v === n ? "border-brass bg-brass text-ink-0" : "border-rule bg-ink-1 text-text"
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-4 overflow-hidden rounded-[10px] border border-rule bg-ink-1">
        <button
          onClick={() => setDetails((d) => !d)}
          aria-expanded={details}
          className="press flex w-full items-center justify-between px-4 py-3 text-left"
        >
          <div>
            <div className="text-[13px] font-medium text-text">Table details</div>
            <div className="num mt-0.5 text-[12px] text-text-3">
              Blinds {sb}/{bb} · {stackBb * bb} chips each · Dealer: {dealerName}
            </div>
          </div>
          <span className={`text-text-3 transition-transform ${details ? "rotate-180" : ""}`}>
            <Chevron />
          </span>
        </button>

        {details && (
          <div className="border-t border-rule px-4 pb-4 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-text-2">Tap a seat to mark</span>
              <div className="flex overflow-hidden rounded-[7px] border border-rule text-[12px]">
                {(["button", "hero"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setPlacing(m)}
                    className={`press px-3 py-1.5 ${placing === m ? "bg-ink-3 text-text" : "text-text-3"}`}
                  >
                    {m === "hero" ? "Where you sit" : "The dealer"}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative mx-auto mt-2 aspect-[1.6] w-full">
              <div className="felt absolute inset-[14%] rounded-[50%]" />
              {Array.from({ length: n }, (_, s) => {
                const p = seatPoint(s, hero, n, 42, 39);
                const isHero = s === hero;
                return (
                  <button
                    key={s}
                    onClick={() => (placing === "hero" ? setHero(s) : setButton(s))}
                    className={`press absolute flex h-9 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[7px] border text-[11px] ${
                      isHero ? "border-brass bg-brass-dim text-brass" : "border-rule bg-ink-2 text-text-2"
                    }`}
                    style={{ left: `${p.x}%`, top: `${p.y}%` }}
                  >
                    {isHero ? "You" : s + 1}
                    {s === button && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-text text-[9px] font-bold text-ink-0">
                        D
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 text-[12px] text-text-2">Blinds (small / big)</div>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {BLIND_PRESETS.map(([a, b]) => (
                <Choice key={`${a}/${b}`} on={sb === a && bb === b} onClick={() => (setSb(a), setBb(b))}>
                  {a}/{b}
                </Choice>
              ))}
            </div>

            <div className="mt-3 text-[12px] text-text-2">Chips each player starts with</div>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {STACK_BB.map((v) => (
                <Choice key={v} on={stackBb === v} onClick={() => setStackBb(v)}>
                  {v * bb}
                </Choice>
              ))}
            </div>
          </div>
        )}
      </section>

      <ol className="mt-7 grid grid-cols-3 gap-3 border-t border-rule pt-4">
        {[
          ["01", "Tap what each player does"],
          ["02", "Add cards as they're dealt"],
          ["03", "See your odds and best move"],
        ].map(([k, t]) => (
          <li key={k}>
            <div className="num text-[11px] text-brass">{k}</div>
            <div className="mt-1 text-[12px] leading-snug text-text-2">{t}</div>
          </li>
        ))}
      </ol>

      <div className="flex-1" />

      <div className="safe-bottom sticky bottom-0 -mx-5 mt-6 bg-gradient-to-t from-ink-0 from-70% to-transparent px-5 pt-6">
        <button
          onClick={start}
          className="press flex h-[56px] w-full items-center justify-center gap-2 rounded-[11px] bg-brass text-[15px] font-semibold text-ink-0"
        >
          Start game with {n} players <Arrow />
        </button>
      </div>
    </main>
  );
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`press num h-10 rounded-[8px] border text-[14px] ${
        on ? "border-brass text-brass" : "border-rule bg-ink-2 text-text-2"
      }`}
    >
      {children}
    </button>
  );
}

function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
      <rect x="0.5" y="0.5" width="19" height="19" rx="4.5" stroke="var(--brass)" />
      <path d="M10 4.5 14 10l-4 5.5L6 10l4-5.5Z" fill="var(--brass)" />
    </svg>
  );
}

function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
