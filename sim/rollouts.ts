import { analyze } from "../src/lib/poker/analyze";
import { DECISION_FEATURES, decisionVector, type Candidate } from "../src/lib/poker/learned";
import { BotPolicy, type Population } from "./bots";
import { playHand, type DecisionView, type Move, type Policy } from "./engine";
import { Rng } from "./rng";
import { BB, makeTable, SB, streams } from "./table";
import { toRequest } from "./evaluate";

/**
 * Counterfactual rollouts for learning decisions.
 *
 * For each hand: play it with the current policy and record the hero's
 * decisions; pick one decision at random; replay the whole hand once per
 * candidate move (earlier hero moves reproduced exactly, later ones by the
 * current policy). Cards and opponents are identical in every replay, so the
 * differences in results come from the move alone.
 */

export interface RolloutData {
  rows: number;
  states: number;
  x: Float32Array;
  /** Result minus the average over this state's moves, in big blinds. */
  y: Float32Array;
  /** Raw result in big blinds. */
  net: Float32Array;
  /** State index of each row, and whether the row is the current policy's move. */
  state: Int32Array;
  isDefault: Uint8Array;
  /** Whether the row is the base engine's own move (before any learned override). */
  isBase: Uint8Array;
}

const FAST = { iterations: 2500, evIterations: 1200 };

function toEngineMove(c: Candidate, v: DecisionView): Move {
  if (c.id === 0) return v.toCall > 0 ? { type: "fold" } : { type: "check" };
  if (c.id === 1) return v.toCall > 0 ? { type: "call" } : { type: "check" };
  return { type: "raise", to: c.to };
}

function adviceMove(v: DecisionView, action: string, sizeTo?: number): Move {
  if (action === "fold") return v.toCall > 0 ? { type: "fold" } : { type: "check" };
  if (action === "check") return { type: "check" };
  if (action === "call") return { type: "call" };
  return { type: "raise", to: v.streetTo + Math.max(1, sizeTo ?? v.minRaiseTo - v.streetTo) };
}

/** Plays the current policy; optionally replays recorded moves and forces one move. */
class RolloutHero implements Policy {
  record: { view: DecisionView; move: Move; context?: ReturnType<typeof analyze>["decision"] }[] = [];
  private i = 0;

  constructor(
    private prefix: Move[] = [],
    private forced: Move | null = null,
    private wantInfo = false,
  ) {}

  decide(v: DecisionView): Move {
    const k = this.i++;
    if (k < this.prefix.length) return this.prefix[k];
    if (k === this.prefix.length && this.forced) return this.forced;
    const r = analyze(toRequest(v, true), { ...FAST, withDecision: this.wantInfo });
    const move = adviceMove(v, r.advice.action, r.advice.sizeTo);
    if (this.wantInfo) this.record.push({ view: v, move, context: r.decision });
    return move;
  }
}

class Grow {
  x = new Float32Array(1 << 16);
  y: number[] = [];
  net: number[] = [];
  state: number[] = [];
  isDefault: number[] = [];
  isBase: number[] = [];
  rows = 0;
  push(features: Float32Array, y: number, net: number, state: number, isDefault: boolean, isBase: boolean) {
    const n = DECISION_FEATURES.length;
    if ((this.rows + 1) * n > this.x.length) {
      const nx = new Float32Array(this.x.length * 2);
      nx.set(this.x);
      this.x = nx;
    }
    this.x.set(features, this.rows * n);
    this.y.push(y);
    this.net.push(net);
    this.state.push(state);
    this.isDefault.push(isDefault ? 1 : 0);
    this.isBase.push(isBase ? 1 : 0);
    this.rows++;
  }
}

export function collectRollouts(seed: number, count: number, pop: Population, stateOffset: number): RolloutData {
  const out = new Grow();
  let states = 0;
  const feat = new Float32Array(DECISION_FEATURES.length);
  for (let h = 0; h < count; h++) {
    const spec = makeTable(seed + h, pop);
    const pick = new Rng(spec.seed * 31 + 11);
    const run = (hero: RolloutHero) => {
      const rng = streams(spec.seed);
      const policies: Record<number, Policy> = {};
      for (const s of spec.seats) policies[s] = new BotPolicy(spec.personas[s], rng.bot(s));
      policies[spec.heroSeat] = hero;
      const r = playHand({ seats: spec.seats, button: spec.button, stacks: spec.stacks, policies, sb: SB, bb: BB, deckRng: rng.deck });
      return r.net[spec.heroSeat] / BB;
    };

    const first = new RolloutHero([], null, true);
    const baseNet = run(first);
    const decisions = first.record.filter((d) => d.context);
    if (decisions.length === 0) continue;
    // Most hands end preflop for the hero; keep only a quarter of those so replays go mostly to postflop spots.
    if (!decisions.some((d) => d.view.street !== "preflop") && pick.next() < 0.75) continue;
    // Postflop spots (bluffs, value bets, call-downs) are rarer but matter most: sample them 6× as often.
    const weights = decisions.map((d) => (d.view.street === "preflop" ? 1 : 6));
    const k = first.record.indexOf(pick.weighted(decisions, weights));
    const info = first.record[k].context!;
    const prefix = first.record.slice(0, k).map((d) => d.move);

    // Replay every move, the current policy's own move included, so all are scored the same way.
    const nets = info.moves.map((mv) => run(new RolloutHero(prefix, toEngineMove(mv, first.record[k].view))));
    void baseNet;
    const mean = nets.reduce((a, b) => a + b, 0) / nets.length;
    const stateId = stateOffset + states++;
    const engineChosen = info.sim?.engineChosen ?? info.chosen;
    info.moves.forEach((mv, j) => {
      decisionVector(info.context, mv, feat, info.sim?.board ?? []);
      out.push(feat, nets[j] - mean, nets[j], stateId, j === info.chosen, j === engineChosen);
    });
  }
  return {
    rows: out.rows,
    states,
    x: out.x.slice(0, out.rows * DECISION_FEATURES.length),
    y: Float32Array.from(out.y),
    net: Float32Array.from(out.net),
    state: Int32Array.from(out.state),
    isDefault: Uint8Array.from(out.isDefault),
    isBase: Uint8Array.from(out.isBase),
  };
}
