// Sanity checks on the cards entered for a hand. A real deck can't produce a
// duplicate card, a board that's ahead of the betting, or a half-entered hand,
// so when one of these shows up (a mis-tap, a camera misread) we flag it and
// point the player at the fix instead of computing odds from bad data.

import { type Card, isCard, rankLabel, SUIT_SYMBOLS } from "./cards";
import type { Game, Street } from "./game";

export type IssueFix = "hero" | "board";

export interface CardIssue {
  /** "error" blocks odds until fixed; "warn" is informational. */
  level: "error" | "warn";
  message: string;
  fix: IssueFix | null;
  /** How many shared cards the fix should collect (board fixes only). */
  boardCount?: number;
}

/** Shared cards that should be on the table once betting on a street starts. */
export const BOARD_FOR_STREET: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

export const pretty = (c: string) => (isCard(c) ? `${rankLabel(c[0])}${SUIT_SYMBOLS[c[1]]}` : `"${c}"`);

export function checkCards(g: Pick<Game, "hero" | "board" | "street" | "phase">): CardIssue[] {
  const issues: CardIssue[] = [];
  const hero = Array.isArray(g.hero) ? g.hero : [];
  const board = Array.isArray(g.board) ? g.board : [];

  const bad = [...hero, ...board].filter((c) => !isCard(c));
  if (bad.length) {
    issues.push({
      level: "error",
      message: `Unreadable card ${bad.map(pretty).join(", ")} · re-enter it`,
      fix: bad.some((c) => hero.includes(c)) ? "hero" : "board",
      boardCount: board.length || undefined,
    });
  }

  const seen = new Map<Card, "hand" | "board">();
  for (const c of hero) {
    if (!isCard(c)) continue;
    if (seen.has(c)) {
      issues.push({ level: "error", message: `${pretty(c)} is in your hand twice · a deck has only one`, fix: "hero" });
    }
    seen.set(c, "hand");
  }
  for (const c of board) {
    if (!isCard(c)) continue;
    const where = seen.get(c);
    if (where === "hand") {
      issues.push({
        level: "error",
        message: `${pretty(c)} is in your hand and on the table · one must be wrong`,
        fix: "board",
        boardCount: board.length,
      });
    } else if (where === "board") {
      issues.push({
        level: "error",
        message: `${pretty(c)} is on the table twice · a deck has only one`,
        fix: "board",
        boardCount: board.length,
      });
    }
    seen.set(c, "board");
  }

  if (hero.length === 1) {
    issues.push({ level: "warn", message: "Only one of your cards is in · add the other", fix: "hero" });
  }

  const expected = g.phase === "deal" || g.phase === "betting" ? BOARD_FOR_STREET[g.street] : null;
  if (expected != null && board.length > expected) {
    issues.push({
      level: "error",
      message: `${board.length} shared cards but only ${expected} should be out · check the table`,
      fix: "board",
      boardCount: expected || undefined,
    });
  } else if (expected != null && board.length < expected && board.length > 0) {
    issues.push({
      level: "warn",
      message: `${expected - board.length} shared ${expected - board.length === 1 ? "card is" : "cards are"} missing · add them for accurate odds`,
      fix: "board",
      boardCount: expected,
    });
  } else if (expected != null && expected > 0 && board.length === 0 && g.phase === "betting") {
    issues.push({
      level: "warn",
      message: "Shared cards not entered · odds use your hand only",
      fix: "board",
      boardCount: expected,
    });
  }

  return issues;
}

/** Problems with a set of cards the camera (or anyone) proposes for a slot. */
export function checkProposed(cards: string[], used: string[]): string | null {
  const bad = cards.filter((c) => !isCard(c));
  if (bad.length) return `Couldn't read ${bad.map(pretty).join(", ")}`;
  const dup = cards.find((c, i) => cards.indexOf(c) !== i);
  if (dup) return `${pretty(dup)} was seen twice · a deck has only one`;
  const clash = cards.find((c) => used.includes(c));
  if (clash) return `${pretty(clash)} is already in play · check it`;
  return null;
}
