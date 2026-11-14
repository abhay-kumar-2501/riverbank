"use client";

import { useEffect, useMemo, useState } from "react";
import { positionPlain, seatLabel, STREET_CARDS_PLAIN } from "@/lib/copy";
import {
  type ActionInput,
  type Game,
  legalActions,
  NEXT_STREET,
  positions,
  potTotal,
} from "@/lib/poker/game";

interface Preset {
  word: string;
  to: number;
  allIn?: boolean;
}

/** Sizing buttons for whoever is acting. One tap records the bet. */
function buildPresets(g: Game): Preset[] {
  const legal = legalActions(g);
  if (!legal || !legal.canRaise) return [];
  const pot = potTotal(g);
  const { minTo, maxTo, toCall } = legal;
  const raw: Preset[] = [];

  if (legal.isBet) {
    raw.push({ word: "Small", to: Math.round(pot / 3) });
    raw.push({ word: "Half pot", to: Math.round(pot / 2) });
    raw.push({ word: "Pot", to: pot });
  } else {
    const unopened = g.street === "preflop" && g.currentBet === g.config.bb;
    raw.push({ word: unopened ? "Small" : "Min", to: unopened ? Math.round(g.currentBet * 2.5) : minTo });
    raw.push({ word: "Normal", to: g.currentBet * 3 });
    // Pot-size raise: call, then add the size of the pot after the call.
    raw.push({ word: "Pot", to: g.currentBet + pot + toCall });
  }

  const out: Preset[] = [];
  const seen = new Set<number>();
  for (const p of raw) {
    const to = Math.max(minTo, p.to);
    if (to >= maxTo || seen.has(to)) continue;
    seen.add(to);
    out.push({ ...p, to });
  }
  out.push({ word: "All-in", to: maxTo, allIn: true });
  return out;
}

