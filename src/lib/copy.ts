// Plain-language wording used across the UI, so a beginner never has to
// decode poker shorthand. Keep jargon here, in one place.

import type { Street } from "@/lib/poker/game";

export function seatLabel(seat: number, hero: number, names?: string[]): string {
  if (seat === hero) return "You";
  return names?.[seat]?.trim() || `Seat ${seat + 1}`;
}

/** Plain-words read of how someone has played this session, once there's enough to go on. */
export function playStyle(s: { hands: number; vpip: number; pfr: number } | undefined): string | null {
  if (!s || s.hands < 5) return null;
  const vpip = s.vpip / s.hands;
  const pfr = s.pfr / s.hands;
  if (pfr >= 0.25) return "Raises often";
  if (vpip >= 0.45) return "Plays many hands";
  if (vpip <= 0.15) return "Plays few hands";
  return "Plays steady";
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
      return pos?.startsWith("UTG") ? "Goes before most players" : "";
  }
}

export const STREET_PLAIN: Record<Street, string> = {
  preflop: "First round (no shared cards yet)",
  flop: "Flop",
  turn: "Turn",
  river: "River",
};

export const STREET_CARDS_PLAIN: Record<Street, string> = {
  preflop: "",
  flop: "First 3 shared cards",
  turn: "4th shared card",
  river: "5th and final shared card",
};

/** Turns engine action tags ("RAISE 24", "SB 1") into words. */
export function actionPlain(tag: string | null, m: (n: number) => string = String): string | null {
  if (!tag) return null;
  const [word, raw] = tag.split(" ");
  const amount = raw ? m(Number(raw)) : "";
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
      return `Raised ${amount}`;
    case "ALL-IN":
      return `All-in ${amount}`;
    case "SB":
      return `Blind ${amount}`;
    case "BB":
      return `Blind ${amount}`;
    default:
      return tag;
  }
}

/** One recorded move, e.g. "Seat 8 called 6", for the confirmation line. */
export function movePlain(
  e: { seat: number; type: string; to: number },
  hero: number,
  m: (n: number) => string = String,
  names?: string[],
): string {
  const who = seatLabel(e.seat, hero, names);
  const to = m(e.to);
  switch (e.type) {
    case "fold":
      return `${who} folded`;
    case "check":
      return `${who} checked`;
    case "call":
      return `${who} called ${to}`;
    case "bet":
      return `${who} bet ${to}`;
    case "raise":
      return `${who} raised to ${to}`;
    case "post":
      return `${who} posted blind ${to}`;
    default:
      return who;
  }
}

export interface GlossaryEntry {
  term: string;
  meaning: string;
}

export const GLOSSARY: GlossaryEntry[] = [
  { term: "Fold", meaning: "Give up the hand · lose only what's already in" },
  { term: "Check", meaning: "Pass without betting · only when no one has bet" },
  { term: "Call", meaning: "Match the current bet to stay in" },
  { term: "Bet / Raise", meaning: "Put in more than anyone so far · others match or fold" },
  { term: "All-in", meaning: "Every chip you have left, in the pot" },
  { term: "Blinds", meaning: "Forced starting bets from the two seats left of the dealer · SB = small blind, BB = big blind" },
  { term: "Dealer (D)", meaning: "Acts last after the flop · moves one seat left each hand" },
  { term: "Pot", meaning: "Every chip bet this hand · goes to the winner" },
  { term: "Flop, turn, river", meaning: "Shared cards · 3, then 1, then 1 · used with your own 2" },
  { term: "Chance to win", meaning: "How often your hand wins from here · a tie counts as a part win" },
  { term: "Calling pays off if you win", meaning: "Win more often than this and calling pays off over time · Free when there's no bet" },
  { term: "On average, calling wins you about", meaning: "What a call gains (or loses, when it says loses) on average, played many times" },
  { term: "Cards that help", meaning: "Cards still in the deck that would improve your hand · counted once the first 3 shared cards are out" },
  { term: "Your hand beats X%", meaning: "How your 2 cards rank against every possible starting hand · higher is better" },
  { term: "Average", meaning: "How often a random hand wins at this table · beat it and you're ahead" },
  { term: "Bluff", meaning: "Betting a weak hand so others fold a better one" },
  { term: "From practice hands", meaning: "This suggestion comes from a model trained on simulated hands · used only when it predicts at least 2 big blinds more than the standard advice" },
];
