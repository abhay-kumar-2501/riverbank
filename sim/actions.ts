import {
  boardStrengths,
  decisionRows,
  drawType,
  postflopFacing,
  handStateIndex,
  NUM_FEATURES,
  stateHs,
  type StyleStat,
} from "../src/lib/poker/features";
import type { HistoryEntry } from "../src/lib/poker/ranges";
import { BotPolicy, type Population } from "./bots";
import { playHand, type Policy } from "./engine";
import { Rng } from "./rng";
import { BB, makeTable, SB, streams } from "./table";

/**
 * Training data for the opponent-action model. Plays sessions in which the
 * same personalities stay at the table for many hands (the bots never
 * remember or adapt), tracks each player's observed style like the app
 * would, and records every postflop decision with the real hand.
 */

export interface ActionData {
  rows: number;
  x: Float32Array;
  y: Uint8Array;
}

class Grow {
  x = new Float32Array(1 << 16);
  y = new Uint8Array(1 << 12);
  rows = 0;
  push(features: Float32Array, label: number) {
    if ((this.rows + 1) * NUM_FEATURES > this.x.length) {
      const nx = new Float32Array(this.x.length * 2);
      nx.set(this.x);
      this.x = nx;
    }
    if (this.rows + 1 > this.y.length) {
      const ny = new Uint8Array(this.y.length * 2);
      ny.set(this.y);
      this.y = ny;
    }
    this.x.set(features, this.rows * NUM_FEATURES);
    this.y[this.rows++] = label;
  }
}

export function updateStyle(stats: Map<number, StyleStat>, history: HistoryEntry[], seats: number[]) {
  for (const seat of seats) {
    const s = stats.get(seat) ?? { seat, hands: 0, vpip: 0, pfr: 0, postBets: 0, postCalls: 0, postFaced: 0, postFolds: 0 };
    const mine = history.filter((e) => e.seat === seat);
    s.hands++;
    if (mine.some((e) => e.street === "preflop" && (e.type === "call" || e.type === "raise"))) s.vpip++;
    if (mine.some((e) => e.street === "preflop" && e.type === "raise")) s.pfr++;
    for (const e of mine) {
      if (e.street === "preflop") continue;
      if (e.type === "bet" || e.type === "raise") s.postBets = (s.postBets ?? 0) + 1;
      else if (e.type === "call") s.postCalls = (s.postCalls ?? 0) + 1;
    }
    const facing = postflopFacing(history, seat);
    s.postFaced = (s.postFaced ?? 0) + facing.faced;
    s.postFolds = (s.postFolds ?? 0) + facing.folds;
    stats.set(seat, s);
  }
}

export function collectActions(seed: number, sessions: number, pop: Population): ActionData {
  const out = new Grow();
  const feat = new Float32Array(NUM_FEATURES);
  for (let j = 0; j < sessions; j++) {
    const sRng = new Rng(seed + j * 7919);
    const length = sRng.chance(0.3) ? 1 : 50 + sRng.int(250);
    const base = makeTable(seed + j, pop);
    const n = base.seats.length;
    const stats = new Map<number, StyleStat>();
    for (let h = 0; h < length; h++) {
      const handSeed = (seed + j) * 1000 + h;
      const stacks: Record<number, number> = {};
      for (const s of base.seats) stacks[s] = Math.round(sRng.chance(0.1) ? sRng.range(15, 40) : sRng.range(40, 200)) * BB;
      const rng = streams(handSeed);
      const policies: Record<number, Policy> = {};
      for (const s of base.seats) policies[s] = new BotPolicy(base.personas[s], rng.bot(s));
      const button = (base.button + h) % n;
      const result = playHand({ seats: base.seats, button, stacks, policies, sb: SB, bb: BB, deckRng: rng.deck });
      const ctx = { buttonSeat: button, liveSeats: base.seats };
      const rows = decisionRows(result.history, result.board, -1, ctx, stacks, [...stats.values()]);
      if (rows.length) {
        const hsBy: Partial<Record<string, Float32Array>> = {};
        const boardFor = { flop: result.board.slice(0, 3), turn: result.board.slice(0, 4), river: result.board };
        for (const row of rows) {
          const board = boardFor[row.street];
          const hs = (hsBy[row.street] ??= boardStrengths(board));
          const [a, b] = result.holes[row.seat];
          const state = handStateIndex(hs[a * 52 + b], drawType(a, b, board));
          feat[0] = stateHs(state);
          feat[1] = state % 4;
          feat.set(row.situation, 2);
          // Hide stack depth on some rows so the model also works when stacks are unknown.
          if (sRng.chance(0.15)) feat[8] = -1;
          out.push(feat, row.outcome);
        }
      }
      updateStyle(stats, result.history, base.seats);
    }
  }
  return { rows: out.rows, x: out.x.slice(0, out.rows * NUM_FEATURES), y: out.y.slice(0, out.rows) };
}
