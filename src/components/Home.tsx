"use client";

import { useState } from "react";
import { CURRENCIES, formatMoney, type MoneyFormat, moneyInput, parseMoney, signOf } from "@/lib/money";
import type { Config } from "@/lib/poker/game";
import { seatPoint } from "@/lib/seatLayout";
import type { PastSession } from "@/lib/settings";
import { CardFan, Guilloche, Mark } from "./Ornaments";

export interface SetupResult {
  config: Config;
  button: number;
}

export interface ResumeInfo {
  handNo: number;
  players: number;
  onResume: () => void;
}

const fmtOf = (symbol: string): MoneyFormat => ({ symbol, unit: symbol ? 100 : 1 });

/**
 * Landing screen: how many players and how much money is in play. Seats and
 * dealer have sensible defaults behind "Seats & dealer".
 */
export function Home({
  initial,
  resume,
  recent = [],
  onStart,
}: {
  initial?: SetupResult | null;
  resume?: ResumeInfo | null;
  recent?: PastSession[];
  onStart: (r: SetupResult) => void;
}) {
  const c = initial?.config;
  const f0: MoneyFormat = { symbol: c?.currency ?? "$", unit: c?.unit ?? (c ? 1 : 100) };
  const [n, setN] = useState(c?.numPlayers ?? 6);
  const [hero, setHero] = useState(c?.heroSeat ?? 0);
  const [button, setButton] = useState(initial?.button ?? (c?.numPlayers ?? 6) - 1);
  const [placing, setPlacing] = useState<"hero" | "button">("button");
  const [symbol, setSymbol] = useState<string>(c?.currency ?? (c ? "" : "$"));
  const [sbText, setSbText] = useState(c ? moneyInput(c.sb, f0) : "1");
  const [bbText, setBbText] = useState(c ? moneyInput(c.bb, f0) : "2");
  const [mineText, setMineText] = useState(
    c ? moneyInput(c.startStacks?.[c.heroSeat] ?? c.startStack, f0) : "200",
  );
  const [othersText, setOthersText] = useState(c ? moneyInput(c.startStack, f0) : "");
  const [seats, setSeats] = useState(false);

  const f = fmtOf(symbol);
  const sb = parseMoney(sbText, f);
  const bb = parseMoney(bbText, f);
  const mine = parseMoney(mineText, f);
  const others = parseMoney(othersText, f) ?? mine;
  const valid =
    sb != null && bb != null && bb > 0 && sb <= bb && mine != null && mine > 0 && others != null && others > 0;

  const changeN = (v: number) => {
    setN(v);
    setHero((h) => (h >= v ? 0 : h));
    setButton((b) => (b >= v ? v - 1 : b));
  };

  const start = () => {
    if (!valid) return;
    const startStacks = Array.from({ length: n }, (_, s) => (s === hero ? mine! : others!));
    onStart({
      config: {
        numPlayers: n,
        heroSeat: hero,
        sb: sb!,
        bb: bb!,
        startStack: others!,
        startStacks,
        unit: f.unit,
        currency: symbol,
      },
      button,
    });
  };

  /** One-tap tables for the most common games. */
  const quick = [
    { title: "Home game", players: 6, symbol: "$", sb: 100, bb: 200, stack: 20000 },
    { title: "Casual night", players: 9, symbol: "$", sb: 25, bb: 50, stack: 5000 },
    { title: "One-on-one", players: 2, symbol: "", sb: 1, bb: 2, stack: 200 },
  ];
  const startQuick = (q: (typeof quick)[number]) =>
    onStart({
      config: {
        numPlayers: q.players,
        heroSeat: 0,
        sb: q.sb,
        bb: q.bb,
        startStack: q.stack,
        startStacks: Array.from({ length: q.players }, () => q.stack),
        unit: q.symbol ? 100 : 1,
        currency: q.symbol,
      },
      button: q.players - 1,
    });

  const presets: [string, string][] = symbol
    ? [["0.25", "0.50"], ["1", "2"], ["2", "5"], ["5", "10"]]
    : [["1", "2"], ["5", "10"], ["25", "50"], ["100", "200"]];

  return (
    <main className="mx-auto flex overflow-x-clip min-h-[calc(100dvh/var(--zoom,1))] max-w-[520px] flex-col px-5 pt-[max(18px,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Mark />
          <span className="engraved text-[16px] leading-none text-text">Riverbank</span>
        </div>
        <span className="text-[12px] text-text-3">Texas Hold&apos;em helper</span>
      </header>

      <section className="relative mt-8">
        <Guilloche className="pointer-events-none absolute -right-14 -top-12 h-[230px] w-[230px] text-brass opacity-[0.18]" />
        <CardFan className="pointer-events-none absolute -top-1 right-1" />
        <h1 className="relative pr-[112px] font-display text-[42px] leading-[1.0] tracking-[-0.01em] text-text">
          Know your <em className="font-semibold italic text-brass">odds</em> at the poker table
        </h1>
        <p className="relative mt-3 text-[15px] leading-snug text-text">
          Tell it your cards and what the others do. It shows your chance to win and whether to fold, call or raise — in plain words. For home games and beginners.
        </p>
      </section>

      <ol className="relative mt-5 grid grid-cols-3 gap-3 border-t border-rule pt-4">
        {[
          ["♠", "Tap what each player does (fold, call, raise)", "var(--text-2)"],
          ["♥", "Add your cards and the shared cards", "var(--suit-h)"],
          ["♦", "See your odds and best move", "var(--suit-d)"],
        ].map(([suit, t, color], i) => (
          <li key={t}>
            <div className="text-[15px] leading-none" style={{ color }}>
              {suit}
            </div>
            <div className="mt-1.5 text-[12px] leading-snug text-text-2">
              <span className="num text-text-3">{i + 1}. </span>
              {t}
            </div>
          </li>
        ))}
      </ol>

      {resume && (
        <button
          onClick={resume.onResume}
          className="press relative mt-6 flex items-center justify-between rounded-[10px] border border-rule bg-ink-1 px-4 py-3 text-left"
        >
          <div>
            <div className="text-[14px] font-medium text-text">Pick up where you left off</div>
            <div className="num mt-0.5 text-[12px] text-text-3">
              Hand {resume.handNo} · {resume.players} players
            </div>
          </div>
          <Arrow />
        </button>
      )}

      <section className="mt-6">
        <h2 className="engraved text-[11px] text-brass">Quick start</h2>
        <p className="mt-1 text-[11px] leading-snug text-text-3">Blinds = forced starting bets</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {quick.map((q) => {
            const qf = fmtOf(q.symbol);
            return (
              <button
                key={q.title}
                onClick={() => startQuick(q)}
                className="press rounded-[10px] border border-rule bg-ink-1 px-2.5 py-2.5 text-left"
              >
                <div className="text-[13px] font-medium text-text">{q.title}</div>
                <div className="num mt-0.5 text-[11px] leading-snug text-text-3">
                  {q.players} players
                  <br />
                  Blinds {formatMoney(q.sb, qf)}/{formatMoney(q.bb, qf)}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-6">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-[21px] leading-tight text-text">How many players?</h2>
          <span className="text-[12px] text-text-3">Including you</span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {Array.from({ length: 9 }, (_, i) => i + 2).map((v) => (
            <button
              key={v}
              onClick={() => changeN(v)}
              aria-pressed={v === n}
              className={`press num flex h-[54px] items-center justify-center rounded-[10px] border text-[22px] ${
                v === n ? "border-brass bg-brass text-on-brass" : "border-rule bg-ink-1 text-text"
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[21px] leading-tight text-text">Money at the table</h2>
          <div className="flex overflow-hidden rounded-[7px] border border-rule">
            {CURRENCIES.map((cur) => (
              <button
                key={cur.label}
                onClick={() => setSymbol(cur.symbol)}
                aria-pressed={symbol === cur.symbol}
                className={`press min-w-[32px] px-2 py-1 text-[12px] ${
                  symbol === cur.symbol ? "bg-ink-3 text-brass" : "text-text-3"
                }`}
              >
                {cur.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <MoneyField label="You bring" symbol={symbol} value={mineText} onChange={setMineText} big />
          <MoneyField
            label="Everyone else brings"
            symbol={symbol}
            value={othersText}
            placeholder={mineText || "0"}
            onChange={setOthersText}
            big
          />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <MoneyField label="Small blind" symbol={symbol} value={sbText} onChange={setSbText} />
          <MoneyField label="Big blind" symbol={symbol} value={bbText} onChange={setBbText} />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {presets.map(([a, b]) => (
            <button
              key={a + b}
              onClick={() => (setSbText(a), setBbText(b))}
              className={`press num h-8 min-w-0 truncate rounded-[7px] border px-1 text-[12px] ${
                sbText === a && bbText === b ? "border-brass text-brass" : "border-rule text-text-3"
              }`}
            >
              {symbol ? `Blinds ${symbol}${a}/${b}` : `Blinds ${a}/${b} chips`}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-text-3">Forced starting bets. Not sure? Use {symbol ? `${symbol}1/${symbol}2` : "1/2"}.</p>
        <p className="mt-1 text-[11px] text-text-3">
          {valid
            ? `Any amount works · change anyone's money later by tapping their seat`
            : "Enter amounts · big blind at least the small blind"}
        </p>
      </section>

      <section className="mt-4 overflow-hidden rounded-[10px] border border-rule bg-ink-1">
        <button
          onClick={() => setSeats((d) => !d)}
          aria-expanded={seats}
          className="press flex w-full items-center justify-between px-4 py-3 text-left"
        >
          <div>
            <div className="text-[13px] font-medium text-text">Seats & dealer</div>
            <div className="mt-0.5 text-[12px] text-text-3">
              Dealer: {button === hero ? "you" : `Seat ${button + 1}`} · tap to change
            </div>
          </div>
          <span className={`text-text-3 transition-transform ${seats ? "rotate-180" : ""}`}>
            <Chevron />
          </span>
        </button>
        {seats && (
          <div className="border-t border-rule px-4 pb-4 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-text-2">Tap a seat</span>
              <div className="flex overflow-hidden rounded-[7px] border border-rule text-[12px]">
                {(["button", "hero"] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setPlacing(mode)}
                    className={`press px-3 py-1.5 ${placing === mode ? "bg-ink-3 text-text" : "text-text-3"}`}
                  >
                    {mode === "hero" ? "Your seat" : "Dealer"}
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
          </div>
        )}
      </section>

      {recent.length > 0 && (
        <section className="mt-6">
          <h2 className="engraved text-[11px] text-brass">Recent sessions</h2>
          <ul className="mt-2 overflow-hidden rounded-[10px] border border-rule">
            {recent.map((r) => {
              const rf = { unit: r.unit, symbol: r.currency };
              return (
                <li key={r.date} className="flex items-center justify-between border-b border-rule bg-ink-1 px-4 py-2.5 last:border-0">
                  <span className="text-[13px] text-text-2">
                    {new Date(r.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {r.players} players · {r.hands} hands
                  </span>
                  <span className={`num text-[13px] ${r.profit >= 0 ? "text-pos" : "text-neg"}`}>
                    {signOf(r.profit)}
                    {formatMoney(Math.abs(r.profit), rf)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="flex-1" />

      <div className="safe-bottom sticky bottom-0 -mx-5 mt-6 bg-gradient-to-t from-ink-0 from-70% to-transparent px-5 pt-6">
        <button
          onClick={start}
          disabled={!valid}
          className="press flex h-[56px] w-full items-center justify-center gap-2 rounded-[11px] bg-brass text-[15px] font-semibold text-on-brass"
        >
          Set up table: {n} players{valid && ` · ${formatMoney(mine!, f)} each`} <Arrow />
        </button>
      </div>
    </main>
  );
}

export function MoneyField({
  label,
  symbol,
  value,
  placeholder,
  onChange,
  big,
}: {
  label: string;
  symbol: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  big?: boolean;
}) {
  return (
    <label className="block rounded-[9px] border border-rule bg-ink-1 px-3 py-2 focus-within:border-brass/60">
      <span className="block text-[11px] text-text-3">{label}</span>
      <span className="mt-0.5 flex items-baseline gap-0.5">
        {symbol && <span className={`num text-text-2 ${big ? "text-[18px]" : "text-[16px]"}`}>{symbol}</span>}
        <input
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          aria-label={label}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"))}
          className={`num w-full min-w-0 bg-transparent text-text outline-none placeholder:text-text-3 ${
            big ? "text-[20px]" : "text-[16px]"
          }`}
        />
      </span>
    </label>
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
