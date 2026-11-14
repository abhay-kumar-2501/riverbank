/** Cards are 2-char strings: rank (23456789TJQKA) + suit (s h d c), e.g. "As", "Td". */
export type Card = string;

export const RANKS = "23456789TJQKA";
export const SUITS = "shdc";

export const SUIT_SYMBOLS: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

export const RANK_NAMES = [
  "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
  "Nine", "Ten", "Jack", "Queen", "King", "Ace",
];
export const RANK_PLURALS = [
  "Twos", "Threes", "Fours", "Fives", "Sixes", "Sevens", "Eights",
  "Nines", "Tens", "Jacks", "Queens", "Kings", "Aces",
];

export function rankLabel(rank: string): string {
  return rank === "T" ? "10" : rank;
}

export function isCard(value: unknown): value is Card {
  return (
    typeof value === "string" &&
    value.length === 2 &&
    RANKS.includes(value[0]) &&
    SUITS.includes(value[1])
  );
}

/** Integer encoding used by the evaluator: rank * 4 + suit (0..51). */
export function cardToInt(card: Card): number {
  const r = RANKS.indexOf(card[0]);
  const s = SUITS.indexOf(card[1]);
  if (card.length !== 2 || r < 0 || s < 0) throw new Error(`Invalid card: ${card}`);
  return r * 4 + s;
}

export function intToCard(i: number): Card {
  return RANKS[i >> 2] + SUITS[i & 3];
}

export const FULL_DECK: Card[] = RANKS.split("").flatMap((r) =>
  SUITS.split("").map((s) => r + s),
);
