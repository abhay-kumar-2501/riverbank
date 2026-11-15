/**
 * Card facts for language-model players: the cards spelled out so the model cannot
 * misread them (in the first Haiku tests it called J♣ 7♣ "offsuit" about 1 time in 5),
 * plus what the hand is on the board and how it ranks.
 */
import { intToCard } from "../src/lib/poker/cards";
import { categoryOf, describeScore, evaluateInts } from "../src/lib/poker/evaluator";
import { drawType } from "../src/lib/poker/features";
import { heroBoardPct } from "../src/lib/poker/model";
import { postflopClass } from "../src/lib/poker/ranges";

const pct = (x: number) => `${Math.round(x * 100)}%`;

const SUIT_SYMBOL: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
const SUIT_WORD: Record<string, string> = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" };
const RANK_PLURAL: Record<string, string> = { A: "aces", K: "kings", Q: "queens", J: "jacks", T: "tens", "9": "nines", "8": "eights", "7": "sevens", "6": "sixes", "5": "fives", "4": "fours", "3": "threes", "2": "twos" };
export const card = (i: number): string => {
  const c = intToCard(i);
  return (c[0] === "T" ? "10" : c[0]) + SUIT_SYMBOL[c[1]];
};

/** "J♣ 7♣ (suited: both clubs)" — stated outright so the model cannot misread its cards. */
export function holeFacts(hole: [number, number]): string {
  const [a, b] = hole.map(intToCard);
  const shape =
    a[0] === b[0] ? `a pair of ${RANK_PLURAL[a[0]]}` : a[1] === b[1] ? `suited: both ${SUIT_WORD[a[1]]}` : "offsuit: different suits";
  return `${card(hole[0])} ${card(hole[1])} (${shape})`;
}

const CLASS_WORDS: Record<string, string> = {
  monster: "a very strong hand",
  twoPair: "two pair or better using your cards",
  topPair: "top pair",
  weakPair: "a pair below top pair",
  draw: "no made hand yet, but a draw",
  highCard: "no pair",
  air: "nothing",
};

/** Hand category the board makes on its own (0 high card, 1 pair, 2 two pair, 3 trips, 6 full house, 7 quads). */
function boardCategory(board: number[]): number {
  if (board.length >= 5) return categoryOf(evaluateInts(board));
  const counts = new Map<number, number>();
  for (const c of board) counts.set(c >> 2, (counts.get(c >> 2) ?? 0) + 1);
  const n = [...counts.values()].sort((x, y) => y - x);
  if (n[0] === 4) return 7;
  if (n[0] === 3) return n[1] === 2 ? 6 : 3;
  if (n[0] === 2) return n[1] === 2 ? 2 : 1;
  return 0;
}

/** What the hand is now, in plain words, and how it ranks on this board. */
export function boardFacts(hole: [number, number], board: number[]): string[] {
  const score = evaluateInts([...hole, ...board]);
  const made = describeScore(score);
  // When the best hand is all on the board (a paired board, say), the class words would
  // contradict the hand name, so say plainly that the player's own cards add nothing.
  const cat = categoryOf(score);
  const cls = cat > 0 && cat === boardCategory(board)
    ? "that is all on the board: your own cards only add a kicker"
    : (CLASS_WORDS[postflopClass(hole[0], hole[1], board)] ?? "");
  const lines = [`What you have: ${made} (${cls}).`];
  const draw = drawType(hole[0], hole[1], board);
  if (draw) lines.push(`Draws: ${draw === 1 ? "a flush draw" : draw === 2 ? "a straight draw" : "a flush draw and a straight draw"}.`);
  lines.push(`Your hand beats about ${pct(heroBoardPct(hole[0], hole[1], board))} of the two-card hands an opponent could hold on this board.`);
  return lines;
}
