"use client";

import { useEffect, useState } from "react";
import { formatMoney, moneyInput, parseMoney, useMoneyFormat } from "@/lib/money";
import { MoneyField } from "./Home";
import { Sheet } from "./Sheet";

/** In-game menu: your money, the blinds, help, and a way home. */
export function MenuSheet({
  open,
  onClose,
  heroStack,
  profit,
  sb,
  bb,
  onSession,
  onEditMoney,
  onEditBlinds,
  onHelp,
  onTour,
  onHome,
  children,
}: {
  open: boolean;
  onClose: () => void;
  heroStack: number;
  profit: number;
  sb: number;
  bb: number;
  onSession: () => void;
  onEditMoney: () => void;
  onEditBlinds: () => void;
  onHelp: () => void;
  onTour: () => void;
  onHome: () => void;
  /** Settings switches rendered below the list. */
  children?: React.ReactNode;
}) {
  const f = useMoneyFormat();
  const rows: { label: string; value?: string; tone?: string; onClick: () => void }[] = [
    {
      label: "Session results",
      value: `${profit >= 0 ? "+" : "−"}${formatMoney(Math.abs(profit), f)}`,
      tone: profit >= 0 ? "text-pos" : "text-neg",
      onClick: onSession,
    },
    { label: "Your money", value: formatMoney(heroStack, f), onClick: onEditMoney },
    { label: "Blinds", value: `${formatMoney(sb, f)} / ${formatMoney(bb, f)}`, onClick: onEditBlinds },
    { label: "Poker terms", onClick: onHelp },
    { label: "How it works", onClick: onTour },
    { label: "New game", onClick: onHome },
  ];
  return (
    <Sheet open={open} onClose={onClose} title="Menu">
      <ul className="overflow-hidden rounded-[10px] border border-rule">
        {rows.map((r) => (
          <li key={r.label} className="border-b border-rule last:border-0">
            <button onClick={r.onClick} className="press flex w-full items-center justify-between bg-ink-1 px-4 py-3 text-left">
              <span className="text-[14px] text-text">{r.label}</span>
              <span className="flex items-center gap-2">
                {r.value && <span className={`num text-[14px] ${r.tone ?? "text-text-2"}`}>{r.value}</span>}
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" className="text-text-3" aria-hidden>
                  <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {children}
      <p className="mt-2 text-[11px] text-text-3">Tap any seat to name a player or change their money</p>
    </Sheet>
  );
}

/** Edit small and big blind; applies from the next hand. */
export function BlindsSheet({
  open,
  onClose,
  sb,
  bb,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  sb: number;
  bb: number;
  onSave: (sb: number, bb: number) => void;
}) {
  const f = useMoneyFormat();
  const [sbText, setSbText] = useState(moneyInput(sb, f));
  const [bbText, setBbText] = useState(moneyInput(bb, f));
  useEffect(() => {
    if (open) {
      setSbText(moneyInput(sb, f));
      setBbText(moneyInput(bb, f));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const s = parseMoney(sbText, f);
  const b = parseMoney(bbText, f);
  const valid = s != null && b != null && b > 0 && s <= b;
  return (
    <Sheet open={open} onClose={onClose} title="Blinds">
      <div className="grid grid-cols-2 gap-2">
        <MoneyField label="Small blind" symbol={f.symbol} value={sbText} onChange={setSbText} big />
        <MoneyField label="Big blind" symbol={f.symbol} value={bbText} onChange={setBbText} big />
      </div>
      <p className="mt-2 text-[11px] text-text-3">Takes effect from the next hand</p>
      <button
        disabled={!valid}
        onClick={() => valid && onSave(s!, b!)}
        className="press mt-3 h-[52px] w-full rounded-[10px] bg-brass text-[15px] font-semibold text-on-brass"
      >
        Save blinds
      </button>
    </Sheet>
  );
}

/** Your running results: profit, a small graph, and how often you followed suggestions. */
export function SessionSheet({
  open,
  onClose,
  profit,
  results,
  biggestPot,
  decisions,
  followed,
}: {
  open: boolean;
  onClose: () => void;
  profit: number;
  results: number[];
  biggestPot: number;
  decisions: number;
  followed: number;
}) {
  const f = useMoneyFormat();
  const m = (n: number) => formatMoney(n, f);
  const signedM = (n: number) => `${n >= 0 ? "+" : "−"}${m(Math.abs(n))}`;
  const pts = [0, ...results];
  const W = 320;
  const H = 96;
  const lo = Math.min(0, ...pts);
  const hi = Math.max(0, ...pts);
  const span = hi - lo || 1;
  const x = (i: number) => (pts.length < 2 ? 0 : (i / (pts.length - 1)) * W);
  const y = (v: number) => H - 6 - ((v - lo) / span) * (H - 12);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${y(lo).toFixed(1)} L0,${y(lo).toFixed(1)} Z`;

  return (
    <Sheet open={open} onClose={onClose} title="This session">
      <div className="flex items-end justify-between">
        <div>
          <div className="text-[11px] text-text-3">You&apos;re</div>
          <div className={`num text-[32px] leading-none ${profit >= 0 ? "text-pos" : "text-neg"}`}>{signedM(profit)}</div>
        </div>
        <div className="text-right text-[11px] text-text-3">
          {results.length} {results.length === 1 ? "hand" : "hands"} played
        </div>
      </div>

      <div className="mt-3 rounded-[10px] border border-rule bg-ink-2 p-2">
        {pts.length > 1 ? (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full" preserveAspectRatio="none" aria-label="Profit after each hand">
            <defs>
              <linearGradient id="pl" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="var(--brass)" stopOpacity="0.28" />
                <stop offset="1" stopColor="var(--brass)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--rule-strong)" strokeDasharray="3 4" />
            <path d={area} fill="url(#pl)" />
            <path d={line} fill="none" stroke="var(--brass)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
        ) : (
          <div className="flex h-24 items-center justify-center text-[12px] text-text-3">Your graph appears after the first hand</div>
        )}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-[9px] border border-rule bg-ink-1 px-3 py-2">
          <div className="text-[11px] text-text-3">Biggest pot</div>
          <div className="num text-[17px] text-text">{m(biggestPot)}</div>
        </div>
        <div className="rounded-[9px] border border-rule bg-ink-1 px-3 py-2">
          <div className="text-[11px] text-text-3">Suggestions followed</div>
          <div className="num text-[17px] text-text">
            {decisions ? `${followed} of ${decisions}` : "—"}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/** Small switches for tips, theme and text size. */
export function SettingsRows({
  tips,
  light,
  large,
  onTips,
  onLight,
  onLarge,
}: {
  tips: boolean;
  light: boolean;
  large: boolean;
  onTips: (v: boolean) => void;
  onLight: (v: boolean) => void;
  onLarge: (v: boolean) => void;
}) {
  const rows: [string, boolean, (v: boolean) => void][] = [
    ["Beginner tips", tips, onTips],
    ["Light mode", light, onLight],
    ["Larger text", large, onLarge],
  ];
  return (
    <ul className="mt-2 overflow-hidden rounded-[10px] border border-rule">
      {rows.map(([label, on, set]) => (
        <li key={label} className="border-b border-rule last:border-0">
          <button
            onClick={() => set(!on)}
            role="switch"
            aria-checked={on}
            className="press flex w-full items-center justify-between bg-ink-1 px-4 py-3 text-left"
          >
            <span className="text-[14px] text-text">{label}</span>
            <span className={`relative h-6 w-10 rounded-full transition-colors ${on ? "bg-brass" : "bg-ink-3"}`}>
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-text transition-transform ${on ? "translate-x-[18px]" : "translate-x-0.5"}`}
              />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