export function ActionDock({
  game,
  canUndo,
  suggestion,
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
  /** Suggested action for the hero, highlighted when it's their turn. */
  suggestion: "fold" | "check" | "call" | "bet" | "raise" | null;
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

  // Keyboard (laptop): F fold · C check/call · 1-5 sizes · R other amount · Z undo · Enter next.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (k === "z" && canUndo) return onUndo();
      if (game.phase === "betting" && legal) {
        if (k === "f") onAct({ type: "fold" });
        else if (k === "c" || k === "x") onAct({ type: legal.canCheck ? "check" : "call" });
        else if (k === "r") onCustomAmount();
        else if (/^[1-9]$/.test(k) && presets[+k - 1])
          onAct({ type: legal.isBet ? "bet" : "raise", to: presets[+k - 1].to });
      } else if ((k === "enter" || k === " ") && (game.phase === "deal" || game.phase === "complete")) {
        e.preventDefault();
        if (game.phase === "deal") onDeal();
        else onNextHand();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game, legal, presets, canUndo, onAct, onUndo, onCustomAmount, onDeal, onNextHand]);

  const undoBtn = (
    <button
      onClick={onUndo}
      disabled={!canUndo}
      className="press flex h-11 items-center justify-center gap-1.5 rounded-[8px] border border-rule bg-ink-1 px-3 text-[13px] text-text-2"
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
    const tip = isHero ? suggestion : null;
    const tipRaise = tip === "bet" || tip === "raise";
    const tipCall = tip === "call" || tip === "check";
    return (
      <Dock>
        <div className="mb-2.5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className={`text-[18px] font-semibold leading-tight ${isHero ? "text-brass" : "text-text"}`}>
              {isHero ? "Your turn" : `What did ${seatLabel(legal.seat, hero)} do?`}
            </div>
            <div className="mt-0.5 truncate text-[12px] text-text-3">
              {[positionPlain(pos[legal.seat]), `${p.stack} chips left`].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[11px] text-text-3">{legal.toCall > 0 ? "Costs to stay in" : "No bet yet"}</div>
            <div className="num text-[18px] leading-tight text-text">{legal.toCall > 0 ? legal.toCall : "0"}</div>
          </div>
        </div>

        {presets.length > 0 && (
          <div className={`-mx-1.5 mb-1.5 rounded-[12px] px-1.5 pb-1.5 pt-1 ${tipRaise ? "ring-1 ring-brass" : ""}`}>
            <div className="mb-1 flex items-center justify-between text-[11px] text-text-3">
              <span>{legal.isBet ? "Or bet" : "Or raise to"}</span>
              {tipRaise && <SuggestedTag />}
            </div>
            <div className="flex gap-1.5">
              {presets.map((pr, i) => (
                <button
                  key={pr.word}
                  onClick={() => onAct({ type: legal.isBet ? "bet" : "raise", to: pr.to })}
                  className={`press flex h-[48px] min-w-0 flex-1 flex-col items-center justify-center rounded-[8px] border ${
                    pr.allIn ? "border-brass/50 bg-brass-dim" : "border-rule bg-ink-2"
                  }`}
                  aria-label={`${legal.isBet ? "Bet" : "Raise to"} ${pr.to}`}
                  title={`Key ${i + 1}`}
                >
                  <span className="num text-[15px] leading-tight text-text">{pr.to}</span>
                  <span className={`text-[10px] ${pr.allIn ? "text-brass" : "text-text-3"}`}>{pr.word}</span>
                </button>
              ))}
              <button
                onClick={onCustomAmount}
                className="press flex h-[48px] w-[52px] shrink-0 flex-col items-center justify-center rounded-[8px] border border-rule bg-ink-2"
                title="Key R"
              >
                <span className="text-[15px] leading-tight text-text-2">#</span>
                <span className="text-[10px] text-text-3">Other</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-[1fr_1.5fr] gap-1.5">
          <BigButton
            onClick={() => onAct({ type: "fold" })}
            tone="neg"
            title="Fold"
            sub="Give up the hand"
            suggested={tip === "fold"}
          />
          <BigButton
            onClick={() => onAct({ type: legal.canCheck ? "check" : "call" })}
            tone="pos"
            title={
              legal.canCheck
                ? "Check"
                : legal.toCall >= p.stack
                  ? `Call all-in ${legal.toCall}`
                  : `Call ${legal.toCall}`
            }
            sub={legal.canCheck ? "Pass, no bet" : "Match the bet"}
            suggested={tipCall}
          />
        </div>

        <div className="mt-1.5 grid grid-cols-[auto_1fr_1fr] gap-1.5">
          {undoBtn}
          <button
            onClick={() => onShortcut("fold")}
            disabled={isHero}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 px-1 text-[12px] leading-tight text-text-2"
          >
            {heroIn ? "All fold to me" : "Everyone folds"}
          </button>
          <button
            onClick={() => onShortcut("call")}
            disabled={isHero}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 px-1 text-[12px] leading-tight text-text-2"
          >
            {heroIn ? "All call to me" : "Everyone calls"}
          </button>
        </div>
      </Dock>
    );
  }

  // ---------------------------------------------------------- deal next street
  if (game.phase === "deal") {
    const next = NEXT_STREET[game.street]!;
    const name = next[0].toUpperCase() + next.slice(1);
    return (
      <Dock>
        <div className="mb-3">
          <div className="text-[12px] text-text-3">Betting round finished</div>
          <div className="mt-0.5 text-[18px] font-semibold text-text">Now add the {next}</div>
          <div className="text-[12px] text-text-3">{STREET_CARDS_PLAIN[next]}</div>
        </div>
        <button
          onClick={onDeal}
          className="press flex h-[56px] w-full items-center justify-center gap-2 rounded-[10px] bg-brass text-[15px] font-semibold text-ink-0"
        >
          <CameraIcon /> Scan or pick the {name.toLowerCase()}
        </button>
        <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-1.5">
          {undoBtn}
          <button
            onClick={onSkipDeal}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
          >
            Skip, I didn&apos;t see the cards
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
        <div className="text-[12px] text-text-3">Hand {game.handNo} is over</div>
        <div className="num mt-0.5 text-[18px] text-text">{game.result}</div>
      </div>
      <button
        onClick={onNextHand}
        className="press h-[56px] w-full rounded-[10px] bg-brass text-[15px] font-semibold text-ink-0"
      >
        Start next hand
      </button>
      <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-1.5">
        {undoBtn}
        <div className="flex items-center justify-end text-[11px] text-text-3">The dealer moves one seat left</div>
      </div>
    </Dock>
  );
}

function Dock({ children }: { children: React.ReactNode }) {
  return <div className="safe-bottom border-t border-rule bg-ink-0 px-4 pt-3">{children}</div>;
}

function SuggestedTag() {
  return (
    <span className="flex items-center gap-1 text-[10px] font-semibold tracking-[0.06em] text-brass">
      <span className="h-1.5 w-1.5 rounded-full bg-brass" /> SUGGESTED
    </span>
  );
}

function BigButton({
  onClick,
  tone,
  title,
  sub,
  suggested,
}: {
  onClick: () => void;
  tone: "neg" | "pos";
  title: string;
  sub: string;
  suggested: boolean;
}) {
  const colors =
    tone === "neg" ? "border-neg/40 bg-neg-dim text-neg" : "border-pos/40 bg-pos-dim text-pos";
  return (
    <button
      onClick={onClick}
      className={`press relative flex h-[58px] flex-col items-center justify-center rounded-[10px] border ${colors} ${
        suggested ? "ring-1 ring-brass ring-offset-2 ring-offset-ink-0" : ""
      }`}
      title={tone === "neg" ? "Key F" : "Key C"}
    >
      <span className="text-[16px] font-semibold leading-tight tabular-nums">{title}</span>
      <span className="text-[11px] opacity-75">{sub}</span>
      {suggested && (
        <span className="absolute -top-2 right-2 rounded-full bg-brass px-1.5 text-[9px] font-bold leading-[15px] tracking-[0.06em] text-ink-0">
          SUGGESTED
        </span>
      )}
    </button>
  );
}

function Showdown({ game, onAward }: { game: Game; onAward: (pot: number, winners: number[]) => void }) {
  const [split, setSplit] = useState<number[]>([]);
  const [splitMode, setSplitMode] = useState(false);
  const idx = game.pots.findIndex((p) => !p.winners);
  if (idx < 0) return null;
  const pot = game.pots[idx];
  const hero = game.config.heroSeat;
  const multi = game.pots.length > 1;
  const name = multi ? (idx === 0 ? "the main pot" : `side pot ${idx}`) : "the pot";

  const tap = (seat: number) => {
    if (!splitMode) return onAward(idx, [seat]);
    setSplit((s) => (s.includes(seat) ? s.filter((x) => x !== seat) : [...s, seat]));
  };

  return (
    <div>
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <div>
          <div className="text-[12px] text-text-3">Cards are shown</div>
          <div className="mt-0.5 text-[18px] font-semibold text-text">
            Who won {name}? <span className="num text-brass">{pot.amount}</span>
          </div>
          {multi && <div className="text-[11px] text-text-3">Only players who put in enough chips can win this one.</div>}
        </div>
        <button
          onClick={() => {
            setSplitMode((m) => !m);
            setSplit([]);
          }}
          className={`press shrink-0 rounded-[7px] border px-2.5 py-1.5 text-[12px] ${
            splitMode ? "border-brass text-brass" : "border-rule text-text-2"
          }`}
        >
          It&apos;s a tie
        </button>
      </div>
      {splitMode && <div className="mb-1.5 text-[12px] text-text-3">Tap everyone who tied, then split.</div>}
      <div className="grid grid-cols-3 gap-1.5">
        {pot.eligible.map((s) => (
          <button
            key={s}
            onClick={() => tap(s)}
            className={`press h-[52px] rounded-[10px] border text-[14px] font-medium ${
              split.includes(s) ? "border-brass bg-brass-dim text-brass" : "border-rule bg-ink-2 text-text"
            }`}
          >
            {seatLabel(s, hero)}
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
          className="press mt-1.5 h-11 w-full rounded-[8px] bg-brass text-[14px] font-semibold text-ink-0"
        >
          Split {split.length > 1 ? `${split.length} ways` : ""}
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
