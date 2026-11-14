import { type Card, FULL_DECK } from "./cards";
import { CATEGORY_NAMES, categoryOf, evaluate } from "./evaluator";

export interface OutsGroup {
  category: number;
  label: string;
  cards: Card[];
}

export interface OutsResult {
  total: number;
  groups: OutsGroup[];
  /** Chance of hitting one of the outs on the very next card. */
  nextCard: number;
  /** Chance of hitting by the river (same as nextCard on the turn). */
  byRiver: number;
}

/**
 * Cards that improve your hand category using at least one of your hole cards
 * (a card that only improves the board for everyone doesn't count).
 * Only meaningful on the flop and turn.
 */
export function findOuts(hero: Card[], board: Card[]): OutsResult | null {
  if (hero.length !== 2 || (board.length !== 3 && board.length !== 4)) return null;

  const used = new Set([...hero, ...board]);
  const currentCat = categoryOf(evaluate([...hero, ...board]));
  const byCategory = new Map<number, Card[]>();

  for (const c of FULL_DECK) {
    if (used.has(c)) continue;
    const cat = categoryOf(evaluate([...hero, ...board, c]));
    if (cat <= currentCat) continue;
    const boardCat = categoryOf(evaluate([...board, c]));
    if (cat <= boardCat) continue;
    const list = byCategory.get(cat) ?? [];
    list.push(c);
    byCategory.set(cat, list);
  }

  const groups = [...byCategory.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([category, cards]) => ({ category, label: CATEGORY_NAMES[category], cards }));
  const total = groups.reduce((n, g) => n + g.cards.length, 0);

  const unseen = 52 - used.size;
  const nextCard = total / unseen;
  const byRiver =
    board.length === 3
      ? 1 - ((unseen - total) / unseen) * ((unseen - 1 - total) / (unseen - 1))
      : nextCard;

  return { total, groups, nextCard, byRiver };
}
