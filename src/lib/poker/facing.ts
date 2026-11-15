// No imports: game.ts (browser) and the engine both use this.

/**
 * How often `seat` faced a bet or raise after the flop in one hand, and how often it folded.
 * Used for the per-player fold tracking: against someone who never folds, bluffs lose and
 * value bets get paid, and VPIP and aggression alone do not show that.
 */
export function postflopFacing(history: readonly { seat: number; street: string; type: string; to: number }[], seat: number): { faced: number; folds: number } {
  let faced = 0;
  let folds = 0;
  let street = "";
  let currentBet = 0;
  const put = new Map<number, number>();
  for (const e of history) {
    if (e.street !== street) {
      street = e.street;
      currentBet = 0;
      put.clear();
    }
    if (street !== "preflop" && e.seat === seat && currentBet > (put.get(seat) ?? 0)) {
      if (e.type === "fold" || e.type === "call" || e.type === "raise") faced++;
      if (e.type === "fold") folds++;
    }
    if (e.type === "post" || e.type === "call" || e.type === "bet" || e.type === "raise") {
      put.set(e.seat, Math.max(put.get(e.seat) ?? 0, e.to));
      currentBet = Math.max(currentBet, e.to);
    }
  }
  return { faced, folds };
}

/** A fold chance moved by a log-odds shift (see foldShift in model.ts). */
export function shiftFold(p: number, shift: number): number {
  if (shift === 0) return p;
  const q = Math.min(0.999, Math.max(0.001, p));
  return 1 / (1 + Math.exp(-(Math.log(q / (1 - q)) + shift)));
}
