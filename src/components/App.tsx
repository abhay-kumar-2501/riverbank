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
  recordDecision,
  runUntilHero,
  sessionProfit,
  setBlinds,
  setBoard,
  setHeroCards,
  setName,
  setStack,
  startHand,
  STREET_CARDS,
  toCallFor,
} from "@/lib/poker/game";
import { formatMoney, formatOf, MoneyProvider } from "@/lib/money";
import { loadSessions, type PastSession, saveSession, useSettings } from "@/lib/settings";
import { type AnalyzeResponse, useAnalysis } from "@/lib/useAnalysis";
import { ActionDock } from "./ActionDock";
import { CardPicker } from "./CardPicker";
import { HeroHud } from "./HeroHud";
import { Home, type SetupResult } from "./Home";
import { ExplainSheet, HelpSheet, TourSheet } from "./InfoSheets";
import { BlindsSheet, MenuSheet, SessionSheet, SettingsRows } from "./Menu";
import { NumberPad } from "./NumberPad";
import { SeatSheet } from "./SeatSheet";
import { TableView } from "./TableView";

const STORAGE_KEY = "holdem-desk:v1";
const MAX_UNDO = 300;

interface Saved {
  setup: SetupResult;
  game: Game;
}

type Picker = { kind: "hero" } | { kind: "deal" } | { kind: "board" } | null;
type Info = "help" | "explain" | "menu" | "blinds" | "session" | "tour" | null;

