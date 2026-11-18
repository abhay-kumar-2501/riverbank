import type { HistoryEntry } from "../src/lib/poker/ranges";

/**
 * Population statistics computed the same way for real and simulated hands,
 * so the simulated players can be calibrated to match real ones.
 */

export interface HandLike {
  seats: number[];
  history: HistoryEntry[];
  /** Optional stable player IDs per seat (real data); simulated hands use persona IDs. */
  players?: string[];
}

export interface PopStats {
  hands: number;
  /** Per-player-hand rates. */
  vpip: number;
  pfr: number;
  threeBet: number;
  /** The first raiser folds when re-raised (their first action after the re-raise). */
  foldTo3bet?: number;
  sawFlop: number;
  wentToShowdown: number;
  /** Preflop raiser bets the flop when checked to or first in. */
  cbet: number;
  foldToCbet: number;
  /** Postflop aggression: (bets + raises) / (bets + raises + calls). */
  aggression: number;
  /** Share of postflop bets by size bucket (<40%, <80%, <125%, bigger). */
  betSizes: number[];
  /** Fold rate when facing a postflop bet, by size bucket. */
  foldToBet: number[];
  /** Distribution of per-player VPIP for players with ≥ `minHands` hands (10 bins of 10%). */
  vpipHist: number[];
  pfrHist: number[];
  tableSize: number[];
}

/**
 * `include` limits the per-player counts to some seats (for example only the opponents,
 * or only players of one type); hand-level context such as who raised first still uses
 * every seat, so the numbers mean the same thing as for the whole table.
 */
