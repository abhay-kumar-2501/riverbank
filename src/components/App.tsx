"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { seatLabel, STREET_PLAIN } from "@/lib/copy";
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
import { Home, type SetupResult } from "./Home";
import { ExplainSheet, HelpSheet } from "./InfoSheets";
import { NumberPad } from "./NumberPad";
import { TableView } from "./TableView";

const STORAGE_KEY = "holdem-desk:v1";
const MAX_UNDO = 300;

interface Saved {
  setup: SetupResult;
  game: Game;
}

type Picker = { kind: "hero" } | { kind: "deal" } | { kind: "board" } | null;
type Info = "help" | "explain" | null;

export function App() {
  const [setup, setSetup] = useState<SetupResult | null>(null);
  const [{ game, past }, setHistory] = useState<{ game: Game | null; past: Game[] }>({
    game: null,
    past: [],
  });
  const setGame = (g: Game) => setHistory({ game: g, past: [] });
  const [hydrated, setHydrated] = useState(false);
  // The app always opens on the home screen; a saved game can be resumed from there.
  const [onHome, setOnHome] = useState(true);
  const [picker, setPicker] = useState<Picker>(null);
  const [sizing, setSizing] = useState(false);
  const [stackSeat, setStackSeat] = useState<number | null>(null);
  const [info, setInfo] = useState<Info>(null);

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
      history: game.log,
      heroSeat: hero,
    };
  }, [game, heroP, hero]);

  const analysis = useAnalysis(analysisInput);

  if (!hydrated) return <div className="h-[100dvh] bg-ink-0" />;

  if (!game || !setup || onHome) {
    return (
      <Home
        initial={setup}
        resume={
          game && setup
            ? { handNo: game.handNo, players: game.players.length, onResume: () => setOnHome(false) }
            : null
        }
        onStart={(r) => {
          setSetup(r);
          setGame(createGame(r.config, r.button));
          setOnHome(false);
        }}
      />
    );
  }

  const legal = legalActions(game);
  const opponents = game.players.filter((p) => p.seat !== hero && !p.folded && !p.out).length;
  const nextStreet = NEXT_STREET[game.street];
  const showAdvice = game.phase === "betting" || game.phase === "deal";
  const strongSeats = new Set(
    (analysis.data?.reads ?? []).filter((r) => r.rangeShare < 0.1).map((r) => r.seat),
  );

  const pickerProps = (() => {
    if (picker?.kind === "hero")
      return { title: "Your 2 cards", count: 2, initial: game.hero, used: game.board };
    if (picker?.kind === "deal" && nextStreet)
      return {
        title: `The ${nextStreet}: ${STREET_CARDS[nextStreet]} card${STREET_CARDS[nextStreet] > 1 ? "s" : ""}`,
        count: STREET_CARDS[nextStreet],
        initial: [],
        used: [...game.hero, ...game.board],
      };
    if (picker?.kind === "board" && game.board.length)
      return { title: "Fix the shared cards", count: game.board.length, initial: game.board, used: game.hero };
    return null;
  })();

  return (
    <main className="mx-auto flex h-[100dvh] max-w-[520px] flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-4">
        <button
          onClick={() => setOnHome(true)}
          className="press flex h-8 items-center gap-1 rounded-[7px] border border-rule px-2.5 text-[12px] text-text-2"
          aria-label="Back to home"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M10 3 5 8l5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Home
        </button>
        <div className="min-w-0 text-center">
          <div className="truncate text-[13px] font-medium text-text">
            {game.phase === "complete" ? `Hand ${game.handNo} over` : STREET_PLAIN[game.street]}
          </div>
          <div className="num text-[11px] text-text-3">
            Hand {game.handNo} · Blinds {game.config.sb}/{game.config.bb}
          </div>
        </div>
        <button
          onClick={() => setInfo("help")}
          className="press flex h-8 items-center gap-1 rounded-[7px] border border-rule px-2.5 text-[12px] text-text-2"
        >
          <span className="flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px]">?</span>
          Help
        </button>
      </header>

      <div className="min-h-0 flex-1 px-1">
        <TableView
          game={game}
          strongSeats={strongSeats}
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
        showAdvice={showAdvice}
        onCardsTap={() => setPicker({ kind: "hero" })}
        onExplain={() => setInfo("explain")}
      />

      <ActionDock
        game={game}
        canUndo={past.length > 0}
        suggestion={showAdvice && analysis.data ? analysis.data.advice.action : null}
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
          title={`How much did ${legal.seat === hero ? "you" : seatLabel(legal.seat, hero)} ${legal.isBet ? "bet" : "raise to"}?`}
          initial={legal.minTo}
          min={legal.minTo}
          max={legal.maxTo}
          quick={[
            { label: `Smallest ${legal.minTo}`, value: legal.minTo },
            { label: `Pot ${potTotal(game)}`, value: Math.max(legal.minTo, potTotal(game)) },
            { label: `All-in ${legal.maxTo}`, value: legal.maxTo },
          ]}
          confirmLabel={(v) => `${legal.isBet ? "Bet" : "Raise to"} ${v}`}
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
          title={`${stackSeat === hero ? "Your" : `${seatLabel(stackSeat, hero)}'s`} chips`}
          initial={game.players[stackSeat].stack}
          quick={[
            { label: `Starting ${game.config.startStack}`, value: game.config.startStack },
            { label: "Out of chips", value: 0 },
          ]}
          confirmLabel={(v) => `Set to ${v} chips`}
          onClose={() => setStackSeat(null)}
          onConfirm={(v) => {
            const s = stackSeat;
            setStackSeat(null);
            commit((g) => setStack(g, s, v));
          }}
        />
      )}

      <HelpSheet open={info === "help"} onClose={() => setInfo(null)} />
      <ExplainSheet
        open={info === "explain"}
        onClose={() => setInfo(null)}
        data={analysis.data}
        hero={hero}
        opponents={opponents}
      />
    </main>
  );
}
