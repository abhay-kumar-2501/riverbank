"use client";

import { GLOSSARY, seatLabel } from "@/lib/copy";
import type { AnalyzeResponse } from "@/lib/useAnalysis";
import { ADVICE_TONE, pct, signed } from "./HeroHud";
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
    </Sheet>
  );
}

/** Why the app suggests what it does, with every number explained. */
export function ExplainSheet({
  open,
  onClose,
  data,
  hero,
  opponents,
}: {
  open: boolean;
  onClose: () => void;
  data: AnalyzeResponse | null;
  hero: number;
  opponents: number;
}) {
  const m = useMoney();
  if (!data) return null;
  const ranged = data.equityVsRandom != null;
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
                ? `Vs random cards: ${pct(data.equityVsRandom)} · their bets suggest strength`
                : `Vs ${opponents} ${opponents === 1 ? "player" : "players"}, any cards`
            }
          />
          <Fact label="Your hand right now" value={data.handName} note="Best hand so far" small />
          <Fact
            label="Break-even"
            value={pct(data.potOdds)}
            note={
              data.potOdds == null
                ? "Nothing to call"
                : "Win more often than this and a call pays"
            }
          />
          <Fact
            label="Calling earns"
            value={data.callEv == null ? "—" : signed(data.callEv, m)}
            note="Average gain or loss from a call"
          />
          {data.outs && (
            <Fact
              label="Helpful cards"
              value={`${data.outs.total} cards`}
              note={`${pct(data.outs.nextCard)} on the next card${
                data.outs.byRiver !== data.outs.nextCard ? ` · ${pct(data.outs.byRiver)} by the last card` : ""
              }`}
            />
          )}
        </div>

        {reads.length > 0 && (
          <div className="mt-4">
            <div className="cap mb-1.5">What their bets suggest</div>
            <ul className="space-y-1.5">
              {reads.map((r) => (
                <li key={r.seat} className="flex items-start justify-between gap-3 rounded-[8px] border border-rule bg-ink-2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-text">{seatLabel(r.seat, hero)}</div>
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
          A learning guide, not a guarantee · can&apos;t see bluffs
        </p>
      </div>
    </Sheet>
  );
}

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
