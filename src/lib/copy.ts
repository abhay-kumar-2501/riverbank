// Plain-language wording used across the UI, so a beginner never has to
// decode poker shorthand. Keep jargon here, in one place.

import type { Street } from "@/lib/poker/game";

export function seatLabel(seat: number, hero: number): string {
  return seat === hero ? "You" : `Seat ${seat + 1}`;
}

/** Only the three positions a beginner needs to see on the table. */
export function seatBadge(pos: string | undefined): string | null {
  if (pos === "BTN") return "D";
  if (pos === "SB" || pos === "BB") return pos;
  return null;
}

/** Spoken form of a position, e.g. for "Seat 4 · acts late". */
export function positionPlain(pos: string | undefined): string {
  switch (pos) {
    case "BTN":
      return "Dealer · acts last";
    case "SB":
      return "Small blind";
    case "BB":
      return "Big blind";
    case "CO":
    case "HJ":
      return "Acts late";
    case "LJ":
      return "Acts in the middle";
    default:
      return pos?.startsWith("UTG") ? "Acts early" : "";
  }
}

export const STREET_PLAIN: Record<Street, string> = {
  preflop: "Before the flop",
  flop: "Flop",
  turn: "Turn",
  river: "River",
};

export const STREET_CARDS_PLAIN: Record<Street, string> = {
  preflop: "",
  flop: "The first 3 shared cards",
  turn: "The 4th shared card",
  river: "The 5th and last shared card",
};

/** Turns engine action tags ("RAISE 24", "SB 1") into words. */
export function actionPlain(tag: string | null): string | null {
  if (!tag) return null;
  const [word, amount] = tag.split(" ");
  switch (word) {
    case "FOLD":
      return "Folded";
    case "CHECK":
      return "Checked";
    case "CALL":
      return `Called ${amount}`;
    case "BET":
      return `Bet ${amount}`;
    case "RAISE":
      return `Raised to ${amount}`;
    case "ALL-IN":
      return `All-in ${amount}`;
    case "SB":
      return `Small blind ${amount}`;
    case "BB":
      return `Big blind ${amount}`;
    default:
      return tag;
  }
}

export interface GlossaryEntry {
  term: string;
  meaning: string;
}

export const GLOSSARY: GlossaryEntry[] = [
  { term: "Fold", meaning: "Give up your hand. You lose what you've already put in, but nothing more." },
  { term: "Check", meaning: "Pass without betting. Only possible when nobody has bet yet this round." },
  { term: "Call", meaning: "Match the current bet to stay in the hand." },
  { term: "Bet / Raise", meaning: "Put in more chips than anyone so far. Others must match it or fold." },
  { term: "All-in", meaning: "Bet every chip you have left." },
  { term: "Blinds", meaning: "Forced bets from the two players left of the dealer, so there's always something to win." },
  { term: "Dealer (D)", meaning: "Acts last after the flop, which is an advantage. The button moves one seat left each hand." },
  { term: "Pot", meaning: "All the chips bet so far in this hand. The winner takes it." },
  { term: "Flop, turn, river", meaning: "The shared cards: 3 at once, then 1, then 1 more. Everyone uses them with their own 2 cards." },
  { term: "Win chance", meaning: "How often your hand wins from here against the players still in, if their cards were random." },
  { term: "Break-even", meaning: "The win chance you need for calling to pay off over time. If your win chance is higher, calling is profitable." },
  { term: "Calling earns", meaning: "Chips you gain or lose on average by calling, based on your win chance and the price." },
  { term: "Cards that help", meaning: "Unseen cards that would improve your hand to a stronger type, like a pair into three of a kind." },
];