/** Did your move match the suggestion? Check and call count as the same choice. */
function sameMove(g: Game, a: ActionInput, advised: AnalyzeResponse["advice"]["action"]): boolean {
  const canCheck = legalActions(g)?.canCheck ?? false;
  const group = (t: string) => (t === "fold" ? (canCheck ? "stay" : "fold") : t === "check" || t === "call" ? "stay" : "push");
  return group(a.type) === group(advised);
}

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
  const [settings, updateSettings] = useSettings();
  const [recent, setRecent] = useState<PastSession[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = JSON.parse(raw) as Saved;
        setSetup(s.setup);
        setGame(s.game);
      }
      setRecent(loadSessions());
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
      buttonSeat: game.button,
      liveSeats: game.players.filter((p) => !p.out).map((p) => p.seat),
      playerStats: game.stats?.filter((s) => s.hands > 0),
    };
  }, [game, heroP, hero]);

  const analysis = useAnalysis(analysisInput);

  // A short buzz when it becomes your turn (Android; iPhones ignore it).
  const heroTurn = !!game && !onHome && game.phase === "betting" && game.toAct === hero;
  useEffect(() => {
    if (heroTurn) {
      try {
        navigator.vibrate?.(35);
      } catch {
        /* unsupported */
      }
    }
  }, [heroTurn, game?.log.length]);

  // First time at a table: show the four-step tour.
  useEffect(() => {
    if (hydrated && !onHome && game && !settings.toured) setInfo("tour");
  }, [hydrated, onHome, game, settings.toured]);

  if (!hydrated) return <div className="h-[calc(100dvh/var(--zoom,1))] bg-ink-0" />;

  if (!game || !setup || onHome) {
    return (
      <Home
        initial={setup}
        resume={
          game && setup
            ? { handNo: game.handNo, players: game.players.length, onResume: () => setOnHome(false) }
            : null
        }
        recent={recent}
        onStart={(r) => {
          if (game?.session?.results.length) {
            saveSession({
              date: new Date().toISOString(),
              players: game.players.length,
              hands: game.session.results.length,
              profit: sessionProfit(game),
              unit: game.config.unit ?? 1,
              currency: game.config.currency ?? "",
            });
            setRecent(loadSessions());
          }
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
  // On your turn the suggestion lives in the action area, next to "I did this".
  const heroToAct = game.phase === "betting" && game.toAct === hero;
  const strongSeats = new Set(
    (analysis.data?.reads ?? []).filter((r) => r.rangeShare < 0.1).map((r) => r.seat),
  );

  const fmt = formatOf(game.config);
  const m = (n: number) => formatMoney(n, fmt);
  const profit = sessionProfit(game);
  const heroAdvice = heroToAct && analysis.data && !analysis.loading ? analysis.data.advice : null;
  const onAct = (a: ActionInput) =>
    commit((g) => {
      const next = act(g, a);
      if (next === g || !heroAdvice || g.toAct !== hero) return next;
      return recordDecision(next, sameMove(g, a, heroAdvice.action));
    });

  const pickerProps = (() => {
    if (picker?.kind === "hero")
      return { title: "Your 2 cards", count: 2, initial: game.hero, used: game.board };
    if (picker?.kind === "deal" && nextStreet)
      return {
        title: `${nextStreet[0].toUpperCase() + nextStreet.slice(1)} · ${STREET_CARDS[nextStreet]} card${STREET_CARDS[nextStreet] > 1 ? "s" : ""}`,
        count: STREET_CARDS[nextStreet],
        initial: [],
        used: [...game.hero, ...game.board],
      };
    if (picker?.kind === "board" && game.board.length)
      return { title: "Edit shared cards", count: game.board.length, initial: game.board, used: game.hero };
    return null;
  })();

  return (
    <MoneyProvider value={fmt}>
    <main className="mx-auto flex h-[calc(100dvh/var(--zoom,1))] max-w-[520px] flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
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
          <button onClick={() => setInfo("session")} className="num text-[11px] text-text-3">
            Hand {game.handNo} · {m(game.config.sb)}/{m(game.config.bb)} ·{" "}
            <span className={profit > 0 ? "text-pos" : profit < 0 ? "text-neg" : ""}>
              {profit >= 0 ? "+" : "−"}
              {m(Math.abs(profit))}
            </span>
          </button>
        </div>
        <button
          onClick={() => setInfo("menu")}
          className="press flex h-8 items-center gap-1.5 rounded-[7px] border border-rule px-2.5 text-[12px] text-text-2"
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          Menu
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
        showAdvice={showAdvice && !heroToAct}
        onCardsTap={() => setPicker({ kind: "hero" })}
        onExplain={() => setInfo("explain")}
      />

      <ActionDock
        game={game}
        canUndo={past.length > 0}
        advice={showAdvice && analysis.data ? analysis.data.advice : null}
        adviceReady={!analysis.loading && !analysis.error}
        tips={settings.tips}
        onAct={onAct}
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
          title={`${legal.seat === hero ? "Your" : `${seatLabel(legal.seat, hero, game.names)}'s`} ${legal.isBet ? "bet" : "raise"}`}
          initial={legal.minTo}
          min={legal.minTo}
          max={legal.maxTo}
          quick={[
            { label: `Min ${m(legal.minTo)}`, value: legal.minTo },
            { label: `Pot ${m(potTotal(game))}`, value: Math.min(legal.maxTo, Math.max(legal.minTo, potTotal(game))) },
            { label: `All-in ${m(legal.maxTo)}`, value: legal.maxTo },
          ]}
          confirmLabel={(v) => `${legal.isBet ? "Bet" : "Raise to"} ${m(v)}`}
          onClose={() => setSizing(false)}
          onConfirm={(v) => {
            setSizing(false);
            onAct({ type: legal.isBet ? "bet" : "raise", to: v });
          }}
        />
      )}

      {stackSeat !== null && (
        <SeatSheet
          open
          seat={stackSeat}
          isHero={stackSeat === hero}
          name={game.names?.[stackSeat] ?? ""}
          stack={game.players[stackSeat].stack}
          buyIn={game.config.startStacks?.[stackSeat] ?? game.config.startStack}
          stats={game.stats?.[stackSeat]}
          onClose={() => setStackSeat(null)}
          onSave={(name, money) => {
            const s = stackSeat;
            setStackSeat(null);
            commit((g) => {
              let next = g;
              if ((g.names?.[s] ?? "") !== name.trim()) next = setName(next, s, name);
              if (g.players[s].stack !== money) next = setStack(next, s, money);
              return next;
            });
          }}
        />
      )}

      <HelpSheet open={info === "help"} onClose={() => setInfo(null)} />
      <MenuSheet
        open={info === "menu"}
        onClose={() => setInfo(null)}
        heroStack={game.players[hero].stack}
        profit={profit}
        sb={game.config.sb}
        bb={game.config.bb}
        onSession={() => setInfo("session")}
        onTour={() => setInfo("tour")}
        onEditMoney={() => {
          setInfo(null);
          setStackSeat(hero);
        }}
        onEditBlinds={() => setInfo("blinds")}
        onHelp={() => setInfo("help")}
        onHome={() => {
          setInfo(null);
          setOnHome(true);
        }}
      >
        <SettingsRows
          tips={settings.tips}
          light={settings.light}
          large={settings.large}
          onTips={(v) => updateSettings({ tips: v })}
          onLight={(v) => updateSettings({ light: v })}
          onLarge={(v) => updateSettings({ large: v })}
        />
      </MenuSheet>
      <SessionSheet
        open={info === "session"}
        onClose={() => setInfo(null)}
        profit={profit}
        results={game.session?.results ?? []}
        biggestPot={game.session?.biggestPot ?? 0}
        decisions={game.session?.decisions ?? 0}
        followed={game.session?.followed ?? 0}
      />
      <TourSheet
        open={info === "tour"}
        onClose={() => {
          setInfo(null);
          if (!settings.toured) updateSettings({ toured: true });
        }}
      />
      <BlindsSheet
        open={info === "blinds"}
        onClose={() => setInfo(null)}
        sb={game.config.sb}
        bb={game.config.bb}
        onSave={(sb, bb) => {
          setInfo(null);
          commit((g) => setBlinds(g, sb, bb));
        }}
      />
      <ExplainSheet
        open={info === "explain"}
        onClose={() => setInfo(null)}
        data={analysis.data}
        hero={hero}
        heroBet={game.players[hero].bet}
        names={game.names}
        opponents={opponents}
      />
    </main>
    </MoneyProvider>
  );
}
