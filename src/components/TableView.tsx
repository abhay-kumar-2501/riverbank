"use client";

import { type Game, positions, potTotal, seatName } from "@/lib/poker/game";
import { seatPoint, towardCenter } from "@/lib/seatLayout";
import { PlayingCard } from "./PlayingCard";

/**
 * The table map. Seats sit on the rail; each shows position, stack and last
 * action. The player to act carries the only brass ring on screen.
 */
export function TableView({
  game,
  onSeatTap,
  onBoardTap,
}: {
  game: Game;
  onSeatTap: (seat: number) => void;
  onBoardTap: () => void;
}) {
  const n = game.players.length;
  const hero = game.config.heroSeat;
  const pos = positions(game);
  const pot = potTotal(game);
  const streetBets = game.players.reduce((s, p) => s + p.bet, 0);
  const dense = n >= 8;
  const btn = towardCenter(game.button, hero, n, 0.7);

  return (
    <div className="relative h-full w-full">
      <div className="felt absolute inset-x-[7%] inset-y-[11%] rounded-[50%]" />

      {/* Centre: pot and board */}
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
        <div className="text-center">
          <div className="cap">Pot</div>
          <div className="num text-[20px] font-medium leading-tight text-text">{pot}</div>
          {streetBets > 0 && (
            <div className="num text-[10px] text-text-3">{pot - streetBets} + {streetBets} in bets</div>
          )}
        </div>
        <button onClick={onBoardTap} className="flex gap-1" aria-label="Edit board">
          {Array.from({ length: 5 }, (_, i) => (
            <PlayingCard key={i} card={game.board[i]} size={dense ? "xs" : "sm"} />
          ))}
        </button>
      </div>

      {/* Dealer button */}
      <div
        className="absolute flex h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-text text-[9px] font-bold text-ink-0 shadow"
        style={{ left: `${btn.x}%`, top: `${btn.y}%` }}
      >
        D
      </div>

      {game.players.map((p) => {
        const pt = seatPoint(p.seat, hero, n, 42, 41);
        const betPt = towardCenter(p.seat, hero, n, 0.58, 42, 41);
        const isHero = p.seat === hero;
        const isToAct = game.toAct === p.seat && game.phase === "betting";
        const muted = p.folded || p.out;
        return (
          <div key={p.seat}>
            <button
              onClick={() => onSeatTap(p.seat)}
              className={`press absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-[8px] border px-1.5 py-1 ${
                isToAct ? "to-act border-brass bg-ink-2" : isHero ? "border-rule-strong bg-ink-2" : "border-rule bg-ink-1"
              } ${muted ? "opacity-35" : ""}`}
              style={{ left: `${pt.x}%`, top: `${pt.y}%`, width: dense ? 66 : 72 }}
              aria-label={`${seatName(p.seat)} ${pos[p.seat] ?? ""}`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className={`text-[10px] font-semibold tracking-[0.06em] ${isHero ? "text-brass" : "text-text-2"}`}>
                  {isHero ? "YOU" : seatName(p.seat)}
                </span>
                <span className="truncate text-[9px] font-semibold tracking-[0.02em] text-text-3">{pos[p.seat] ?? ""}</span>
              </div>
              <div className={`num w-full text-left text-[13px] leading-tight ${p.allIn ? "text-brass" : "text-text"}`}>
                {p.out ? "—" : p.stack}
              </div>
              <div
                className={`w-full truncate text-left text-[9px] font-medium tracking-[0.04em] ${actionTone(p.lastAction)}`}
              >
                {p.out ? "SITTING OUT" : p.allIn && !p.lastAction ? "ALL-IN" : (p.lastAction ?? " ")}
              </div>
            </button>
            {p.bet > 0 && (
              <div
                className="num pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-rule-strong bg-ink-0/90 px-1.5 text-[11px] leading-[18px] text-text"
                style={{ left: `${betPt.x}%`, top: `${betPt.y}%` }}
              >
                {p.bet}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function actionTone(a: string | null): string {
  if (!a) return "text-text-3";
  if (a.startsWith("FOLD")) return "text-neg";
  if (a.startsWith("RAISE") || a.startsWith("BET") || a.startsWith("ALL-IN")) return "text-brass";
  if (a.startsWith("CALL")) return "text-pos";
  return "text-text-3";
}
