"use client";

import { useEffect, useState } from "react";
import { type Card, RANKS, rankLabel, SUIT_SYMBOLS } from "@/lib/poker/cards";
import { CameraIcon } from "./ActionDock";
import { CameraCapture } from "./CameraCapture";
import { PlayingCard } from "./PlayingCard";
import { Sheet } from "./Sheet";

const RANK_ROWS = [
  ["A", "K", "Q", "J", "T", "9", "8"],
  ["7", "6", "5", "4", "3", "2"],
];
const SUIT_ORDER = ["s", "h", "d", "c"] as const;

/**
 * Two-tap card entry: rank, then suit (either order works). Big keys, no
 * scrolling. Fills slots left to right and confirms itself when full.
 */
export function CardPicker({
  open,
  title,
  count,
  initial,
  used,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  count: number;
  initial: Card[];
  /** Cards already elsewhere (hero, board) that can't be picked. */
  used: Card[];
  onConfirm: (cards: Card[]) => void;
  onClose: () => void;
}) {
  const [cards, setCards] = useState<Card[]>(initial);
  const [rank, setRank] = useState<string | null>(null);
  const [suit, setSuit] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);

  useEffect(() => {
    if (open) {
      setCards(initial);
      setRank(null);
      setSuit(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const taken = new Set([...used, ...cards]);

  const add = (c: Card) => {
    if (taken.has(c) || cards.length >= count) return;
    const next = [...cards, c];
    setCards(next);
    setRank(null);
    setSuit(null);
    if (next.length === count) setTimeout(() => onConfirm(next), 160);
  };

  const pickRank = (r: string) => (suit ? add(r + suit) : setRank(rank === r ? null : r));
  const pickSuit = (s: string) => (rank ? add(rank + s) : setSuit(suit === s ? null : s));

  const rankDisabled = (r: string) =>
    cards.length >= count || (suit ? taken.has(r + suit) : SUIT_ORDER.every((s) => taken.has(r + s)));
  const suitDisabled = (s: string) =>
    cards.length >= count || (rank ? taken.has(rank + s) : RANKS.split("").every((r) => taken.has(r + s)));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      right={
        <button
          onClick={() => setCamera((c) => !c)}
          className={`press flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1.5 text-[11px] font-semibold tracking-[0.08em] ${
            camera ? "border-brass text-brass" : "border-rule text-text-2"
          }`}
        >
          <CameraIcon size={14} /> Scan
        </button>
      }
    >
      {camera && (
        <CameraCapture
          onDetected={(found) => {
            const fresh = found.filter((c) => !used.includes(c)).slice(0, count);
            setCards(fresh);
          }}
        />
      )}

      <div className="mb-3 flex items-center gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            onClick={() => setCards((cs) => cs.filter((_, j) => j !== i))}
            aria-label={cards[i] ? `Remove ${cards[i]}` : `Slot ${i + 1}`}
          >
            <PlayingCard card={cards[i]} size="md" placeholder={String(i + 1)} />
          </button>
        ))}
        <span className="ml-2 text-[11px] text-text-3">
          {cards.length < count ? (rank || suit ? "Now tap the " + (rank ? "suit" : "number") : "Tap the number, then the suit") : "Tap a card to remove it"}
        </span>
      </div>

      <div className="space-y-1.5">
        {RANK_ROWS.map((row, i) => (
          <div key={i} className="grid grid-cols-7 gap-1.5">
            {row.map((r) => (
              <button
                key={r}
                onClick={() => pickRank(r)}
                disabled={rankDisabled(r)}
                className={`press num h-12 rounded-[8px] border text-[18px] font-semibold ${
                  rank === r ? "border-brass bg-brass-dim text-brass" : "border-rule bg-ink-2 text-text"
                }`}
              >
                {rankLabel(r)}
              </button>
            ))}
          </div>
        ))}
      </div>

      <div className="mt-1.5 grid grid-cols-4 gap-1.5">
        {SUIT_ORDER.map((s) => (
          <button
            key={s}
            onClick={() => pickSuit(s)}
            disabled={suitDisabled(s)}
            className={`press h-14 rounded-[8px] border text-[26px] ${
              suit === s ? "border-brass bg-brass-dim" : "border-rule"
            }`}
            style={{ color: `var(--suit-${s})`, background: suit === s ? undefined : "var(--card-face)" }}
            aria-label={s}
          >
            {SUIT_SYMBOLS[s]}
          </button>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-1.5">
        <button
          onClick={() => setCards([])}
          className="press h-11 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
        >
          Clear
        </button>
        <button
          onClick={() => onConfirm(cards)}
          disabled={cards.length !== count}
          className="press h-11 rounded-[8px] bg-brass text-[12px] font-semibold tracking-[0.1em] text-ink-0"
        >
          Done
        </button>
      </div>
    </Sheet>
  );
}
