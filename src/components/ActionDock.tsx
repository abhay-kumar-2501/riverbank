"use client";

import { useEffect, useMemo, useState } from "react";
import { movePlain, positionPlain, seatLabel, STREET_CARDS_PLAIN } from "@/lib/copy";
import {
  type ActionInput,
  type Game,
  actingOrder,
  legalActions,
  NEXT_STREET,
  positions,
  potTotal,
} from "@/lib/poker/game";
import { useMoney } from "@/lib/money";
import type { AnalyzeResponse } from "@/lib/useAnalysis";

type Advice = AnalyzeResponse["advice"];

interface Preset {
  word: string;
  to: number;
  allIn?: boolean;
}

/** Sizing buttons shown after tapping Raise / Bet. One tap records the amount. */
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

/** Turns the engine's advice into a concrete, legal move for the current spot. */
function suggestedMove(
  g: Game,
  advice: Advice,
  m: (n: number) => string,
): { input: ActionInput; text: string } | null {
  const legal = legalActions(g);
  if (!legal) return null;
  const p = g.players[legal.seat];
  const callText = legal.toCall >= p.stack ? `All-in ${m(legal.toCall)}` : `Call ${m(legal.toCall)}`;
  switch (advice.action) {
    case "fold":
      return legal.canCheck ? { input: { type: "check" }, text: "Check" } : { input: { type: "fold" }, text: "Fold" };
    case "check":
      return legal.canCheck ? { input: { type: "check" }, text: "Check" } : null;
    case "call":
      return legal.canCheck ? { input: { type: "check" }, text: "Check" } : { input: { type: "call" }, text: callText };
    case "bet":
    case "raise": {
      if (!legal.canRaise) return legal.canCheck ? null : { input: { type: "call" }, text: callText };
      // sizeTo = chips to add now, so the street total is what's already in plus that.
      const fallback = legal.isBet ? Math.round(potTotal(g) * 0.66) : g.currentBet * 3;
      const raw = advice.sizeTo != null ? p.bet + advice.sizeTo : fallback;
      const to = Math.min(legal.maxTo, Math.max(legal.minTo, Math.round(raw)));
      const text = to >= legal.maxTo ? `All-in ${m(legal.maxTo)}` : legal.isBet ? `Bet ${m(to)}` : `Raise to ${m(to)}`;
      return { input: { type: legal.isBet ? "bet" : "raise", to }, text };
    }
  }
}

