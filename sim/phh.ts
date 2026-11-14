import { readFileSync } from "node:fs";
import { cardToInt } from "../src/lib/poker/cards";
import type { HistoryEntry, Street } from "../src/lib/poker/ranges";

/**
 * Parser for PHH hand histories (University of Toronto CPRG format,
 * https://github.com/uoftcprg/phh-std). Converts no-limit hold'em hands into
 * the app's own action log so real hands can be analysed exactly like live
 * or simulated ones. Files are read as data only.
 *
 * Seats: p1 = small blind, p2 = big blind, …, last = button (heads-up: p1 is
 * the button). Chip amounts are rescaled so the big blind is 2.
 */

export interface RealHand {
  source: string;
  seats: number[];
  button: number;
  /** Starting stacks in chips (big blind = 2). */
  stacks: Record<number, number>;
  history: HistoryEntry[];
  /** Hole cards that were shown or dealt face up (index = seat). */
  holes: Record<number, [number, number]>;
  board: number[];
  players: string[];
}

type Value = string | number | boolean | Value[];

function parseValue(raw: string): Value {
  const s = raw.trim();
  if (s.startsWith("[")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let cur = "";
    for (const ch of inner) {
      if (quote) {
        cur += ch;
        if (ch === quote) quote = null;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
        cur += ch;
      } else if (ch === "[") {
        depth++;
        cur += ch;
      } else if (ch === "]") {
        depth--;
        cur += ch;
      } else if (ch === "," && depth === 0) {
        parts.push(cur);
        cur = "";
      } else cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    return parts.map(parseValue);
  }
  if (s.startsWith("'") || s.startsWith('"')) return s.slice(1, -1);
  if (s === "true" || s === "false") return s === "true";
  const n = Number(s);
  return Number.isFinite(n) ? n : s;
}

function parseBlock(text: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([a-z_]+)\s*=\s*(.*)$/);
    if (m) out[m[1]] = parseValue(m[2]);
  }
  return out;
}

const cards = (s: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i + 1 < s.length; i += 2) {
    const c = s.slice(i, i + 2);
    if (c.includes("?")) return [];
    out.push(cardToInt(c));
  }
  return out;
};

/** Convert one parsed PHH hand; returns null for anything that isn't plain no-limit hold'em with two blinds. */
export function convert(h: Record<string, Value>, source: string): RealHand | null {
  if (h.variant !== "NT") return null;
  const blinds = (h.blinds_or_straddles as number[]) ?? [];
  const antes = (h.antes as number[]) ?? [];
  if (antes.some((a) => a !== 0)) return null;
  const nonzero = blinds.filter((b) => b > 0);
  if (nonzero.length !== 2 || blinds[0] <= 0 || blinds[1] <= 0) return null;
  const n = blinds.length;
  const bb = blinds[1];
  const scale = 2 / bb;
  const chips = (x: number) => Math.round(x * scale);
  const start = (h.starting_stacks as number[]).map(chips);
  const seats = Array.from({ length: n }, (_, i) => i);
  const button = n === 2 ? 0 : n - 1;
  const stacks: Record<number, number> = {};
  seats.forEach((s) => (stacks[s] = start[s]));

  const history: HistoryEntry[] = [];
  const holes: Record<number, [number, number]> = {};
  const board: number[] = [];
  const left = [...start];
  const streetTo = new Array(n).fill(0);
  let street: Street = "preflop";
  let currentBet = 0;

  const post = (seat: number, amount: number) => {
    const a = Math.min(left[seat], chips(amount));
    left[seat] -= a;
    streetTo[seat] += a;
    history.push({ seat, street, type: "post", to: streetTo[seat] });
    currentBet = Math.max(currentBet, streetTo[seat]);
  };
  post(0, blinds[0]);
  post(1, blinds[1]);

  for (const raw of (h.actions as string[]) ?? []) {
    const parts = String(raw).split(" ");
    if (parts[0] === "d") {
      if (parts[1] === "dh") {
        const seat = Number(parts[2].slice(1)) - 1;
        const c = cards(parts[3] ?? "");
        if (c.length === 2) holes[seat] = [c[0], c[1]];
      } else if (parts[1] === "db") {
        board.push(...cards(parts[2]));
        street = board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
        streetTo.fill(0);
        currentBet = 0;
      }
      continue;
    }
    const seat = Number(parts[0].slice(1)) - 1;
    const act = parts[1];
    if (act === "f") history.push({ seat, street, type: "fold", to: streetTo[seat] });
    else if (act === "cc") {
      const owe = currentBet - streetTo[seat];
      if (owe <= 0) history.push({ seat, street, type: "check", to: streetTo[seat] });
      else {
        const a = Math.min(owe, left[seat]);
        left[seat] -= a;
        streetTo[seat] += a;
        history.push({ seat, street, type: "call", to: streetTo[seat] });
      }
    } else if (act === "cbr") {
      const to = Math.min(chips(Number(parts[2])), streetTo[seat] + left[seat]);
      left[seat] -= to - streetTo[seat];
      streetTo[seat] = to;
      history.push({ seat, street, type: currentBet === 0 ? "bet" : "raise", to });
      currentBet = Math.max(currentBet, to);
    } else if (act === "sm") {
      const c = cards(parts[2] ?? "");
      if (c.length === 2) holes[seat] = [c[0], c[1]];
    }
  }
  return {
    source,
    seats,
    button,
    stacks,
    history,
    holes,
    board,
    players: ((h.players as string[]) ?? []).map(String),
  };
}

/** Read a .phh (one hand) or .phhs (many hands) file. */
export function readHands(path: string): RealHand[] {
  const text = readFileSync(path, "utf8");
  const blocks = path.endsWith(".phhs") ? text.split(/^\[\d+\]\s*$/m).filter((b) => b.trim()) : [text];
  const out: RealHand[] = [];
  for (const b of blocks) {
    const hand = convert(parseBlock(b), path);
    if (hand) out.push(hand);
  }
  return out;
}
