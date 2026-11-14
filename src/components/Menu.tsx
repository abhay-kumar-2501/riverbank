"use client";

import { useEffect, useState } from "react";
import { formatMoney, moneyInput, parseMoney, useMoneyFormat } from "@/lib/money";
import { MoneyField } from "./Home";
import { Sheet } from "./Sheet";

/** In-game menu: your money, the blinds, help, and a way home. */
export function MenuSheet({
  open,
  onClose,
  heroStack,
  sb,
  bb,
  onEditMoney,
  onEditBlinds,
  onHelp,
  onHome,
}: {
  open: boolean;
  onClose: () => void;
  heroStack: number;
  sb: number;
  bb: number;
  onEditMoney: () => void;
  onEditBlinds: () => void;
  onHelp: () => void;
  onHome: () => void;
}) {
  const f = useMoneyFormat();
  const rows: { label: string; value?: string; onClick: () => void }[] = [
    { label: "Your money", value: formatMoney(heroStack, f), onClick: onEditMoney },
    { label: "Blinds", value: `${formatMoney(sb, f)} / ${formatMoney(bb, f)}`, onClick: onEditBlinds },
    { label: "Poker terms", onClick: onHelp },
    { label: "New game", onClick: onHome },
  ];
  return (
    <Sheet open={open} onClose={onClose} title="Menu">
      <ul className="overflow-hidden rounded-[10px] border border-rule">
        {rows.map((r) => (
          <li key={r.label} className="border-b border-rule last:border-0">
            <button onClick={r.onClick} className="press flex w-full items-center justify-between bg-ink-1 px-4 py-3.5 text-left">
              <span className="text-[14px] text-text">{r.label}</span>
              <span className="flex items-center gap-2">
                {r.value && <span className="num text-[14px] text-text-2">{r.value}</span>}
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" className="text-text-3" aria-hidden>
                  <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-text-3">Tap any seat to change that player&apos;s money</p>
    </Sheet>
  );
}

/** Edit small and big blind; applies from the next hand. */
export function BlindsSheet({
  open,
  onClose,
  sb,
  bb,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  sb: number;
  bb: number;
  onSave: (sb: number, bb: number) => void;
}) {
  const f = useMoneyFormat();
  const [sbText, setSbText] = useState(moneyInput(sb, f));
  const [bbText, setBbText] = useState(moneyInput(bb, f));
  useEffect(() => {
    if (open) {
      setSbText(moneyInput(sb, f));
      setBbText(moneyInput(bb, f));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const s = parseMoney(sbText, f);
  const b = parseMoney(bbText, f);
  const valid = s != null && b != null && b > 0 && s <= b;
  return (
    <Sheet open={open} onClose={onClose} title="Blinds">
      <div className="grid grid-cols-2 gap-2">
        <MoneyField label="Small blind" symbol={f.symbol} value={sbText} onChange={setSbText} big />
        <MoneyField label="Big blind" symbol={f.symbol} value={bbText} onChange={setBbText} big />
      </div>
      <p className="mt-2 text-[11px] text-text-3">Takes effect from the next hand</p>
      <button
        disabled={!valid}
        onClick={() => valid && onSave(s!, b!)}
        className="press mt-3 h-[52px] w-full rounded-[10px] bg-brass text-[15px] font-semibold text-ink-0"
      >
        Save blinds
      </button>
    </Sheet>
  );
}
