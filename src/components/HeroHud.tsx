"use client";

import type { Card } from "@/lib/poker/cards";
import type { AnalyzeResponse } from "@/lib/useAnalysis";
import { PlayingCard } from "./PlayingCard";

const pct = (x: number | null | undefined, d = 0) => (x == null ? "—" : `${(x * 100).toFixed(d)}%`);

const ADVICE_TONE: Record<string, string> = {
  fold: "border-neg/50 bg-neg-dim text-neg",
  check: "border-rule-strong bg-ink-2 text-text-2",
  call: "border-pos/50 bg-pos-dim text-pos",
  bet: "border-brass/60 bg-brass-dim text-brass",
  raise: "border-brass/60 bg-brass-dim text-brass",
};

/** Your cards plus the numbers that matter: equity, price, EV, outs, and a suggestion. */
export function HeroHud({
  hero,
  folded,
  opponents,
  data,
  loading,
  error,
  showAdvice,
  onCardsTap,
}: {
  hero: Card[];
  folded: boolean;
  opponents: number;
  data: AnalyzeResponse | null;
  loading: boolean;
  error: string | null;
  showAdvice: boolean;
  onCardsTap: () => void;
}) {
  const ready = hero.length === 2;
  return (
    <div className="flex items-stretch gap-3 border-y border-rule bg-ink-1 px-4 py-2.5">
      <button onClick={onCardsTap} className="press flex shrink-0 gap-1 rounded-[6px]" aria-label="Set your cards">
        <PlayingCard card={hero[0]} size="lg" dim={folded} placeholder="TAP" />
        <PlayingCard card={hero[1]} size="lg" dim={folded} placeholder="TAP" />
      </button>

      {!ready ? (
        <button onClick={onCardsTap} className="flex flex-1 flex-col justify-center text-left">
          <span className="cap">Your hand</span>
          <span className="mt-1 text-[13px] text-text-2">Tap to enter or scan your two cards</span>
        </button>
      ) : folded ? (
        <div className="flex flex-1 flex-col justify-center">
          <span className="cap">Folded</span>
          <span className="mt-1 text-[13px] text-text-3">Tracking the rest of the hand</span>
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className={`num text-[26px] font-medium leading-none ${loading ? "text-text-2" : "text-text"}`}>
                  {data ? pct(data.equity, 1) : "··"}
                </span>
                <span className="cap whitespace-nowrap">eq · vs {opponents}</span>
              </div>
              <div className="mt-1 truncate text-[12px] text-text-2">
                {error ? <span className="text-neg">{error}</span> : (data?.handName ?? "Calculating…")}
              </div>
            </div>
            {data && showAdvice && (
              <div
                className={`shrink-0 rounded-[6px] border px-2 py-1 text-[11px] font-semibold tracking-[0.1em] ${
                  ADVICE_TONE[data.advice.action]
                }`}
              >
                {data.advice.label.toUpperCase()}
              </div>
            )}
          </div>
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            <Stat label="Need" value={pct(data?.potOdds)} />
            <Stat
              label="EV call"
              value={data?.callEv == null ? "—" : `${data.callEv >= 0 ? "+" : ""}${Math.round(data.callEv)}`}
              tone={data?.callEv == null ? "" : data.callEv >= 0 ? "text-pos" : "text-neg"}
            />
            <Stat label="Outs" value={data?.outs ? String(data.outs.total) : "—"} />
            <Stat label="Hit" value={data?.outs ? pct(data.outs.nextCard) : "—"} />
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="cap !text-[9px]">{label}</div>
      <div className={`num truncate text-[13px] text-text ${tone}`}>{value}</div>
    </div>
  );
}
