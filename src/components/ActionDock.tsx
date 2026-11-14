"use client";

import { useEffect, useMemo, useState } from "react";
import {
  type ActionInput,
  type Game,
  legalActions,
  nextStreetLabel,
  positions,
  potTotal,
  seatName,
  STREET_CARDS,
  NEXT_STREET,
} from "@/lib/poker/game";

interface Preset {
  label: string;
  to: number;
  allIn?: boolean;
}

/** Sizing buttons for the player to act. Every preset is one tap = one action. */
function buildPresets(g: Game): Preset[] {
  const legal = legalActions(g);
  if (!legal || !legal.canRaise) return [];
  const pot = potTotal(g);
  const { minTo, maxTo, toCall } = legal;
  const raw: Preset[] = [];

  if (legal.isBet) {
    for (const [label, f] of [["⅓", 1 / 3], ["½", 1 / 2], ["¾", 3 / 4], ["Pot", 1]] as const) {
      raw.push({ label, to: Math.round(pot * f) });
    }
  } else {
    const unopened = g.street === "preflop" && g.currentBet === g.config.bb;
    const mults = unopened ? [2.5, 3, 4] : [2.5, 3];
    for (const m of mults) raw.push({ label: `${m}×`, to: Math.round(g.currentBet * m) });
    // Pot-size raise: call, then raise the size of the pot after the call.
    raw.push({ label: "Pot", to: g.currentBet + pot + toCall });
  }

  const out: Preset[] = [];
  const seen = new Set<number>();
  for (const p of raw) {
    const to = Math.max(minTo, p.to);
    if (to >= maxTo || seen.has(to)) continue;
    seen.add(to);
    out.push({ ...p, to });
  }
  out.push({ label: "All-in", to: maxTo, allIn: true });
  return out;
}

