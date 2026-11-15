// Hand-tracking state machine for a live Texas Hold'em table.
// Every function is pure: it takes a Game and returns a new Game.

import { Card } from "./cards";
import { postflopFacing } from "./facing";

export type Street = "preflop" | "flop" | "turn" | "river";
export type Phase = "betting" | "deal" | "showdown" | "complete";
export type ActionType = "fold" | "check" | "call" | "bet" | "raise";

export interface Config {
  numPlayers: number;
  heroSeat: number;
  sb: number;
  bb: number;
  startStack: number;
  /**
   * Amounts are whole numbers of the smallest money unit. With a currency,
   * unit = 100 (cents), so $0.25 is stored as 25. Chips-only games use 1.
   */
  unit?: number;
  /** Currency symbol shown before amounts ("$", "€", …); "" for plain chips. */
  currency?: string;
  /** Per-seat starting amount, when players bought in for different sums. */
  startStacks?: number[];
}

export interface Player {
  seat: number;
  stack: number;
  /** Chips put in on the current street. */
  bet: number;
  /** Chips put in during the whole hand. */
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Sitting out this hand (stack was 0 when it started). */
  out: boolean;
  acted: boolean;
  lastAction: string | null;
}

export interface LogEntry {
  street: Street;
  seat: number;
  type: ActionType | "post";
  /** Street total after the action. */
  to: number;
}

export interface Pot {
  amount: number;
  eligible: number[];
  winners: number[] | null;
}

export interface Game {
  config: Config;
  players: Player[];
  button: number;
  sbSeat: number;
  bbSeat: number;
  handNo: number;
  street: Street;
  phase: Phase;
  board: Card[];
  hero: Card[];
  currentBet: number;
  minRaise: number;
  toAct: number | null;
  log: LogEntry[];
  pots: Pot[];
  result: string | null;
  /** Amount each winner collected, for display. */
  payouts?: { seat: number; amount: number }[];
  /** Session tendencies per seat, built from completed hands. */
  stats?: SeatStats[];
  /** Optional nicknames per seat ("Mike", "Blue shirt"). */
  names?: string[];
  /** Your running results this session. */
  session?: Session;
}

export interface Session {
  /** Everything you've brought to the table, top-ups included. */
  buyIn: number;
  /** Your profit after each finished hand. */
  results: number[];
  biggestPot: number;
  /** Your decisions where a suggestion was shown, and how many matched it. */
  decisions: number;
  followed: number;
  handDecisions: number;
  handFollowed: number;
}

function newSession(buyIn: number): Session {
  return { buyIn, results: [], biggestPot: 0, decisions: 0, followed: 0, handDecisions: 0, handFollowed: 0 };
}

function sessionOf(g: Game): Session {
  g.session ??= newSession(g.config.startStacks?.[g.config.heroSeat] ?? g.config.startStack);
  return g.session;
}

/** Called once when a hand is fully paid out. */
function closeHandResults(g: Game): void {
  const s = sessionOf(g);
  s.biggestPot = Math.max(s.biggestPot, potTotal(g));
  s.results.push(g.players[g.config.heroSeat].stack - s.buyIn);
}

/** Your session profit right now (chips in the current pot count as still yours). */
export function sessionProfit(g: Game): number {
  const buyIn = g.session?.buyIn ?? g.config.startStacks?.[g.config.heroSeat] ?? g.config.startStack;
  const me = g.players[g.config.heroSeat];
  return me.stack + (g.phase === "complete" ? 0 : me.committed) - buyIn;
}

export interface SeatStats {
  seat: number;
  /** Hands dealt in. */
  hands: number;
  /** Hands where they chose to put chips in before the flop (blinds don't count). */
  vpip: number;
  /** Hands where they bet or raised before the flop. */
  pfr: number;
  /** Bets and raises after the flop, this session. */
  postBets?: number;
  /** Calls after the flop, this session. */
  postCalls?: number;
  /** Times they faced a bet or raise after the flop, and times they folded to it, this session. */
  postFaced?: number;
  postFolds?: number;
}

