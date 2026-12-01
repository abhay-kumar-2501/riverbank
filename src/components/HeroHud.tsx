"use client";

import type { Card } from "@/lib/poker/cards";
import type { AnalyzeResponse } from "@/lib/useAnalysis";
import { signOf, useMoney } from "@/lib/money";
import { CardBack } from "./Ornaments";
import { PlayingCard } from "./PlayingCard";

/**
 * What a call is worth on average. Prefers the fuller estimate from the options
 * list (it allows for later betting), so the HUD and the Why sheet always agree.
 */
export function callValue(d: AnalyzeResponse | null): number | null {
  if (!d) return null;
  const opt = d.options?.find((o) => o.action === "call");
  return opt ? opt.ev : d.callEv;
}

export const pct = (x: number | null | undefined, d = 0) => (x == null ? "—" : `${(x * 100).toFixed(d)}%`);

export const ADVICE_TONE: Record<string, string> = {
  fold: "border-neg/50 bg-neg-dim text-neg",
  check: "border-rule-strong bg-ink-2 text-text",
  call: "border-pos/50 bg-pos-dim text-pos",
  bet: "border-brass/60 bg-brass-dim text-brass",
  raise: "border-brass/60 bg-brass-dim text-brass",
};

/** A gain or loss with its sign: +$4, −$2, and $0 with no sign. */
/** "wins you about $0.10" / "loses you about $3.25", worded by sign. */
export const callEvText = (ev: number, m: (n: number) => string = String) => {
  const r = Math.round(ev);
  return { label: `On average, calling ${r < 0 ? "loses" : r > 0 ? "wins" : "nets"} you about`, value: m(Math.abs(r)) };
};

/** Beginner gloss for the weakest hand name. */
export const handPlain = (name: string) => (/ high$/.test(name) ? `${name} (no pair yet)` : name);

export const signed = (x: number, m: (n: number) => string = String) => {
  const r = Math.round(x);
  return `${signOf(r)}${m(Math.abs(r))}`;
};

/** Your cards, your chance to win, and what to do. Tap the numbers for the why. */
export function HeroHud({
  hero,
  folded,
  opponents,
  data,
  loading,
  error,
  showAdvice,
  expert = false,
  heroStack = 0,
  heroOut = false,
  pot = 0,
  boardCount = 0,
  onCardsTap,
  onExplain,
}: {
  hero: Card[];
  folded: boolean;
  opponents: number;
  data: AnalyzeResponse | null;
  loading: boolean;
  error: string | null;
  showAdvice: boolean;
  /** Show the extra numbers experienced players use. */
  expert?: boolean;
  heroStack?: number;
  heroOut?: boolean;
  pot?: number;
  /** Shared cards on the table, to say why "cards that help" is empty. */
  boardCount?: number;
  onCardsTap: () => void;
  onExplain: () => void;
}) {
  const ready = hero.length === 2;
  const m = useMoney();
  const callEv = callValue(data);
  return (
    <div className="flex items-stretch gap-3 border-y border-rule bg-ink-1 px-4 py-2.5">
      <button onClick={onCardsTap} className="press flex shrink-0 gap-1 rounded-[6px]" aria-label="Enter your two cards">
        {hero.length === 2 ? (
          <>
            <PlayingCard card={hero[0]} size="lg" dim={folded} />
            <PlayingCard card={hero[1]} size="lg" dim={folded} />
          </>
        ) : (
          <>
            <CardBack w={50} h={70} />
            <CardBack w={50} h={70} label="+" />
          </>
        )}
      </button>

      {heroOut ? (
        <div className="flex flex-1 flex-col justify-center">
          <span className="text-[14px] font-medium text-text">You&apos;re out of money</span>
          <span className="mt-0.5 text-[12px] text-text-3">Tap your seat to top up · or keep recording</span>
        </div>
      ) : !ready ? (
        <button onClick={onCardsTap} className="flex flex-1 flex-col justify-center text-left">
          <span className="text-[14px] font-medium text-text">Add your 2 cards</span>
          <span className="mt-0.5 text-[12px] leading-snug text-text-3">
            Tap to type or scan · unlocks your odds
          </span>
        </button>
      ) : folded ? (
        <div className="flex flex-1 flex-col justify-center">
          <span className="text-[14px] font-medium text-text-2">You folded</span>
          <span className="mt-0.5 text-[12px] text-text-3">Still tracking the hand</span>
        </div>
      ) : (
        <button onClick={onExplain} className="flex min-w-0 flex-1 flex-col justify-between text-left" aria-label="Explain these numbers">
          <div className="flex w-full items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="cap">Chance to win</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className={`num text-[26px] font-medium leading-none ${loading ? "text-text-3" : "text-text"}`}>
                  {data ? pct(data.equity) : "··"}
                </span>
                <span className="truncate text-[11px] text-text-3">
                  vs {opponents} {opponents === 1 ? "player" : "players"}
                </span>
              </div>
            </div>
            {data && showAdvice && (
              <div className="shrink-0 text-right">
                <div className="cap">Suggested</div>
                <div
                  className={`mt-0.5 rounded-[6px] border px-2 py-0.5 text-[12px] font-semibold ${ADVICE_TONE[data.advice.action]}`}
                >
                  {data.advice.label}
                </div>
              </div>
            )}
          </div>
          <div className="mt-1 truncate text-[12px] text-text-2">
            {error ? (
              <span className="text-neg">Odds unavailable · {error}</span>
            ) : (
              <>
                {data ? handPlain(data.handName) : "Calculating…"}
                {data && <span className="text-text-3"> · Why?</span>}
              </>
            )}
          </div>
          <div className="mt-1 grid w-full grid-cols-3 gap-1">
            <Stat label="Calling pays off if you win" value={!data ? "—" : data.potOdds == null ? "Free" : `more than ${pct(data.potOdds)} of the time`} />
            <Stat
              label={data && callEv != null ? callEvText(callEv, m).label : "On average, calling wins you about"}
              value={!data ? "—" : callEv == null ? "No bet" : callEvText(callEv, m).value}
              tone={callEv == null ? "" : callEv >= 0 ? "text-pos" : "text-neg"}
            />
            <Stat
              label="Cards that help"
              value={!data ? "—" : data.outs ? String(data.outs.total) : boardCount >= 5 ? "No more" : "After 3 shared cards"}
            />
          </div>
          {expert && data && (
            <div className="num mt-1 text-[10.5px] leading-snug text-text-3">
              {data.equityVsRandom != null && `vs any cards ${pct(data.equityVsRandom)} · `}
              {pot > 0 && `your money ${(heroStack / pot).toFixed(1)}× pot · `}
              {data.exact ? "exact count" : data.equityMargin != null && `±${(data.equityMargin * 100).toFixed(1)} pts margin`}
              {data.inPosition != null && ` · ${data.inPosition ? "you act last" : "you act first"}`}
              {data.decision?.learned && " · from practice hands"}
            </div>
          )}
        </button>
      )}
    </div>
  );
}

function Stat({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] leading-tight text-text-3">{label}</div>
      <div className={`num text-[12px] leading-tight text-text ${tone}`}>{value}</div>
    </div>
  );
}
