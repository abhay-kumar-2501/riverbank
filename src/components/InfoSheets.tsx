"use client";

import { useEffect, useState } from "react";
import { GLOSSARY, seatLabel } from "@/lib/copy";
import type { AnalyzeResponse } from "@/lib/useAnalysis";
import { ADVICE_TONE, callEvText, callValue, handPlain, pct, signed } from "./HeroHud";
import { useMoney } from "@/lib/money";
import { Sheet } from "./Sheet";

/** Plain-English glossary of every term the app uses. */
export function HelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Poker terms, plainly">
      <dl className="max-h-[60dvh] space-y-3 overflow-y-auto pb-2 pr-1">
        {GLOSSARY.map((g) => (
          <div key={g.term} className="border-b border-rule pb-3 last:border-0">
            <dt className="text-[14px] font-medium text-text">{g.term}</dt>
            <dd className="mt-0.5 text-[13px] leading-relaxed text-text-2">{g.meaning}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-rule pt-3 text-[11px] leading-relaxed text-text-3">
        Made for practice, study and friendly home games · don&apos;t use it where outside help is against the rules,
        such as casinos, card rooms and online poker sites
      </p>
    </Sheet>
  );
}

/** Why the app suggests what it does, with every number explained. */
export function ExplainSheet({
  open,
  onClose,
  data,
  hero,
  heroBet = 0,
  heroStack = Infinity,
  names,
  opponents,
}: {
  open: boolean;
  onClose: () => void;
  data: AnalyzeResponse | null;
  hero: number;
  /** What you've already put in this round; option amounts are chips added now. */
  heroBet?: number;
  /** Your money behind, to label an option that uses all of it as All-in. */
  heroStack?: number;
  names?: string[];
  opponents: number;
}) {
  const m = useMoney();
  if (!data) return null;
  const ranged = data.equityVsRandom != null;
  const callEv = callValue(data);
  const reads = (data.reads ?? []).filter((r) => r.summary && !/^(no action|hasn.t acted)/i.test(r.summary));
  return (
    <Sheet open={open} onClose={onClose} title="Why this suggestion">
      <div className="max-h-[64dvh] overflow-y-auto pb-2 pr-1">
        <div className="flex items-start gap-3">
          <div className={`shrink-0 rounded-[7px] border px-2.5 py-1 text-[14px] font-semibold ${ADVICE_TONE[data.advice.action]}`}>
            {data.advice.label}
          </div>
          <p className="text-[13px] leading-relaxed text-text-2">{data.advice.reason}</p>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <Fact
            label={ranged ? "Chance to win vs their likely hands" : "Chance to win"}
            value={pct(data.equity)}
            note={
              ranged
                ? `Against any cards: ${pct(data.equityVsRandom)} · their bets point to stronger hands`
                : `Vs ${opponents} ${opponents === 1 ? "player" : "players"}, any cards`
            }
          />
          <Fact label="Your hand right now" value={handPlain(data.handName)} note="Best 5 cards you can make so far" small />
          <Fact
            label="Calling pays off if you win"
            value={data.potOdds == null ? "Free" : `more than ${pct(data.potOdds)} of the time`}
            note={data.potOdds == null ? "No bet to match" : "Win at least this often and calling pays off"}
          />
          <Fact
            label={callEv == null ? "On average, calling wins you about" : callEvText(callEv, m).label}
            value={callEv == null ? "No bet" : callEvText(callEv, m).value}
            note="What a call gains or loses on average"
          />
          {data.outs && (
            <Fact
              label="Cards that help"
              value={`${data.outs.total} cards`}
              note={`${pct(data.outs.nextCard)} on the next card${
                data.outs.byRiver !== data.outs.nextCard ? ` · ${pct(data.outs.byRiver)} by the last card` : ""
              }`}
            />
          )}
        </div>

        {data.options && data.options.length > 1 && (
          <div className="mt-4">
            <div className="cap mb-1.5">Your options · average win or loss</div>
            <ul className="overflow-hidden rounded-[8px] border border-rule">
              {data.options.map((o, i) => (
                <li
                  key={`${o.action}-${o.amount}`}
                  className={`flex items-center justify-between border-b border-rule px-3 py-2 last:border-0 ${
                    i === 0 ? "bg-brass-dim" : "bg-ink-2"
                  }`}
                >
                  <span className="text-[13px] text-text">
                    {o.amount > 0 && o.amount >= heroStack
                      ? `All-in ${m(heroBet + o.amount)}`
                      : `${OPTION_WORD[o.action]}${o.amount > 0 ? ` ${m(o.action === "raise" || o.action === "bet" ? heroBet + o.amount : o.amount)}` : ""}`}
                    {o.foldChance != null && (
                      <span className="text-text-3"> · they fold about {Math.round(o.foldChance * 100)}%</span>
                    )}
                  </span>
                  <span className={`num text-[13px] ${o.ev >= 0 ? "text-pos" : "text-neg"}`}>{signed(o.ev, m)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {data.inPosition != null && (
          <p className="mt-3 text-[12px] text-text-2">
            {data.inPosition
              ? "You act after them · you see their move before you choose"
              : "You act before them · they see your move before they choose"}
          </p>
        )}

        {reads.length > 0 && (
          <div className="mt-4">
            <div className="cap mb-1.5">What their bets suggest</div>
            <ul className="space-y-1.5">
              {reads.map((r) => (
                <li key={r.seat} className="flex items-start justify-between gap-3 rounded-[8px] border border-rule bg-ink-2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-text">{seatLabel(r.seat, hero, names)}</div>
                    <div className="text-[12px] text-text-3">{r.summary}</div>
                  </div>
                  <span className={`shrink-0 text-[12px] font-medium ${strengthTone(r.rangeShare)}`}>
                    {strengthWord(r.rangeShare)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-4 text-[11px] leading-relaxed text-text-3">
          A learning guide, not a guarantee · all numbers are estimates
        </p>
      </div>
    </Sheet>
  );
}

const OPTION_WORD: Record<string, string> = {
  fold: "Fold",
  check: "Check",
  call: "Call",
  bet: "Bet",
  raise: "Raise to",
};

export function strengthWord(share: number): string {
  if (share < 0.1) return "Likely strong";
  if (share < 0.3) return "Decent hand";
  return "Could be anything";
}

function strengthTone(share: number): string {
  if (share < 0.1) return "text-neg";
  if (share < 0.3) return "text-brass";
  return "text-text-3";
}

function Fact({ label, value, note, small }: { label: string; value: string; note: string; small?: boolean }) {
  return (
    <div className="rounded-[8px] border border-rule bg-ink-2 px-3 py-2">
      <div className="text-[11px] leading-snug text-text-3">{label}</div>
      <div className={`mt-0.5 text-text ${small ? "text-[13px] font-medium" : "num text-[18px]"}`}>{value}</div>
      <div className="mt-0.5 text-[11px] leading-snug text-text-3">{note}</div>
    </div>
  );
}

const TOUR = [
  { suit: "♠", color: "var(--text)", title: "Record each move", body: "When someone acts, tap what they did · Fold, Call or Raise" },
  { suit: "♥", color: "var(--suit-h)", title: "Add the cards", body: "Tap your 2 cards · when shared cards land, scan or tap them" },
  { suit: "♦", color: "var(--suit-d)", title: "Follow the gold card", body: "On your turn we suggest a move · tap I did this if you follow it" },
  { suit: "♣", color: "var(--suit-c)", title: "Handy shortcuts", body: "All fold to me · records everyone before you folding · Undo fixes slips · tap a seat to name it" },
];

/** Four-card welcome tour shown the first time a table opens. */
export function TourSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (open) setI(0);
  }, [open]);
  const step = TOUR[i];
  const last = i === TOUR.length - 1;
  return (
    <Sheet open={open} onClose={onClose} title={`How it works · ${i + 1} of ${TOUR.length}`}>
      <div className="flex min-h-[170px] flex-col items-center justify-center px-4 text-center">
        <div
          className="flex h-16 w-12 items-center justify-center rounded-[6px] text-[28px] shadow-lg"
          style={{ background: "var(--card-face)", color: step.color === "var(--text)" ? "var(--suit-s)" : step.color }}
        >
          {step.suit}
        </div>
        <div className="mt-4 font-display text-[24px] leading-tight text-text">{step.title}</div>
        <p className="mt-1.5 max-w-[30ch] text-[14px] leading-relaxed text-text-2">{step.body}</p>
      </div>
      <div className="mb-3 flex justify-center gap-1.5">
        {TOUR.map((_, k) => (
          <span key={k} className={`h-1.5 rounded-full transition-all ${k === i ? "w-5 bg-brass" : "w-1.5 bg-rule-strong"}`} />
        ))}
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-2">
        <button onClick={onClose} className="press h-[50px] rounded-[10px] border border-rule px-4 text-[14px] text-text-2">
          Skip
        </button>
        <button
          onClick={() => (last ? onClose() : setI(i + 1))}
          className="press h-[50px] rounded-[10px] bg-brass text-[15px] font-semibold text-on-brass"
        >
          {last ? "Start playing" : "Next"}
        </button>
      </div>
    </Sheet>
  );
}