/** Adds the hand in `g.log` to each dealt-in player's session stats. */
function recordStats(g: Game): void {
  if (!g.log.length) return;
  const stats =
    g.stats && g.stats.length === g.players.length
      ? g.stats
      : g.players.map((p) => ({ seat: p.seat, hands: 0, vpip: 0, pfr: 0, postBets: 0, postCalls: 0, postFaced: 0, postFolds: 0 }));
  const dealt = new Set(g.log.map((e) => e.seat));
  for (const p of g.players) if (!p.out) dealt.add(p.seat);
  for (const seat of dealt) {
    const pre = g.log.filter((e) => e.seat === seat && e.street === "preflop");
    const raised = pre.some((e) => e.type === "raise" || e.type === "bet");
    const voluntary = raised || pre.some((e) => e.type === "call");
    const post = g.log.filter((e) => e.seat === seat && e.street !== "preflop");
    stats[seat].hands += 1;
    if (voluntary) stats[seat].vpip += 1;
    if (raised) stats[seat].pfr += 1;
    stats[seat].postBets = (stats[seat].postBets ?? 0) + post.filter((e) => e.type === "bet" || e.type === "raise").length;
    stats[seat].postCalls = (stats[seat].postCalls ?? 0) + post.filter((e) => e.type === "call").length;
    const facing = postflopFacing(g.log, seat);
    stats[seat].postFaced = (stats[seat].postFaced ?? 0) + facing.faced;
    stats[seat].postFolds = (stats[seat].postFolds ?? 0) + facing.folds;
  }
  g.stats = stats;
}

export const NEXT_STREET: Record<Street, Street | null> = {
  preflop: "flop",
  flop: "turn",
  turn: "river",
  river: null,
};

export const STREET_CARDS: Record<Street, number> = { preflop: 0, flop: 3, turn: 1, river: 1 };

const clone = (g: Game): Game => structuredClone(g);

export const seatName = (seat: number) => `Seat ${seat + 1}`;

const winsText = (g: Game, seat: number, amount: number) =>
  seat === g.config.heroSeat ? `You win ${amount}` : `${seatName(seat)} wins ${amount}`;

// ---------------------------------------------------------------- seating

function nextSeat(g: Game, from: number, pred: (p: Player) => boolean): number | null {
  const n = g.players.length;
  for (let k = 1; k <= n; k++) {
    const s = (from + k) % n;
    if (pred(g.players[s])) return s;
  }
  return null;
}

const dealtIn = (p: Player) => !p.out;
const live = (p: Player) => !p.out && !p.folded;
const canAct = (p: Player) => live(p) && !p.allIn;

function needsToAct(g: Game, p: Player): boolean {
  return canAct(p) && (!p.acted || p.bet < g.currentBet);
}

/** Seats dealt into this hand, starting at the button and going clockwise. */
function orderFromButton(g: Game): number[] {
  const out: number[] = [];
  const n = g.players.length;
  for (let k = 0; k < n; k++) {
    const s = (g.button + k) % n;
    if (dealtIn(g.players[s])) out.push(s);
  }
  return out;
}

/** Position labels (BTN, SB, BB, UTG … CO) for every seat dealt in. */
export function positions(g: Game): Record<number, string> {
  const order = orderFromButton(g);
  const n = order.length;
  const labels: Record<number, string> = {};
  if (n === 0) return labels;
  if (n === 2) {
    labels[order[0]] = "BTN";
    labels[order[1]] = "BB";
    return labels;
  }
  labels[order[0]] = "BTN";
  labels[order[1]] = "SB";
  labels[order[2]] = "BB";
  const middle = n - 3;
  const tail = ["LJ", "HJ", "CO"].slice(Math.max(0, 3 - (middle - 1)));
  const names: string[] = [];
  const early = middle - tail.length;
  for (let i = 0; i < early; i++) names.push(i === 0 ? "UTG" : `UTG+${i}`);
  names.push(...tail);
  for (let i = 0; i < middle; i++) labels[order[3 + i]] = names[i];
  return labels;
}

// ---------------------------------------------------------------- chips

function put(p: Player, amount: number): void {
  const a = Math.max(0, Math.min(amount, p.stack));
  p.stack -= a;
  p.bet += a;
  p.committed += a;
  if (p.stack === 0) p.allIn = true;
}

export function potTotal(g: Game): number {
  return g.players.reduce((s, p) => s + p.committed, 0);
}

export function toCallFor(g: Game, seat: number): number {
  const p = g.players[seat];
  return Math.max(0, Math.min(g.currentBet - p.bet, p.stack));
}

