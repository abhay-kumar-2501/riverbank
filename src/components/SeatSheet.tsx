"use client";

import { useEffect, useState } from "react";
import { playStyle } from "@/lib/copy";
import { formatMoney, moneyInput, parseMoney, useMoneyFormat } from "@/lib/money";
import type { SeatStats } from "@/lib/poker/game";
import { MoneyField } from "./Home";
import { Sheet } from "./Sheet";

/** Tap a seat: give the player a name, fix their money, see how they've played. */
export function SeatSheet({
  open,
  seat,
  isHero,
  name,
  stack,
  buyIn,
  stats,
  onSave,
  onClose,
}: {
  open: boolean;
  seat: number;
  isHero: boolean;
  name: string;
  stack: number;
  buyIn: number;
  stats?: SeatStats;
  onSave: (name: string, stack: number) => void;
  onClose: () => void;
}) {
  const f = useMoneyFormat();
  const [nameText, setNameText] = useState(name);
  const [moneyText, setMoneyText] = useState(moneyInput(stack, f));
  useEffect(() => {
    if (open) {
      setNameText(name);
      setMoneyText(moneyInput(stack, f));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seat]);

  const money = parseMoney(moneyText, f);
  const valid = money != null && money >= 0;
  const style = playStyle(stats);
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;

  return (
    <Sheet open={open} onClose={onClose} title={isHero ? "You" : `Seat ${seat + 1}`}>
      {!isHero && (
        <label className="mb-2 block rounded-[9px] border border-rule bg-ink-1 px-3 py-2 focus-within:border-brass/60">
          <span className="block text-[11px] text-text-3">Name or a detail you&apos;ll recognise</span>
          <input
            value={nameText}
            maxLength={14}
            placeholder={`Seat ${seat + 1}`}
            onChange={(e) => setNameText(e.target.value)}
            className="mt-0.5 w-full bg-transparent text-[18px] text-text outline-none placeholder:text-text-3"
            aria-label="Player name"
          />
        </label>
      )}
      <MoneyField label={isHero ? "Your money" : "Their money"} symbol={f.symbol} value={moneyText} onChange={setMoneyText} big />
      <div className="mt-1.5 flex gap-1.5">
        <button
          onClick={() => setMoneyText(moneyInput(buyIn, f))}
          className="press num h-9 flex-1 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
        >
          Buy-in {formatMoney(buyIn, f)}
        </button>
        <button
          onClick={() => setMoneyText("0")}
          className="press h-9 flex-1 rounded-[8px] border border-rule bg-ink-1 text-[12px] text-text-2"
        >
          Out of money
        </button>
      </div>

      {!isHero && (
        <div className="mt-3 rounded-[9px] border border-rule bg-ink-2 px-3 py-2.5">
          <div className="text-[11px] text-text-3">How they play</div>
          {stats && stats.hands > 0 ? (
            <>
              <div className="mt-0.5 text-[15px] font-medium text-text">{style ?? "Too early to tell"}</div>
              <div className="num mt-0.5 text-[11px] text-text-3">
                {stats.hands} hands · joins {pct(stats.vpip, stats.hands)} · raises {pct(stats.pfr, stats.hands)}
              </div>
            </>
          ) : (
            <div className="mt-0.5 text-[13px] text-text-2">Builds up as you record hands</div>
          )}
        </div>
      )}

      {isHero && (
        <p className="mt-2 text-[11px] text-text-3">Changing your money counts as a top-up or cash-out, not a win or loss</p>
      )}

      <button
        disabled={!valid}
        onClick={() => valid && onSave(nameText, money!)}
        className="press mt-3 h-[52px] w-full rounded-[10px] bg-brass text-[15px] font-semibold text-on-brass"
      >
        Save
      </button>
    </Sheet>
  );
}