export function ActionDock({
  game,
  canUndo,
  advice,
  adviceReady,
  learned = false,
  tips = false,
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
  /** Engine advice for the hero's current spot, if any. */
  advice: Advice | null;
  /** False while the advice is being recalculated for the latest move. */
  adviceReady: boolean;
  /** The advice comes from the model trained on practice hands. */
  learned?: boolean;
  /** Show a short beginner tip for the current step. */
  tips?: boolean;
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
  const [sizing, setSizing] = useState(false);
  const [slider, setSlider] = useState(0);
  const m = useMoney();

  // Close the sizing row whenever a move is recorded or undone.
  const moveCount = game.log.length;
  useEffect(() => {
    setSizing(false);
    setSlider(0);
  }, [moveCount, game.handNo]);

  const isHeroTurn = game.phase === "betting" && legal?.seat === hero;
  const suggested = isHeroTurn && advice ? suggestedMove(game, advice, m) : null;

  // Keyboard (laptop): S suggested · F fold · C check/call · R raise · 1-5 sizes · Z undo · Enter next.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (k === "z" && canUndo) return onUndo();
      if (k === "escape") return setSizing(false);
      if (game.phase === "betting" && legal) {
        if (k === "s" && suggested && adviceReady) onAct(suggested.input);
        else if (k === "f") onAct({ type: "fold" });
        else if (k === "c" || k === "x") onAct({ type: legal.canCheck ? "check" : "call" });
        else if (k === "r" && legal.canRaise) setSizing(true);
        else if (sizing && /^[1-9]$/.test(k) && presets[+k - 1])
          onAct({ type: legal.isBet ? "bet" : "raise", to: presets[+k - 1].to });
      } else if ((k === "enter" || k === " ") && (game.phase === "deal" || game.phase === "complete")) {
        e.preventDefault();
        if (game.phase === "deal") onDeal();
        else onNextHand();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game, legal, presets, sizing, suggested, adviceReady, canUndo, onAct, onUndo, onDeal, onNextHand]);

  const lastMove = [...game.log].reverse().find((e) => e.type !== "post" || game.log.length <= 2);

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
    const raiseWord = legal.isBet ? "Bet" : "Raise";
    const order = actingOrder(game);
    const turnsAway = order.indexOf(hero);
    const sliderStep = Math.max(1, Math.round(game.config.bb / 2));
    const sliderVal = Math.min(legal.maxTo, Math.max(legal.minTo, slider || presets[0]?.to || legal.minTo));
    return (
      <Dock>
        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
          <span className="flex min-w-0 items-center gap-1.5 truncate text-text-3">
            {lastMove && (
              <>
                <Check /> {movePlain(lastMove, hero, m, game.names)}
              </>
            )}
          </span>
          {heroIn && turnsAway > 0 && (
            <span className="shrink-0 font-medium text-brass">
              {turnsAway} {turnsAway === 1 ? "player acts" : "players act"} before you
            </span>
          )}
        </div>
        <UpNext order={order} hero={hero} names={game.names} />
        {tips && <Tip>{isHeroTurn ? "Followed the gold card? Tap I did this" : "Same chips as the bet = Call · more chips = Raise"}</Tip>}

        <div className="mb-2.5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className={`text-[19px] font-semibold leading-tight ${isHeroTurn ? "text-brass" : "text-text"}`}>
              {isHeroTurn ? "Your move" : `${seatLabel(legal.seat, hero, game.names)}'s move`}
            </div>
            <div className="mt-0.5 truncate text-[12px] text-text-3">
              {[positionPlain(pos[legal.seat]), `${m(p.stack)} left`].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[11px] text-text-3">{legal.toCall > 0 ? "To stay in" : "No bet yet"}</div>
            <div className="num text-[19px] leading-tight text-text">{m(legal.toCall)}</div>
          </div>
        </div>

        {isHeroTurn && heroIn && (
          <SuggestionCard
            advice={advice}
            move={suggested}
            ready={adviceReady}
            learned={learned}
            onDo={() => suggested && onAct(suggested.input)}
          />
        )}

        {isHeroTurn && suggested && (
          <div className="mb-1.5 mt-2.5 text-[11px] text-text-3">Or record what you did</div>
        )}

        {sizing ? (
          <div className="rounded-[12px] border border-rule bg-ink-1 p-1.5">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-[12px] text-text-2">{legal.isBet ? "Bet how much?" : "Raise to how much?"}</span>
              <button onClick={() => setSizing(false)} className="press rounded-[6px] px-2 py-1 text-[12px] text-text-3">
                Cancel
              </button>
            </div>
            <div className="flex gap-1.5">
              {presets.map((pr, i) => (
                <button
                  key={pr.word}
                  onClick={() => onAct({ type: legal.isBet ? "bet" : "raise", to: pr.to })}
                  className={`press flex h-[56px] min-w-0 flex-1 flex-col items-center justify-center rounded-[9px] border ${
                    pr.allIn ? "border-brass/50 bg-brass-dim" : "border-rule bg-ink-2"
                  }`}
                  aria-label={`${legal.isBet ? "Bet" : "Raise to"} ${m(pr.to)}`}
                  title={`Key ${i + 1}`}
                >
                  <span className="num text-[15px] leading-tight text-text">{m(pr.to)}</span>
                  <span className={`text-[10px] ${pr.allIn ? "text-brass" : "text-text-3"}`}>{pr.word}</span>
                </button>
              ))}
              <button
                onClick={onCustomAmount}
                className="press flex h-[56px] w-[52px] shrink-0 flex-col items-center justify-center rounded-[9px] border border-rule bg-ink-2"
              >
                <span className="text-[16px] leading-tight text-text-2">#</span>
                <span className="text-[10px] text-text-3">Type</span>
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2 px-1">
              <input
                type="range"
                min={legal.minTo}
                max={legal.maxTo}
                step={sliderStep}
                value={sliderVal}
                onChange={(e) => setSlider(Number(e.target.value))}
                className="h-6 min-w-0 flex-1 accent-[var(--brass)]"
                aria-label="Slide to choose an amount"
              />
              <button
                onClick={() => onAct({ type: legal.isBet ? "bet" : "raise", to: sliderVal })}
                className="press num h-10 shrink-0 rounded-[8px] bg-brass px-3 text-[13px] font-semibold text-on-brass"
              >
                {legal.isBet ? "Bet" : "Raise to"} {m(sliderVal)}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            <MoveButton onClick={() => onAct({ type: "fold" })} tone="neg" title="Fold" sub="Give up" hint="F" />
            <MoveButton
              onClick={() => onAct({ type: legal.canCheck ? "check" : "call" })}
              tone="pos"
              title={legal.canCheck ? "Check" : legal.toCall >= p.stack ? "All-in" : "Call"}
              amount={legal.canCheck ? undefined : m(legal.toCall)}
              sub={legal.canCheck ? "Pass" : "Match the bet"}
              hint="C"
            />
            <MoveButton
              onClick={() => setSizing(true)}
              disabled={!legal.canRaise}
              tone="brass"
              title={raiseWord}
              sub="Choose amount"
              hint="R"
            />
          </div>
        )}

        <div className="mt-1.5 grid grid-cols-[auto_1fr_1fr] gap-1.5">
          {undoBtn}
          <button
            onClick={() => onShortcut("fold")}
            disabled={isHeroTurn}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 px-1 text-[12px] leading-tight text-text-2"
          >
            {heroIn ? "All fold to me" : "Everyone folds"}
          </button>
          <button
            onClick={() => onShortcut("call")}
            disabled={isHeroTurn}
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
    return (
      <Dock>
        {tips && <Tip>The dealer turns cards face up · scan them or tap them in</Tip>}
        <div className="mb-3">
          <div className="text-[12px] text-text-3">Betting round over</div>
          <div className="mt-0.5 text-[19px] font-semibold text-text">Add the {next}</div>
          <div className="text-[12px] text-text-3">{STREET_CARDS_PLAIN[next]}</div>
        </div>
        <button
          onClick={onDeal}
          className="press flex h-[56px] w-full items-center justify-center gap-2 rounded-[10px] bg-brass text-[15px] font-semibold text-on-brass"
        >
          <CameraIcon /> Scan or pick the {next}
        </button>
        <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-1.5">
          {undoBtn}
          <button
            onClick={onSkipDeal}
            className="press h-11 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
          >
            Skip · cards not seen
          </button>
        </div>
      </Dock>
    );
  }

  // ---------------------------------------------------------- showdown
  if (game.phase === "showdown") {
    return (
      <Dock>
        {tips && <Tip>Players show their cards · tap whoever has the best hand</Tip>}
        <Showdown game={game} onAward={onAward} />
        <div className="mt-1.5 grid grid-cols-[auto] gap-1.5">{undoBtn}</div>
      </Dock>
    );
  }

  // ---------------------------------------------------------- hand complete
  return (
    <Dock>
      <div className="mb-3">
        <div className="flex items-center justify-between text-[12px] text-text-3">
          <span>Hand {game.handNo} over</span>
          {!!game.session?.handDecisions && (
            <span className="text-brass">
              Followed {game.session.handFollowed} of {game.session.handDecisions}{" "}
              {game.session.handDecisions === 1 ? "suggestion" : "suggestions"}
            </span>
          )}
        </div>
        <div className="num mt-0.5 text-[19px] text-text">
          {game.payouts?.length
            ? game.payouts
                .map((w) => `${seatLabel(w.seat, hero, game.names)} ${w.seat === hero ? "win" : "wins"} ${m(w.amount)}`)
                .join(" · ")
            : game.result}
        </div>
      </div>
      {game.players.filter((p) => p.stack > 0).length < 2 && (
        <div className="mb-2 rounded-[9px] border border-neg/40 bg-neg-dim px-3 py-2 text-[12px] text-neg">
          Fewer than two players have money · tap a seat to add some
        </div>
      )}
      <button
        onClick={onNextHand}
        className="press h-[56px] w-full rounded-[10px] bg-brass text-[15px] font-semibold text-on-brass"
      >
        Start next hand
      </button>
      <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-1.5">
        {undoBtn}
        <div className="flex items-center justify-end text-[11px] text-text-3">Dealer moves one seat left</div>
      </div>
    </Dock>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-start gap-2 rounded-[9px] bg-brass-dim px-2.5 py-1.5 text-[11.5px] leading-snug text-text-2">
      <span className="mt-px text-brass">✦</span>
      <span>{children}</span>
    </div>
  );
}

/** Who acts next, left to right. The current player is first. */
function UpNext({ order, hero, names }: { order: number[]; hero: number; names?: string[] }) {
  if (order.length < 2) return null;
  return (
    <div className="mb-2 flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px] [scrollbar-width:none]">
      <span className="mr-0.5 shrink-0 text-text-3">Up next</span>
      {order.slice(0, 6).map((seat, i) => (
        <span key={seat} className="flex shrink-0 items-center gap-1">
          {i > 0 && <span className="text-text-3">›</span>}
          <span
            className={`rounded-full border px-2 leading-[20px] ${
              i === 0
                ? "border-brass bg-brass-dim text-text"
                : seat === hero
                  ? "border-brass/60 text-brass"
                  : "border-rule text-text-2"
            }`}
          >
            {seatLabel(seat, hero, names)}
          </span>
        </span>
      ))}
    </div>
  );
}

function Dock({ children }: { children: React.ReactNode }) {
  return <div className="safe-bottom border-t border-rule bg-ink-0 px-4 pt-2.5">{children}</div>;
}

/** The engine's recommendation, plus a one-tap "Do it" that records it as your move. */
function SuggestionCard({
  advice,
  move,
  ready,
  learned = false,
  onDo,
}: {
  advice: Advice | null;
  move: { text: string } | null;
  ready: boolean;
  learned?: boolean;
  onDo: () => void;
}) {
  if (!advice || !move) {
    return (
      <div className="rounded-[12px] border border-dashed border-rule-strong px-3 py-2.5 text-[12px] text-text-3">
        {advice ? "No suggestion for this spot" : "Add your 2 cards for a suggestion"}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-[12px] border border-brass/40 bg-brass-dim py-2 pl-3 pr-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-brass">
          SUGGESTED
          {advice.kind && advice.kind !== "value" && (
            <span className="rounded-full border border-brass/50 px-1.5 text-[9px] tracking-[0.06em]">
              {advice.kind === "bluff" ? "BLUFF" : "BET ON A DRAW"}
            </span>
          )}
          {learned && (
            <span className="rounded-full border border-brass/50 px-1.5 text-[9px] tracking-[0.06em]">FROM PRACTICE HANDS</span>
          )}
        </div>
        <div className="num text-[16px] font-semibold leading-tight text-text">{move.text}</div>
        <div className="line-clamp-2 text-[11px] leading-snug text-text-2">{advice.reason}</div>
      </div>
      <button
        onClick={onDo}
        disabled={!ready}
        className="press flex h-[46px] shrink-0 items-center gap-1.5 rounded-[9px] bg-brass px-4 text-[14px] font-semibold text-on-brass"
        title="Key S"
      >
        <Check /> I did this
      </button>
    </div>
  );
}

function MoveButton({
  onClick,
  tone,
  title,
  amount,
  sub,
  hint,
  disabled,
}: {
  onClick: () => void;
  tone: "neg" | "pos" | "brass";
  title: string;
  amount?: string;
  sub: string;
  hint: string;
  disabled?: boolean;
}) {
  const colors = {
    neg: "border-neg/40 bg-neg-dim text-neg",
    pos: "border-pos/40 bg-pos-dim text-pos",
    brass: "border-brass/45 bg-brass-dim text-brass",
  }[tone];
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`press flex h-[62px] flex-col items-center justify-center rounded-[10px] border ${colors}`}
      title={`Key ${hint}`}
    >
      <span className="flex items-baseline gap-1.5 text-[16px] font-semibold leading-tight">
        {title}
        {amount != null && <span className="num font-medium">{amount}</span>}
      </span>
      <span className="text-[11px] opacity-75">{sub}</span>
    </button>
  );
}