/** Main pot and side pots, built from what each player committed. */
export function computePots(g: Game): Pot[] {
  const levels = [...new Set(g.players.filter(live).map((p) => p.committed))]
    .filter((x) => x > 0)
    .sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const p of g.players) amount += Math.max(0, Math.min(p.committed, level) - prev);
    const eligible = g.players.filter((p) => live(p) && p.committed >= level).map((p) => p.seat);
    const last = pots[pots.length - 1];
    if (last && last.eligible.join() === eligible.join()) last.amount += amount;
    else pots.push({ amount, eligible, winners: null });
    prev = level;
  }
  // Chips from folded players above the top live level go to the last pot.
  const counted = pots.reduce((s, p) => s + p.amount, 0);
  const rest = potTotal(g) - counted;
  if (rest > 0 && pots.length) pots[pots.length - 1].amount += rest;
  return pots;
}

// ---------------------------------------------------------------- lifecycle

export function createGame(config: Config, button?: number): Game {
  const players: Player[] = Array.from({ length: config.numPlayers }, (_, seat) => ({
    seat,
    stack: config.startStacks?.[seat] ?? config.startStack,
    bet: 0,
    committed: 0,
    folded: false,
    allIn: false,
    out: false,
    acted: false,
    lastAction: null,
  }));
  const g: Game = {
    config,
    players,
    // Default: the hero is in the cutoff-ish spot, so the first hand starts with action.
    button: button ?? (config.heroSeat + config.numPlayers - 1) % config.numPlayers,
    sbSeat: 0,
    bbSeat: 0,
    handNo: 0,
    street: "preflop",
    phase: "complete",
    board: [],
    hero: [],
    currentBet: 0,
    minRaise: config.bb,
    toAct: null,
    log: [],
    pots: [],
    result: null,
  };
  return startHand(g, false);
}

/** Start the next hand. `moveButton` is false only for the very first hand. */
export function startHand(prev: Game, moveButton = true): Game {
  const g = clone(prev);
  if (moveButton) recordStats(g);
  for (const p of g.players) {
    p.bet = 0;
    p.committed = 0;
    p.folded = false;
    p.allIn = false;
    p.acted = false;
    p.lastAction = null;
    p.out = p.stack <= 0;
  }
  g.handNo += 1;
  g.street = "preflop";
  g.board = [];
  g.hero = [];
  g.log = [];
  g.pots = [];
  g.result = null;
  g.payouts = [];
  const sess = sessionOf(g);
  sess.handDecisions = 0;
  sess.handFollowed = 0;

  const dealt = g.players.filter(dealtIn);
  if (dealt.length < 2) {
    g.phase = "complete";
    g.toAct = null;
    g.result = "Need at least two players with chips";
    return g;
  }

  if (moveButton || g.players[g.button].out) {
    g.button = nextSeat(g, g.button, dealtIn)!;
  }

  const headsUp = dealt.length === 2;
  g.sbSeat = headsUp ? g.button : nextSeat(g, g.button, dealtIn)!;
  g.bbSeat = nextSeat(g, g.sbSeat, dealtIn)!;

  const sb = g.players[g.sbSeat];
  const bb = g.players[g.bbSeat];
  put(sb, g.config.sb);
  sb.lastAction = `SB ${sb.bet}`;
  put(bb, g.config.bb);
  bb.lastAction = `BB ${bb.bet}`;
  g.log.push({ street: "preflop", seat: sb.seat, type: "post", to: sb.bet });
  g.log.push({ street: "preflop", seat: bb.seat, type: "post", to: bb.bet });

  g.currentBet = g.config.bb;
  g.minRaise = g.config.bb;
  g.phase = "betting";
  g.toAct = nextSeat(g, g.bbSeat, (p) => needsToAct(g, p));
  if (g.toAct === null) return closeRound(g);
  return g;
}

function awardUncontested(g: Game): Game {
  const winner = g.players.find(live)!;
  const total = potTotal(g);
  winner.stack += total;
  g.pots = [{ amount: total, eligible: [winner.seat], winners: [winner.seat] }];
  g.phase = "complete";
  g.toAct = null;
  g.result = winsText(g, winner.seat, total);
  closeHandResults(g);
  g.payouts = [{ seat: winner.seat, amount: total }];
  return g;
}