export function computeStats(hands: HandLike[], minHands = 50, include?: (h: HandLike, seat: number) => boolean): PopStats {
  let ph = 0;
  let vpip = 0;
  let pfr = 0;
  let tb = 0;
  let tbOpp = 0;
  let f3 = 0;
  let f3Opp = 0;
  let flop = 0;
  let sd = 0;
  let cbet = 0;
  let cbetOpp = 0;
  let ftc = 0;
  let ftcOpp = 0;
  let agg = 0;
  let pas = 0;
  const sizes = [0, 0, 0, 0];
  const facing = [0, 0, 0, 0];
  const folds = [0, 0, 0, 0];
  const perPlayer = new Map<string, { hands: number; vpip: number; pfr: number }>();
  const tables = new Array(11).fill(0);

  for (const h of hands) {
    tables[Math.min(10, h.seats.length)]++;
    const inc = (seat: number) => !include || include(h, seat);
    // Preflop.
    let raises = 0;
    let lastRaiser = -1;
    let opener = -1;
    let openerFaced = false;
    const vol = new Set<number>();
    const raised = new Set<number>();
    for (const e of h.history) {
      if (e.street !== "preflop") break;
      if (raises === 2 && e.seat === opener && !openerFaced && e.type !== "post") {
        openerFaced = true;
        if (inc(e.seat)) {
          f3Opp++;
          if (e.type === "fold") f3++;
        }
      }
      if (e.type === "call" || e.type === "raise") vol.add(e.seat);
      if (e.type === "raise") {
        raised.add(e.seat);
        if (raises === 1) tb++;
        if (raises === 0) opener = e.seat;
        raises++;
        lastRaiser = e.seat;
      }
      if (raises === 1 && e.seat !== lastRaiser && e.type !== "post") tbOpp++;
    }
    for (const s of h.seats) {
      if (!inc(s)) continue;
      ph++;
      if (vol.has(s)) vpip++;
      if (raised.has(s)) pfr++;
      const id = h.players?.[s];
      if (id) {
        const p = perPlayer.get(id) ?? { hands: 0, vpip: 0, pfr: 0 };
        p.hands++;
        if (vol.has(s)) p.vpip++;
        if (raised.has(s)) p.pfr++;
        perPlayer.set(id, p);
      }
    }

    // Postflop.
    const folded = new Set(h.history.filter((e) => e.street === "preflop" && e.type === "fold").map((e) => e.seat));
    const inFlop = h.seats.filter((s) => !folded.has(s));
    if (!h.history.some((e) => e.street !== "preflop")) {
      if (inFlop.length > 1 && h.history.length > 0) {
        // All-in preflop runouts have no postflop actions but still see a flop.
      }
    }
    const sawFlopSeats = h.history.some((e) => e.street === "flop") ? inFlop.filter(inc) : [];
    flop += sawFlopSeats.length;
    const allFolds = new Set(h.history.filter((e) => e.type === "fold").map((e) => e.seat));
    if (h.history.some((e) => e.street === "river")) {
      const remaining = h.seats.filter((s) => !allFolds.has(s));
      if (remaining.length > 1) sd += remaining.filter(inc).length;
    }

    let pot = 0;
    let street = "preflop";
    let streetTo = new Map<number, number>();
    let currentBet = 0;
    let flopBetBy = -1;
    let firstFlopAction = true;
    for (const e of h.history) {
      if (e.street !== street) {
        street = e.street;
        streetTo = new Map();
        currentBet = 0;
      }
      const prev = streetTo.get(e.seat) ?? 0;
      const toCall = currentBet - prev;
      if (street !== "preflop") {
        const counted = inc(e.seat);
        if (street === "flop" && lastRaiser >= 0 && e.seat === lastRaiser && currentBet === 0) {
          if (counted) cbetOpp++;
          if (e.type === "bet") {
            if (counted) cbet++;
            flopBetBy = e.seat;
          }
        }
        if (counted && street === "flop" && flopBetBy === lastRaiser && flopBetBy >= 0 && e.seat !== lastRaiser && toCall > 0 && firstFlopAction) {
          ftcOpp++;
          if (e.type === "fold") ftc++;
        }
        if (e.type === "raise" && street === "flop") firstFlopAction = false;
        if (counted) {
          if (e.type === "bet" || e.type === "raise") agg++;
          else if (e.type === "call") pas++;
          if (e.type === "bet") sizes[bucket((e.to - prev) / Math.max(1, pot))]++;
          if (toCall > 0 && (e.type === "fold" || e.type === "call" || e.type === "raise")) {
            const b = bucket(toCall / Math.max(1, pot - toCall));
            facing[b]++;
            if (e.type === "fold") folds[b]++;
          }
        }
      }
      if (e.type === "post" || e.type === "call" || e.type === "bet" || e.type === "raise") {
        pot += Math.max(0, e.to - prev);
        streetTo.set(e.seat, e.to);
        currentBet = Math.max(currentBet, e.to);
      }
    }
  }

  const vpipHist = new Array(10).fill(0);
  const pfrHist = new Array(10).fill(0);
  let players = 0;
  for (const p of perPlayer.values()) {
    if (p.hands < minHands) continue;
    players++;
    vpipHist[Math.min(9, Math.floor((p.vpip / p.hands) * 10))]++;
    pfrHist[Math.min(9, Math.floor((p.pfr / p.hands) * 10))]++;
  }
  const norm = (a: number[]) => {
    const s = a.reduce((x, y) => x + y, 0) || 1;
    return a.map((x) => x / s);
  };
  return {
    hands: hands.length,
    vpip: vpip / ph,
    pfr: pfr / ph,
    threeBet: tb / Math.max(1, tbOpp),
    foldTo3bet: f3 / Math.max(1, f3Opp),
    sawFlop: flop / ph,
    wentToShowdown: sd / Math.max(1, flop),
    cbet: cbet / Math.max(1, cbetOpp),
    foldToCbet: ftc / Math.max(1, ftcOpp),
    aggression: agg / Math.max(1, agg + pas),
    betSizes: norm(sizes),
    foldToBet: folds.map((f, i) => f / Math.max(1, facing[i])),
    vpipHist: players ? norm(vpipHist) : [],
    pfrHist: players ? norm(pfrHist) : [],
    tableSize: norm(tables),
  };
}

function bucket(f: number): number {
  return f < 0.4 ? 0 : f < 0.8 ? 1 : f < 1.25 ? 2 : 3;
}

/** A single number for how far apart two populations are (smaller = closer). */
export function statDistance(a: PopStats, b: PopStats): number {
  const sq = (x: number, y: number, w = 1) => w * (x - y) ** 2;
  let d =
    sq(a.vpip, b.vpip, 4) +
    sq(a.pfr, b.pfr, 4) +
    sq(a.threeBet, b.threeBet, 2) +
    sq(a.sawFlop, b.sawFlop, 2) +
    sq(a.wentToShowdown, b.wentToShowdown, 2) +
    sq(a.cbet, b.cbet, 2) +
    sq(a.foldToCbet, b.foldToCbet, 2) +
    sq(a.aggression, b.aggression, 3);
  for (let i = 0; i < 4; i++) d += sq(a.betSizes[i], b.betSizes[i]) + sq(a.foldToBet[i], b.foldToBet[i], 1.5);
  return Math.sqrt(d);
}