export function ActionDock({
  game,
  canUndo,
  onAct,
  onShortcut,
  onUndo,
  onCustomAmount,
  onDeal,
  onSkipDeal,
  onAward,
  onNextHand,
}: {
  game: Game;
  canUndo: boolean;
  onAct: (a: ActionInput) => void;
  onShortcut: (mode: "fold" | "call") => void;
  onUndo: () => void;
  onCustomAmount: () => void;
  onDeal: () => void;
  onSkipDeal: () => void;
  onAward: (pot: number, winners: number[]) => void;
  onNextHand: () => void;
}) {
  const legal = legalActions(game);
  const presets = useMemo(() => buildPresets(game), [game]);
  const pos = positions(game);
  const hero = game.config.heroSeat;
  const heroIn = !game.players[hero].folded && !game.players[hero].out;

  // Keyboard: F fold · C check/call · 1-5 presets · R custom · Z undo · Space next.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (k === "z" && canUndo) return onUndo();
      if (game.phase === "betting" && legal) {
        if (k === "f") onAct({ type: "fold" });
        else if (k === "c" || k === "x") onAct({ type: legal.canCheck ? "check" : "call" });
        else if (k === "r") onCustomAmount();
        else if (/^[1-9]$/.test(k) && presets[+k - 1])
          onAct({ type: legal.isBet ? "bet" : "raise", to: presets[+k - 1].to });
      } else if (game.phase === "deal" && (k === "enter" || k === " ")) {
        e.preventDefault();
        onDeal();
      } else if (game.phase === "complete" && (k === "enter" || k === " ")) {
        e.preventDefault();
        onNextHand();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game, legal, presets, canUndo, onAct, onUndo, onCustomAmount, onDeal, onNextHand]);

  const undoBtn = (
    <button
      onClick={onUndo}
      disabled={!canUndo}
      className="press flex h-11 items-center justify-center gap-1.5 rounded-[8px] border border-rule bg-ink-1 px-3 text-[12px] text-text-2"
      aria-label="Undo last action"
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d="M5 3 2 6l3 3M2.5 6H10a4 4 0 0 1 0 8H7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      Undo
    </button>
  );

  // ---------------------------------------------------------- betting
  if (game.phase === "betting" && legal) {
    const p = game.players[legal.seat];
    const isHero = legal.seat === hero;
    return (
      <Dock>
        <div className="mb-2.5 flex items-end justify-between">
          <div>
            <div className="cap">To act</div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className={`text-[17px] font-semibold ${isHero ? "text-brass" : "text-text"}`}>
                {isHero ? "You" : seatName(legal.seat)}
              </span>
              <span className="text-[12px] font-medium tracking-[0.08em] text-text-3">{pos[legal.seat]}</span>
              <span className="num text-[12px] text-text-3">· {p.stack} behind</span>
            </div>
          </div>
          <div className="text-right">
            <div className="cap">{legal.toCall > 0 ? "To call" : "Street"}</div>
            <div className="num mt-0.5 text-[17px] text-text">
              {legal.toCall > 0 ? legal.toCall : game.street.toUpperCase()}
            </div>
          </div>
        </div>

        {presets.length > 0 && (
          <div className="mb-2 flex gap-1.5">
            {presets.map((pr, i) => (
              <button
                key={pr.label}
                onClick={() => onAct({ type: legal.isBet ? "bet" : "raise", to: pr.to })}
                className={`press flex h-[46px] min-w-0 flex-1 flex-col items-center justify-center rounded-[8px] border ${
                  pr.allIn ? "border-brass/50 bg-brass-dim" : "border-rule bg-ink-2"
                }`}
                aria-label={`${legal.isBet ? "Bet" : "Raise to"} ${pr.to}`}
                title={`Key ${i + 1}`}
              >
                <span className={`text-[10px] font-semibold tracking-[0.08em] ${pr.allIn ? "text-brass" : "text-text-3"}`}>
                  {pr.label.toUpperCase()}
                </span>
                <span className="num text-[14px] leading-tight text-text">{pr.to}</span>
              </button>
            ))}
            <button
              onClick={onCustomAmount}
              className="press flex h-[46px] w-11 shrink-0 flex-col items-center justify-center rounded-[8px] border border-rule bg-ink-2 text-text-2"
              aria-label="Custom amount"
              title="Key R"
            >
              <span className="text-[10px] font-semibold tracking-[0.08em] text-text-3">SIZE</span>
              <span className="text-[14px] leading-tight">#</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-[1fr_1.6fr] gap-1.5">
          <button
            onClick={() => onAct({ type: "fold" })}
            className="press h-[56px] rounded-[9px] border border-neg/40 bg-neg-dim text-[15px] font-semibold tracking-[0.1em] text-neg"
            title="Key F"
          >
            FOLD
          </button>
          <button
            onClick={() => onAct({ type: legal.canCheck ? "check" : "call" })}
            className="press flex h-[56px] items-center justify-center gap-2 rounded-[9px] border border-pos/40 bg-pos-dim text-[15px] font-semibold tracking-[0.1em] text-pos"
            title="Key C"
          >
            {legal.canCheck ? (
              "CHECK"
            ) : (
              <>
                {legal.toCall >= p.stack ? "CALL ALL-IN" : "CALL"}
                <span className="num font-medium">{legal.toCall}</span>
              </>
            )}
          </button>
        </div>

        <div className="mt-1.5 grid grid-cols-[auto_1fr_1fr] gap-1.5">
          {undoBtn}
          <button
            onClick={() => onShortcut("fold")}
            disabled={isHero}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
          >
            {heroIn ? "Folds → you" : "All fold"}
          </button>
          <button
            onClick={() => onShortcut("call")}
            disabled={isHero}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
          >
            {heroIn ? "Calls → you" : "All call"}
          </button>
        </div>
      </Dock>
    );
  }

  // ---------------------------------------------------------- deal next street
  if (game.phase === "deal") {
    const next = NEXT_STREET[game.street]!;
    const count = STREET_CARDS[next];
    return (
      <Dock>
        <div className="mb-3">
          <div className="cap">Betting closed · {game.street}</div>
          <div className="mt-0.5 text-[17px] font-semibold text-text">
            Deal the {nextStreetLabel(game).toLowerCase()}
            <span className="ml-2 text-[13px] font-normal text-text-3">
              {count} card{count > 1 ? "s" : ""}
            </span>
          </div>
        </div>
        <button
          onClick={onDeal}
          className="press flex h-[56px] w-full items-center justify-center gap-2 rounded-[9px] bg-brass text-[14px] font-semibold tracking-[0.12em] text-ink-0"
        >
          <CameraIcon /> SCAN OR PICK {nextStreetLabel(game).toUpperCase()}
        </button>
        <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-1.5">
          {undoBtn}
          <button
            onClick={onSkipDeal}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
          >
            Skip cards, keep tracking
          </button>
        </div>
      </Dock>
    );
  }

  // ---------------------------------------------------------- showdown
  if (game.phase === "showdown") {
    return (
      <Dock>
        <Showdown game={game} onAward={onAward} />
        <div className="mt-1.5 grid grid-cols-[auto] gap-1.5">{undoBtn}</div>
      </Dock>
    );
  }

  // ---------------------------------------------------------- hand complete
  return (
    <Dock>
      <div className="mb-3">
        <div className="cap">Hand #{game.handNo} complete</div>
        <div className="num mt-1 text-[17px] text-text">{game.result}</div>
      </div>
      <button
        onClick={onNextHand}
        className="press h-[56px] w-full rounded-[9px] bg-brass text-[14px] font-semibold tracking-[0.12em] text-ink-0"
      >
        NEXT HAND
      </button>
      <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-1.5">
        {undoBtn}
        <div className="flex items-center justify-end text-[11px] text-text-3">Dealer button moves left</div>
      </div>
    </Dock>
  );
}

function Dock({ children }: { children: React.ReactNode }) {
  return <div className="safe-bottom border-t border-rule bg-ink-0 px-4 pt-3">{children}</div>;
}

function Showdown({ game, onAward }: { game: Game; onAward: (pot: number, winners: number[]) => void }) {
  const [split, setSplit] = useState<number[]>([]);
  const [splitMode, setSplitMode] = useState(false);
  const idx = game.pots.findIndex((p) => !p.winners);
  if (idx < 0) return null;
  const pot = game.pots[idx];
  const hero = game.config.heroSeat;
  const name = game.pots.length > 1 ? (idx === 0 ? "Main pot" : `Side pot ${idx}`) : "Pot";

  const tap = (seat: number) => {
    if (!splitMode) return onAward(idx, [seat]);
    setSplit((s) => (s.includes(seat) ? s.filter((x) => x !== seat) : [...s, seat]));
  };

  return (
    <div>
      <div className="mb-2.5 flex items-end justify-between">
        <div>
          <div className="cap">Showdown · who won?</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-[17px] font-semibold text-text">{name}</span>
            <span className="num text-[17px] text-brass">{pot.amount}</span>
          </div>
        </div>
        <button
          onClick={() => {
            setSplitMode((m) => !m);
            setSplit([]);
          }}
          className={`press rounded-[6px] border px-2.5 py-1.5 text-[11px] font-semibold tracking-[0.08em] ${
            splitMode ? "border-brass text-brass" : "border-rule text-text-3"
          }`}
        >
          SPLIT
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {pot.eligible.map((s) => (
          <button
            key={s}
            onClick={() => tap(s)}
            className={`press h-[52px] rounded-[9px] border text-[14px] font-semibold ${
              split.includes(s) ? "border-brass bg-brass-dim text-brass" : "border-rule bg-ink-2 text-text"
            }`}
          >
            {s === hero ? "YOU" : seatName(s)}
          </button>
        ))}
      </div>
      {splitMode && (
        <button
          disabled={split.length < 2}
          onClick={() => {
            onAward(idx, split);
            setSplit([]);
            setSplitMode(false);
          }}
          className="press mt-1.5 h-11 w-full rounded-[8px] bg-brass text-[13px] font-semibold tracking-[0.1em] text-ink-0"
        >
          SPLIT {split.length > 1 ? `${split.length} WAYS` : ""}
        </button>
      )}
    </div>
  );
}

export function CameraIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M2 5.5A1.5 1.5 0 0 1 3.5 4h1.3l1-1.5h4.4l1 1.5h1.3A1.5 1.5 0 0 1 14 5.5v6A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-6Z"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle cx="8" cy="8.5" r="2.4" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
