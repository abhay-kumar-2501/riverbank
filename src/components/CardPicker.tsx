"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Card, isCard, RANKS, rankLabel, SUIT_SYMBOLS } from "@/lib/poker/cards";
import { checkProposed } from "@/lib/poker/validate";
import { CameraIcon } from "./ActionDock";
import { CameraCapture } from "./CameraCapture";
import { PlayingCard } from "./PlayingCard";
import { Sheet } from "./Sheet";

const RANK_ROWS = [
  ["A", "K", "Q", "J", "T", "9", "8"],
  ["7", "6", "5", "4", "3", "2"],
];
const RANKS_DESC = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"];
const SUIT_ORDER = ["s", "h", "d", "c"] as const;
const MODE_KEY = "riverbank:picker";

/**
 * Card entry three ways, all foolproof: cards already in play can't be picked,
 * and anything the camera proposes is checked before it lands in a slot.
 * - Keys: number then suit (either order), big targets for beginners.
 * - Deck: all 52 cards, one tap each, for quick hands.
 * - Keyboard: type "As Kd" on a laptop.
 * Slots fill left to right and the picker confirms itself when full.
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
  const [cards, setCards] = useState<Card[]>(initial.filter((c, i) => isCard(c) && initial.indexOf(c) === i).slice(0, count));
  const [rank, setRank] = useState<string | null>(null);
  const [suit, setSuit] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [mode, setMode] = useState<"keys" | "deck">("keys");
  const [warning, setWarning] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    if (!open) return;
    // Drop anything that clashes with cards already in play so a fix can't re-add the clash.
    setCards(initial.filter((c, i) => isCard(c) && !used.includes(c) && initial.indexOf(c) === i).slice(0, count));
    setRank(null);
    setSuit(null);
    setWarning(null);
    done.current = false;
    try {
      const m = localStorage.getItem(MODE_KEY);
      if (m === "deck" || m === "keys") setMode(m);
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const taken = useMemo(() => new Set([...used, ...cards]), [used, cards]);

  const finish = useCallback(
    (next: Card[]) => {
      if (done.current) return;
      done.current = true;
      onConfirm(next);
    },
    [onConfirm],
  );

  const add = useCallback(
    (c: Card) => {
      setWarning(null);
      setCards((prev) => {
        if (prev.length >= count || prev.includes(c) || used.includes(c)) return prev;
        const next = [...prev, c];
        if (next.length === count) setTimeout(() => finish(next), 180);
        return next;
      });
      setRank(null);
      setSuit(null);
    },
    [count, used, finish],
  );

  const pickRank = (r: string) => (suit ? add(r + suit) : setRank(rank === r ? null : r));
  const pickSuit = (s: string) => (rank ? add(rank + s) : setSuit(suit === s ? null : s));

  // Laptop keyboard: rank keys (A K Q J T/0 9-2) and suit keys (s h d c), Backspace, Enter.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      const r = k === "0" || k === "1" ? "T" : k.toUpperCase();
      if (k === "backspace") {
        setCards((cs) => cs.slice(0, -1));
        return;
      }
      if (k === "enter" && cards.length === count) return finish(cards);
      if ("akqjt98765432".includes(k) || k === "0" || k === "1") {
        if (suit && !taken.has(r + suit)) add(r + suit);
        else setRank(r);
      } else if ("shdc".includes(k) && k.length === 1) {
        if (rank && !taken.has(rank + k)) add(rank + k);
        else setSuit(k);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, rank, suit, cards, count, taken, add, finish]);

  const switchMode = (m: "keys" | "deck") => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* ignore */
    }
  };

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
        <div className="flex items-center gap-1.5">
          <div className="flex overflow-hidden rounded-[7px] border border-rule text-[11px]">
            {(["keys", "deck"] as const).map((m) => (
              <button
                key={m}
                onClick={() => switchMode(m)}
                className={`press px-2.5 py-1.5 ${mode === m ? "bg-ink-3 text-text" : "text-text-3"}`}
              >
                {m === "keys" ? "Keys" : "All 52"}
              </button>
            ))}
          </div>
          <button
            onClick={() => setCamera((c) => !c)}
            className={`press flex items-center gap-1.5 rounded-[7px] border px-2.5 py-1.5 text-[11px] ${
              camera ? "border-brass text-brass" : "border-rule text-text-2"
            }`}
          >
            <CameraIcon size={14} /> Scan
          </button>
        </div>
      }
    >
      {camera && (
        <CameraCapture
          onDetected={(found) => {
            const problem = checkProposed(found, used);
            const fresh = [...new Set(found.filter((c) => isCard(c) && !used.includes(c)))].slice(0, count);
            setCards(fresh);
            setWarning(
              problem
                ? `${problem} · fix below before Done`
                : found.length > count
                  ? `Saw ${found.length} cards, kept ${count} · check them`
                  : null,
            );
          }}
        />
      )}

      <div className="mb-2 flex items-center gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            onClick={() => setCards((cs) => cs.filter((_, j) => j !== i))}
            aria-label={cards[i] ? `Remove ${cards[i]}` : `Slot ${i + 1}`}
          >
            <PlayingCard card={cards[i]} size="md" placeholder={String(i + 1)} />
          </button>
        ))}
        <span className="ml-2 text-[11px] leading-snug text-text-3">
          {cards.length < count
            ? mode === "deck"
              ? "Tap each card"
              : rank || suit
                ? "Now the " + (rank ? "suit" : "number")
                : "Number, then suit"
            : "Tap a card to remove"}
        </span>
      </div>

      {warning && (
        <div className="mb-2 rounded-[8px] border border-neg/40 bg-neg-dim px-2.5 py-1.5 text-[12px] text-neg">{warning}</div>
      )}

      {mode === "keys" ? (
        <>
          <div className="space-y-1.5">
            {RANK_ROWS.map((row, i) => (
              <div key={i} className="grid grid-cols-7 gap-1.5">
                {row.map((r) => (
                  <button
                    key={r}
                    onClick={() => pickRank(r)}
                    disabled={rankDisabled(r)}
                    className={`press num h-12 rounded-[9px] border text-[19px] font-semibold ${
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
                className={`press h-14 rounded-[9px] border text-[26px] ${suit === s ? "border-brass" : "border-rule"}`}
                style={{
                  color: `var(--suit-${s})`,
                  background: suit === s ? "rgb(var(--gold-rgb) / 0.35)" : "var(--card-face)",
                }}
                aria-label={s}
              >
                {SUIT_SYMBOLS[s]}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="space-y-1">
          {SUIT_ORDER.map((s) => (
            <div key={s} className="grid grid-cols-13 gap-[3px]" style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}>
              {RANKS_DESC.map((r) => {
                const c = r + s;
                const off = taken.has(c) || cards.length >= count;
                return (
                  <button
                    key={c}
                    onClick={() => add(c)}
                    disabled={off}
                    className="press flex h-[42px] flex-col items-center justify-center rounded-[5px] leading-none"
                    style={{ background: "var(--card-face)", color: `var(--suit-${s})` }}
                    aria-label={`${rankLabel(r)} of ${s}`}
                  >
                    <span className="num text-[13px] font-bold">{r === "T" ? "10" : r}</span>
                    <span className="text-[11px]">{SUIT_SYMBOLS[s]}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-1.5">
        <button
          onClick={() => {
            setCards([]);
            setWarning(null);
          }}
          className="press h-11 rounded-[9px] border border-rule bg-ink-1 text-[13px] text-text-2"
        >
          Clear
        </button>
        <button
          onClick={() => finish(cards)}
          disabled={cards.length !== count}
          className="press h-11 rounded-[9px] bg-brass text-[13px] font-semibold text-on-brass"
        >
          Done
        </button>
      </div>
      <p className="mt-2 hidden text-center text-[11px] text-text-3 sm:block">On a keyboard · type A K Q J T 9…2 then s h d c</p>
    </Sheet>
  );
}
