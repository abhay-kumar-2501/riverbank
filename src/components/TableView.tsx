"use client";

import { actionPlain, playStyle, seatBadge, seatLabel } from "@/lib/copy";
import { useMoney } from "@/lib/money";
import { type Game, positions, potTotal } from "@/lib/poker/game";
import { seatPoint, towardCenter } from "@/lib/seatLayout";
import { Chip } from "./Ornaments";

const BADGE_TITLE: Record<string, string> = {
  SB: "SB = small blind (a forced bet)",
  BB: "BB = big blind (a forced bet)",
  D: "D = dealer",
};
import { PlayingCard } from "./PlayingCard";

/**
 * The table map. Each seat shows who it is, chips left and what they last
 * did. Whoever's turn it is gets the only brass ring on screen.
 */
export function TableView({
  game,
  strongSeats,
  onSeatTap,
  onBoardTap,
}: {
  game: Game;
  /** Opponents whose actions point to a strong hand. */
  strongSeats?: Set<number>;
  onSeatTap: (seat: number) => void;
  onBoardTap: () => void;
}) {
  const n = game.players.length;
  const hero = game.config.heroSeat;
  const pos = positions(game);
  const pot = potTotal(game);
  const dense = n >= 8;
  const m = useMoney();

  return (
    <div className="relative h-full w-full">
      <div className="felt absolute inset-x-[7%] inset-y-[11%] rounded-[50%]" />

      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
        <div className="text-center">
          <div className="cap">Pot</div>
          <div className="num text-[22px] font-medium leading-tight text-text">{m(pot)}</div>
        </div>
        <button onClick={onBoardTap} className="flex gap-1" aria-label="Shared cards. Tap to change">
          {Array.from({ length: 5 }, (_, i) => (
            <PlayingCard key={i} card={game.board[i]} size={dense ? "xs" : "sm"} />
          ))}
        </button>
      </div>

      {game.players.map((p) => {
        const pt = seatPoint(p.seat, hero, n, dense ? 40 : 42, 41);
        const betPt = towardCenter(p.seat, hero, n, 0.62, 42, 41);
        const isHero = p.seat === hero;
        const isTurn = game.toAct === p.seat && game.phase === "betting";
        const badge = seatBadge(pos[p.seat]);
        const said = p.out ? "Sitting out" : p.allIn && !p.lastAction ? "All-in" : actionPlain(p.lastAction, m);
        const style = isHero ? null : playStyle(game.stats?.[p.seat]);
        const name = seatLabel(p.seat, hero, game.names);
        return (
          <div key={p.seat}>
            <button
              onClick={() => onSeatTap(p.seat)}
              className={`press absolute flex flex-col items-start rounded-[9px] border px-1.5 py-1 transition-transform ${
                isTurn ? "to-act z-10 border-brass bg-ink-2" : isHero ? "border-rule-strong bg-ink-2" : "border-rule bg-ink-1"
              } ${p.folded || p.out ? "opacity-35" : ""}`}
              style={{
                left: `${pt.x}%`,
                top: `${pt.y}%`,
                width: dense ? 68 : 78,
                transform: `translate(-50%, -50%) scale(${isTurn ? 1.1 : 1})`,
              }}
              aria-label={`${name}, ${m(p.stack)}. Tap to name or change money`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className={`truncate text-[11px] font-semibold ${isHero ? "text-brass" : "text-text"}`}>
                  {name}
                </span>
                {badge && (
                  <span
                    title={BADGE_TITLE[badge]}
                    aria-label={BADGE_TITLE[badge]}
                    className={`absolute -top-2 ${pt.x < 45 ? "-left-1.5" : "-right-1.5"} rounded-[4px] px-1 text-[9px] font-bold leading-[15px] ${
                      badge === "D" ? "bg-text text-ink-0" : "border border-rule-strong bg-ink-0 text-text-2"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </div>
              <div className={`num text-[13px] leading-tight ${p.allIn ? "text-brass" : "text-text-2"}`}>
                {p.out ? "—" : m(p.stack)}
              </div>
              <div
                className={`w-full truncate text-left text-[10px] leading-tight ${said ? tone(p.lastAction) : "italic text-text-3"}`}
              >
                {said ?? style ?? "\u00a0"}
              </div>
              {strongSeats?.has(p.seat) && !p.folded && (
                <div className="w-full truncate text-left text-[9.5px] font-semibold leading-tight text-neg">Likely strong</div>
              )}
            </button>
            {p.bet > 0 && (
              <div
                className="num pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border border-rule-strong bg-ink-0/90 py-px pl-px pr-1.5 text-[11px] leading-[16px] text-text"
                style={{ left: `${betPt.x}%`, top: `${betPt.y}%` }}
              >
                <Chip size={16} />
                {m(p.bet)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function tone(a: string | null): string {
  if (!a) return "text-text-3";
  if (a.startsWith("FOLD")) return "text-neg";
  if (a.startsWith("RAISE") || a.startsWith("BET") || a.startsWith("ALL-IN")) return "text-brass";
  if (a.startsWith("CALL")) return "text-pos";
  return "text-text-3";
}