function Check() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path d="m3 8.5 3.2 3L13 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Showdown({ game, onAward }: { game: Game; onAward: (pot: number, winners: number[]) => void }) {
  const [split, setSplit] = useState<number[]>([]);
  const [splitMode, setSplitMode] = useState(false);
  const m = useMoney();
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
          <div className="text-[12px] text-text-3">Showdown</div>
          <div className="mt-0.5 text-[19px] font-semibold text-text">
            Winner of {name} <span className="num text-brass">{m(pot.amount)}</span>
          </div>
          {multi && <div className="text-[11px] text-text-3">Only for players who matched this amount</div>}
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
          Tie · split
        </button>
      </div>
      {splitMode && <div className="mb-1.5 text-[12px] text-text-3">Tap everyone who tied</div>}
      <div className="grid grid-cols-3 gap-1.5">
        {pot.eligible.map((s) => (
          <button
            key={s}
            onClick={() => tap(s)}
            className={`press h-[52px] rounded-[10px] border text-[14px] font-medium ${
              split.includes(s) ? "border-brass bg-brass-dim text-brass" : "border-rule bg-ink-2 text-text"
            }`}
          >
            {seatLabel(s, hero, game.names)}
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
          className="press mt-1.5 h-11 w-full rounded-[8px] bg-brass text-[14px] font-semibold text-on-brass"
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