/** Betting round is over: return unmatched chips, reset bets, move to the next stage. */
function closeRound(g: Game): Game {
  // An uncalled bet goes back to whoever made it.
  const liveBets = g.players.filter(live).map((p) => p.bet).sort((a, b) => b - a);
  if (liveBets.length >= 2 && liveBets[0] > liveBets[1]) {
    const top = g.players.find((p) => live(p) && p.bet === liveBets[0])!;
    const refund = liveBets[0] - liveBets[1];
    top.bet -= refund;
    top.committed -= refund;
    top.stack += refund;
    if (top.stack > 0) top.allIn = false;
  }

  for (const p of g.players) {
    p.bet = 0;
    if (canAct(p)) p.acted = false;
  }
  g.currentBet = 0;
  g.minRaise = g.config.bb;
  g.toAct = null;

  if (NEXT_STREET[g.street] === null) {
    g.phase = "showdown";
    g.pots = computePots(g);
    return autoAward(g);
  }
  g.phase = "deal";
  return g;
}

/** Pots with only one eligible player pay out on their own. */
function autoAward(g: Game): Game {
  for (const pot of g.pots) {
    if (!pot.winners && pot.eligible.length === 1) {
      pot.winners = [...pot.eligible];
      g.players[pot.eligible[0]].stack += pot.amount;
    }
  }
  return maybeFinish(g);
}

function maybeFinish(g: Game): Game {
  if (g.pots.every((p) => p.winners)) {
    g.phase = "complete";
    const won: Record<number, number> = {};
    for (const pot of g.pots) {
      const share = Math.floor(pot.amount / pot.winners!.length);
      const extra = pot.amount - share * pot.winners!.length;
      pot.winners!.forEach((w, i) => (won[w] = (won[w] ?? 0) + share + (i === 0 ? extra : 0)));
    }
    g.result = Object.entries(won)
      .map(([seat, amt]) => winsText(g, Number(seat), amt))
      .join(" · ");
    g.payouts = Object.entries(won).map(([seat, amount]) => ({ seat: Number(seat), amount }));
    closeHandResults(g);
  }
  return g;
}

// ---------------------------------------------------------------- actions

export interface ActionInput {
  type: ActionType;
  /** For bet/raise: the street total to raise to. */
  to?: number;
}

/** Who acts next, in order, if nobody raises: the current player first. */
export function actingOrder(g: Game): number[] {
  if (g.phase !== "betting" || g.toAct === null) return [];
  const n = g.players.length;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const p = g.players[(g.toAct + k) % n];
    if (needsToAct(g, p)) out.push(p.seat);
  }
  return out;
}

export function legalActions(g: Game) {
  if (g.phase !== "betting" || g.toAct === null) return null;
  const p = g.players[g.toAct];
  const toCall = toCallFor(g, p.seat);
  const maxTo = p.bet + p.stack;
  const minTo = Math.min(maxTo, g.currentBet === 0 ? g.config.bb : g.currentBet + g.minRaise);
  return {
    seat: p.seat,
    canCheck: g.currentBet === p.bet,
    toCall,
    canRaise: maxTo > g.currentBet,
    isBet: g.currentBet === 0,
    minTo,
    maxTo,
  };
}

export function act(prev: Game, input: ActionInput): Game {
  if (prev.phase !== "betting" || prev.toAct === null) return prev;
  const g = clone(prev);
  const p = g.players[g.toAct!];
  const legal = legalActions(g)!;

  switch (input.type) {
    case "fold":
      p.folded = true;
      p.lastAction = "FOLD";
      break;
    case "check":
      if (!legal.canCheck) return prev;
      p.lastAction = "CHECK";
      break;
    case "call":
      if (legal.toCall === 0) {
        p.lastAction = "CHECK";
        input = { type: "check" };
      } else {
        put(p, legal.toCall);
        p.lastAction = p.allIn ? `ALL-IN ${p.bet}` : `CALL ${p.bet}`;
      }
      break;
    case "bet":
    case "raise": {
      if (!legal.canRaise) return prev;
      const to = Math.min(legal.maxTo, Math.max(legal.minTo, Math.round(input.to ?? legal.minTo)));
      const wasBet = g.currentBet === 0;
      put(p, to - p.bet);
      const raiseBy = p.bet - g.currentBet;
      if (raiseBy >= g.minRaise) {
        g.minRaise = raiseBy;
        // A full raise reopens the action for everyone else.
        for (const o of g.players) if (o.seat !== p.seat && canAct(o)) o.acted = false;
      }
      if (p.bet > g.currentBet) g.currentBet = p.bet;
      p.lastAction = p.allIn ? `ALL-IN ${p.bet}` : `${wasBet ? "BET" : "RAISE"} ${p.bet}`;
      input = { type: wasBet ? "bet" : "raise", to: p.bet };
      break;
    }
  }
  p.acted = true;
  g.log.push({ street: g.street, seat: p.seat, type: input.type, to: p.bet });

  if (g.players.filter(live).length === 1) return awardUncontested(g);

  const next = nextSeat(g, p.seat, (o) => needsToAct(g, o));
  if (next === null) return closeRound(g);
  g.toAct = next;
  return g;
}

