"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Card } from "@/lib/poker/cards";
import {
  type ActionInput,
  act,
  awardPot,
  createGame,
  dealNext,
  type Game,
  legalActions,
  NEXT_STREET,
  potTotal,
  runUntilHero,
  seatName,
  setBoard,
  setHeroCards,
  setStack,
  startHand,
  STREET_CARDS,
  toCallFor,
} from "@/lib/poker/game";
import { useAnalysis } from "@/lib/useAnalysis";
import { ActionDock } from "./ActionDock";
import { CardPicker } from "./CardPicker";
import { HeroHud } from "./HeroHud";
import { NumberPad } from "./NumberPad";
import { Setup, type SetupResult } from "./Setup";
import { TableView } from "./TableView";

const STORAGE_KEY = "holdem-desk:v1";
const MAX_UNDO = 300;

interface Saved {
  setup: SetupResult;
  game: Game;
}

type Picker = { kind: "hero" } | { kind: "deal" } | { kind: "board" } | null;

export function App() {
  const [setup, setSetup] = useState<SetupResult | null>(null);
  const [{ game, past }, setHistory] = useState<{ game: Game | null; past: Game[] }>({
    game: null,
    past: [],
  });
  const setGame = (g: Game) => setHistory({ game: g, past: [] });
  const [hydrated, setHydrated] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [picker, setPicker] = useState<Picker>(null);
  const [sizing, setSizing] = useState(false);
  const [stackSeat, setStackSeat] = useState<number | null>(null);

  // Restore the session after a refresh or a locked phone.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = JSON.parse(raw) as Saved;
        setSetup(s.setup);
        setGame(s.game);
      }
    } catch {
      /* storage unavailable: start fresh */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || !game || !setup) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ setup, game } satisfies Saved));
    } catch {
      /* ignore */
    }
  }, [hydrated, game, setup]);

  /** Every change goes through here so it can be undone. */
  const commit = useCallback((fn: (g: Game) => Game) => {
    setHistory((h) => {
      if (!h.game) return h;
      const next = fn(h.game);
      if (next === h.game) return h;
      return { game: next, past: [...h.past.slice(-MAX_UNDO + 1), h.game] };
    });
  }, []);

  const undo = useCallback(() => {
    setHistory((h) =>
      h.past.length ? { game: h.past[h.past.length - 1], past: h.past.slice(0, -1) } : h,
    );
  }, []);

  const hero = game?.config.heroSeat ?? 0;
  const heroP = game?.players[hero];

  const analysisInput = useMemo(() => {
    if (!game || !heroP || game.hero.length !== 2 || heroP.folded || heroP.out) return null;
    if (![0, 3, 4, 5].includes(game.board.length)) return null;
    const opponents = game.players.filter((p) => p.seat !== hero && !p.folded && !p.out).length;
    if (opponents < 1) return null;
    return {
      hero: game.hero,
      board: game.board,
      opponents,
      pot: potTotal(game),
      toCall: game.phase === "betting" ? toCallFor(game, hero) : 0,
      heroStack: heroP.stack,
    };
  }, [game, heroP, hero]);

  const analysis = useAnalysis(analysisInput);

  if (!hydrated) return <div className="h-[100dvh] bg-ink-0" />;

  if (!game || !setup || showSetup) {
    return (
      <Setup
        initial={setup}
        onStart={(r) => {
          setSetup(r);
          setGame(createGame(r.config, r.button));
          setShowSetup(false);
        }}
      />
    );
  }

  const legal = legalActions(game);
  const opponents = game.players.filter((p) => p.seat !== hero && !p.folded && !p.out).length;
  const nextStreet = NEXT_STREET[game.street];

  const pickerProps = (() => {
    if (picker?.kind === "hero")
      return { title: "Your cards", count: 2, initial: game.hero, used: game.board };
    if (picker?.kind === "deal" && nextStreet)
      return {
        title: nextStreet[0].toUpperCase() + nextStreet.slice(1),
        count: STREET_CARDS[nextStreet],
        initial: [],
        used: [...game.hero, ...game.board],
      };
    if (picker?.kind === "board" && game.board.length)
      return { title: "Edit board", count: game.board.length, initial: game.board, used: game.hero };
    return null;
  })();

  return (
    <main className="mx-auto flex h-[100dvh] max-w-[520px] flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
      <header className="flex h-11 shrink-0 items-center justify-between px-4">
        <div className="flex items-baseline gap-3">
          <span className="text-[11px] font-semibold tracking-[0.22em] text-text">HAND {game.handNo}</span>
          <span className="num text-[11px] text-text-3">
            {game.config.sb}/{game.config.bb}
          </span>
          <span className="cap">{game.phase === "complete" ? "done" : game.street}</span>
        </div>
        <button
          onClick={() => setShowSetup(true)}
          className="press rounded-[6px] border border-rule px-2.5 py-1 text-[11px] font-medium tracking-[0.08em] text-text-2"
        >
          TABLE
        </button>
      </header>

      <div className="min-h-0 flex-1 px-1">
        <TableView
          game={game}
          onSeatTap={(s) => setStackSeat(s)}
          onBoardTap={() => {
            if (game.board.length) setPicker({ kind: "board" });
            else if (game.phase === "deal") setPicker({ kind: "deal" });
          }}
        />
      </div>

      <HeroHud
        hero={game.hero}
        folded={!!heroP?.folded}
        opponents={opponents}
        data={analysis.data}
        loading={analysis.loading}
        error={analysis.error}
        showAdvice={game.phase === "betting" || game.phase === "deal"}
        onCardsTap={() => setPicker({ kind: "hero" })}
      />

      <ActionDock
        game={game}
        canUndo={past.length > 0}
        onAct={(a: ActionInput) => commit((g) => act(g, a))}
        onShortcut={(mode) => commit((g) => runUntilHero(g, mode))}
        onUndo={undo}
        onCustomAmount={() => setSizing(true)}
        onDeal={() => setPicker({ kind: "deal" })}
        onSkipDeal={() => commit((g) => dealNext(g, []))}
        onAward={(i, w) => commit((g) => awardPot(g, i, w))}
        onNextHand={() => commit((g) => startHand(g))}
      />

      {pickerProps && (
        <CardPicker
          open
          {...pickerProps}
          onClose={() => setPicker(null)}
          onConfirm={(cards: Card[]) => {
            const kind = picker!.kind;
            setPicker(null);
            if (kind === "hero") commit((g) => setHeroCards(g, cards));
            else if (kind === "deal") commit((g) => dealNext(g, cards));
            else commit((g) => setBoard(g, cards));
          }}
        />
      )}

      {legal && (
        <NumberPad
          open={sizing}
          title={`${legal.isBet ? "Bet" : "Raise to"} · ${legal.seat === hero ? "You" : seatName(legal.seat)}`}
          initial={legal.minTo}
          min={legal.minTo}
          max={legal.maxTo}
          quick={[
            { label: `Min ${legal.minTo}`, value: legal.minTo },
            { label: `Pot ${potTotal(game)}`, value: Math.max(legal.minTo, potTotal(game)) },
            { label: `Max ${legal.maxTo}`, value: legal.maxTo },
          ]}
          confirmLabel={(v) => `${legal.isBet ? "BET" : "RAISE TO"} ${v}`}
          onClose={() => setSizing(false)}
          onConfirm={(v) => {
            setSizing(false);
            commit((g) => act(g, { type: legal.isBet ? "bet" : "raise", to: v }));
          }}
        />
      )}

      {stackSeat !== null && (
        <NumberPad
          open
          title={`Stack · ${stackSeat === hero ? "You" : seatName(stackSeat)}`}
          initial={game.players[stackSeat].stack}
          quick={[
            { label: `Start ${game.config.startStack}`, value: game.config.startStack },
            { label: "Bust 0", value: 0 },
          ]}
          confirmLabel={(v) => `SET STACK ${v}`}
          onClose={() => setStackSeat(null)}
          onConfirm={(v) => {
            const s = stackSeat;
            setStackSeat(null);
            commit((g) => setStack(g, s, v));
          }}
        />
      )}
    </main>
  );
}