/** Shortcut: everyone before the hero folds (or calls). Stops at the hero or at the end of the round. */
export function runUntilHero(prev: Game, mode: "fold" | "call"): Game {
  let g = prev;
  const hero = g.config.heroSeat;
  for (let guard = 0; guard < 40; guard++) {
    if (g.phase !== "betting" || g.toAct === null || g.toAct === hero) break;
    g = act(g, { type: mode });
  }
  return g;
}

/** Enter cards for the next street and start its betting round. */
export function dealNext(prev: Game, cards: Card[]): Game {
  if (prev.phase !== "deal") return prev;
  const g = clone(prev);
  const street = NEXT_STREET[g.street]!;
  g.street = street;
  g.board = [...g.board, ...cards].slice(0, 5);
  for (const p of g.players) if (!p.folded && !p.allIn) p.lastAction = null;

  const actors = g.players.filter(canAct);
  if (actors.length < 2) {
    // Everyone else is all-in: no betting, just run out the board.
    return closeRound(g);
  }
  g.phase = "betting";
  g.toAct = nextSeat(g, g.button, (p) => needsToAct(g, p));
  return g;
}

export function setHeroCards(prev: Game, cards: Card[]): Game {
  const g = clone(prev);
  g.hero = cards.slice(0, 2);
  return g;
}

export function setBoard(prev: Game, cards: Card[]): Game {
  const g = clone(prev);
  g.board = cards.slice(0, 5);
  return g;
}

/** Change the blinds; takes effect from the next hand. */
export function setBlinds(prev: Game, sb: number, bb: number): Game {
  const g = clone(prev);
  g.config = { ...g.config, sb: Math.max(0, Math.round(sb)), bb: Math.max(1, Math.round(bb)) };
  return g;
}

export function setName(prev: Game, seat: number, name: string): Game {
  const g = clone(prev);
  const names = g.names ?? g.players.map(() => "");
  const before = names[seat]?.trim() ?? "";
  const after = name.trim().slice(0, 14);
  names[seat] = after;
  g.names = names;
  // A different name means a different person: their history doesn't carry over.
  if (before && after && before.toLowerCase() !== after.toLowerCase() && g.stats?.[seat]) {
    g.stats[seat] = { seat, hands: 0, vpip: 0, pfr: 0, postBets: 0, postCalls: 0, postFaced: 0, postFolds: 0 };
  }
  return g;
}

/** Notes whether your move matched the suggestion shown at the time. */
export function recordDecision(prev: Game, followed: boolean): Game {
  const g = clone(prev);
  const s = sessionOf(g);
  s.decisions += 1;
  s.handDecisions += 1;
  if (followed) {
    s.followed += 1;
    s.handFollowed += 1;
  }
  return g;
}

export function setStack(prev: Game, seat: number, stack: number): Game {
  const g = clone(prev);
  const p = g.players[seat];
  const before = p.stack;
  p.stack = Math.max(0, Math.round(stack));
  // Changing your own money is a top-up or cash-out, not a win or loss.
  if (seat === g.config.heroSeat) sessionOf(g).buyIn += p.stack - before;
  if (p.stack > 0 && p.allIn && g.phase !== "complete") p.allIn = false;
  return g;
}

/** Award one pot to one or more winners (split pot). */
export function awardPot(prev: Game, potIndex: number, winners: number[]): Game {
  if (prev.phase !== "showdown" || winners.length === 0) return prev;
  const g = clone(prev);
  const pot = g.pots[potIndex];
  if (!pot || pot.winners) return prev;
  pot.winners = winners;
  const share = Math.floor(pot.amount / winners.length);
  const extra = pot.amount - share * winners.length;
  winners.forEach((w, i) => (g.players[w].stack += share + (i === 0 ? extra : 0)));
  return maybeFinish(g);
}

export function nextStreetLabel(g: Game): string {
  const s = NEXT_STREET[g.street];
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}
