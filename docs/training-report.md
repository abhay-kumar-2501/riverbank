# Training report: simulated players

The scripts that produced these results, with their seeds and data splits,
are in [`sim/experiments/`](../sim/experiments/README.md).

## What was built

- **`sim/engine.ts`**: a fast no-limit hold'em engine: blinds, minimum
  raises, all-ins, uncalled bets returned, side pots, showdowns. It writes
  the same action log as the live tracker, so `/api/analyze` reads
  simulated hands exactly as it reads real ones. Every deal is replayable
  from its seed.
- **`sim/bots.ts`**: human-like players. Every hand, every seat draws a
  fresh personality (no memory between hands) from seven types: tight
  ("nit"), solid regular ("TAG"), loose-aggressive, loose-passive ("fish"),
  calling station, maniac, and nervous bluffer. Each trait is randomly
  varied. Bluffing tendency is drawn per player per hand and is zero about
  30% of the time, so a hand can have no bluffers, one, or several. Bet
  sizing styles vary too: honest, random, reverse tells, fixed.
- **`sim/collect.ts` + `sim/fit.ts`**: play millions of all-bot hands,
  record every decision with the real hole cards, and fit smoothed
  probability tables:
  - preflop: for each action (for example "opened from the cutoff" or
    "called a raise in the big blind"), which starting hands take it,
  - postflop: for each situation (street, facing a bet or not, bet-size
    group, heads-up or multiway, preflop raiser or not, acting last or
    not), how likely each hand group (monster, two pair, top pair, weak
    pair, draw, high card, nothing) is to check, bet each size, call,
    raise or fold.

  Rare situations are smoothed toward the overall mix (empirical Bayes),
  so thin data can't produce extreme numbers.
- **`sim/evaluate.ts`**: scores the advice against a **held-out**
  population (B: more loose, aggressive and tricky players, wider trait
  variation, more misleading bet sizes) that the tables were never fitted
  on. Every hand is replayed once per strategy with the same cards and
  opponents, so differences come from the strategy, not luck.

## How accuracy is measured

| Metric | Meaning |
|---|---|
| Win rate (bb/100) | Big blinds won per 100 hands by a player following the advice |
| Paired edge | Advice minus another strategy on the same deals (luck cancels out) |
| Equity error | \|predicted chance to win − true chance against the opponents' real cards\| |
| Equity calibration | When the app says X%, how often the hero actually wins |
| Read information | log₂(probability the range gave the real hand ÷ "any two cards"); above 0 is better than guessing |
| Real hand ruled out | How often the range gave the real hand almost no weight |
| Fold calibration | When the app predicts "they fold X% of the time", how often they did |

## Real hand data

Source: the public PHH dataset (University of Toronto, MIT licence,
https://github.com/uoftcprg/phh-dataset), downloaded sparsely into
`sim/data/` (git-ignored):

- **HandHQ, Absolute Poker $0.25/$0.50, July 2009**: 385,068 real online
  hands with anonymized but consistent player IDs (hole cards only at
  showdown).
- **Pluribus vs. professionals** (Brown & Sandholm, Science 2019): 10,000
  six-player hands with **every hole card revealed**.

`sim/phh.ts` converts both into the app's own action log, so real hands
are analysed exactly like live ones.

### Calibrating the simulated players to real people

The first simulated players folded far too little. Measured the same way
(`sim/stats.ts`):

| Statistic | First bots (A) | Real 50NL | Fitted population H |
|---|---|---|---|
| Hands played (VPIP) | 29.1% | 29.8% | 32.8% |
| Raised preflop (PFR) | 14.5% | 10.1% | 9.4% |
| Re-raise | 6.0% | 3.4% | 3.6% |
| Saw the flop | 20.1% | 29.7% | 29.9% |
| Reached showdown (after the flop) | 52.5% | 21.9% | 25.8% |
| Continuation bet by the preflop raiser | 32.4% | 67.1% | 64.5% |
| Fold to that bet | 34.1% | 55.7% | 60.6% |
| Fold to a bet: small / medium / large / overbet | 24 / 35 / 46 / 61% | 43 / 60 / 69 / 78% | 49 / 59 / 65 / 78% |

Two real habits were missing from the bots: continuation betting and a
general tendency to fold without a strong hand. After adding both as
traits, an evolution-strategy search over the type mix, trait scales,
sizing styles and table sizes (`fitpop`) matched the real statistics,
including the spread of individual players' styles. A second population
(P) was fitted to the Pluribus-vs-pros statistics.

Training uses a per-seat mix: 50% H (real-like), 30% A (broad random
types), 20% P (strong players). Testing uses groups never trained on.

## Results

What ships: opponent-action model v1 with its real-data bias
correction, calibration tables v3, and the round-3 learned decision layer
with a 2-big-blind override margin (see the last sections).

### Leakage controls

- Population P is fitted only to the **first 5,000** Pluribus hands; every
  real-hand evaluation uses only the **other 5,000**.
- The bias correction and the frequency baseline are fitted only on
  **Absolute 50NL**; the real next-action tests use **Full Tilt 50NL** and
  **Absolute 200NL**, which nothing is fitted to.
- Training, tuning, rollout and test hands use non-overlapping seeds; test
  populations B and C are never trained on; validation splits hold out
  whole sessions (action model) or whole decision points (decision model);
  the decision model's override margin is chosen on validation, not test.

### Opponent-action model (stage 1)

Trained on 6M decisions from the calibrated mix; scored on population B:

| Model | Held-out log loss |
|---|---|
| **Learned action model (boosted trees, 21 features)** | **0.638** |
| Hand-strength table | 0.806 |
| No hand information | 0.937 |

### Predicting real players' next action (held-out sites, no hole cards)

| | Learned model + real-data bias | Frequency model fitted on real data | Trained tables | Uniform |
|---|---|---|---|---|
| Full Tilt 50NL: log loss (29,560 decisions) | **1.052** | 1.080 | 1.090 | 1.676 |
| Full Tilt 50NL: fold Brier (10,850) | **0.211** | 0.215 | 0.225 | — |
| Absolute 200NL: log loss (32,115) | **1.007** | 1.027 | 1.027 | 1.674 |
| Absolute 200NL: fold Brier (11,442) | **0.209** | 0.212 | 0.226 | — |

Without the bias correction the learned model scored 1.092 / 1.042: the
correction (24 situation keys, fitted on 104,282 Absolute 50NL decisions)
is what moves it past a model fitted directly to real frequencies.

### Simulated held-out play (9,000 hands, paired against a solid regular)

| Edge over the regular (bb/100) | v2 tables | v3 tables | v3 + action model |
|---|---|---|---|
| Population H (fitted to real 50NL) | +31.5 ± 10.7 | +36.8 ± 10.8 | **+45.5 ± 10.8** |
| Population C (tough) | +23.4 ± 9.1 | +24.4 ± 9.8 | **+28.3 ± 10.0** |
| Population B (loose, sticky) | +12.1 ± 12.7 | +4.0 ± 13.4 | **+18.3 ± 13.4** |

### Real Pluribus hands (held-out half, 10,000 decisions)

| | v2 tables | v3 tables | v3 + action model + bias |
|---|---|---|---|
| Read information (bits/opponent) | 0.254 | 0.258 | 0.251 |
| Win-chance error (random hands: 12.1 pts) | 10.67 pts | 10.65 pts | **10.58 pts** |
| Matches Pluribus's move | **79.6%** | 77.2% | 76.4% |

The v3 models expect real players' higher fold rates, so they bet and
raise more often where Pluribus (playing professionals) checked or
called: agreement drops a few points while results against real-like
players improve.

### Strategy re-tuning (population H, 25,000 paired hands each)

Opening ×1.25 (+3.8 ± 2.8) and defending ×1.3 (+3.6 ± 2.9) were positive
here and in the first sweep, and are now the defaults.

### Learned decisions from counterfactual rollouts (stage 3)

240,000 simulated hands; at 94,000 decision points every candidate move
(fold, check/call, three bet sizes, all-in) was replayed on identical
cards, with the opponents' random choices pinned (common random numbers).
A 5-model GBDT ensemble learned each move's gain over the average move.
Decision points were split 80/10/10; the override margin was chosen on
the validation tenth only.

| | Gain per decision (bb) | Moves changed |
|---|---|---|
| Validation, chosen margin 0.25 bb | +0.36 | 44% |
| **Test tenth (never seen)** | **+0.36 ± 0.14** | 44% |

Held-out play, 12,000 deals per group (seeds 6,000,000+; no seed overlap
with any training, tuning or rollout data), bb/100 with the same cards
for every player type:

| Opponents | Helper + learned | Helper, no learned | Solid regular | Learned − no learned |
|---|---|---|---|---|
| B (loose, never trained on) | 110.1 | 56.7 | 47.0 | **+53.4 ± 21.8** |
| C (tough, never trained on) | 122.4 | 44.5 | 0.1 | **+77.9 ± 17.8** |
| H (fitted to real 50NL) | 111.8 | 61.8 | 22.7 | **+50.0 ± 17.3** |
| P (fitted to pros, training half) | 156.5 | 64.9 | 22.5 | **+91.7 ± 17.6** |

Win-chance estimates stay calibrated (predicted → true within 1–2 points
in every decile). Fold predictions are well calibrated against C, H and P;
against the loose group B the helper expects about 13 points more folds
than happen. That group calls much more than any real population
measured, and the learned layer still adds +53 bb/100 there.

### Policy iteration, round 2 (stage 4)

The helper *with* the round-1 learned layer then played 400,000 more
rollout hands (fresh seeds 60,000,000+), so the second model learns what
to do when its own later decisions are also good, not just the old
heuristic's. Model v2 was trained on rounds 1 + 2 together (1.6 M rows,
298,000 decision points; split by decision point, margin chosen on
validation).

| | Gain per decision (bb) | Moves changed |
|---|---|---|
| Validation, chosen margin 0 | +0.31 ± 0.09 | 57% |
| **Test tenth (never seen)** | **+0.26 ± 0.09** | 57% |

The per-decision gain is measured against a stronger starting policy now
(round-1 moves are part of the data), so it is not comparable with stage 3
directly. The deciding test is play. Held-out play used 12,000 deals per group
at seeds 7,000,000+, which no training, tuning or earlier evaluation touched:

| Opponents | Learned v2 | Learned v1 | No learned | Solid regular | v2 − v1 |
|---|---|---|---|---|---|
| B (loose) | 100.5 | 110.4 | 58.9 | 30.9 | −9.8 ± 22.1 |
| C (tough) | 138.5 | 106.2 | 42.7 | −3.9 | +32.3 ± 16.4 |
| H (real 50NL) | 157.9 | 165.1 | 57.1 | 22.3 | −7.3 ± 16.9 |
| P (pros) | 174.7 | 135.7 | 57.0 | 11.0 | +38.9 ± 17.2 |
| **Average** | | | | | **+13.5 ± 9.1** |

v2 is ahead on average (about 1.5 standard errors), so it became the
starting point for round 3. A fresh-seed confirmation decides what ships
(below).

### A bigger opponent model that did *not* ship (stage 6)

The opponent-action model was retrained on twice the simulated data
(12 M rows, fresh seeds 700,000,000+, 63 leaves per tree, 450 rounds), and
its real-data bias correction was refitted on Absolute 50NL. On simulated
held-out play it predicts better (log loss 0.641). The test that matters,
though, is predicting real players' next action on the two sites it never saw:

| Held-out site | Log loss, v1 | Log loss, v2 | Fold Brier, v1 | Fold Brier, v2 |
|---|---|---|---|---|
| Full Tilt 50NL (29,560 decisions) | **1.0517** | 1.0550 | 0.2108 | 0.2108 |
| Absolute 200NL (32,115 decisions) | **1.0069** | 1.0124 | 0.2085 | 0.2085 |

The bigger model fit the simulated players more closely and real players
no better. The smaller v1 model stays: it is as accurate on real hands
and about twice as fast.

### Policy iteration, round 3 (stage 7) and a margin pitfall

400,000 more rollout hands (seeds 80,000,000+) were played by the helper
using the v2 model, and v3 was trained on all three rounds (2.9 M rows,
543,000 decision points).

The validation step picked an override margin of 1.5 bb, and in play the
v3 model as exported **lost** to v2 by 43–86 bb/100 in every group. The model was fine. The
margin was the problem. Each margin is scored against the move the
*rollout policy* made, and in round 3 that policy was already v2, a much
stronger baseline than the plain heuristic. The tuning concluded "only
override when very sure". In the app, though, the margin gates overrides of the
heuristic, so v3 changed just 4.6% of moves and played close to the
no-learned helper.

So v3 was re-checked at margin 0 (the app's floor is 0.1 bb) on the same
selection seeds (9,000,000+), paired against v2:

| Opponents | v3, margin 0 | v2 | v3 − v2 |
|---|---|---|---|
| B (loose) | 140.0 | 135.3 | +4.7 ± 15.6 |
| C (tough) | 187.2 | 166.3 | +20.9 ± 12.2 |
| H (real 50NL) | 178.1 | 183.3 | −5.2 ± 11.4 |
| P (pros) | 155.0 | 143.0 | +12.0 ± 12.1 |
| **Average** | | | **+8.1 ± 6.5** |

On v3's test tenth, the gain over v2's own moves was +0.17 ± 0.06 bb per
decision at margin 0. Both measures point the same way, so v3 went to
the final confirmation at margin 0. In later rounds, each margin should be
scored against the heuristic move as well as the rollout policy's move.

### Final confirmation on fresh seeds (v3, margin 0)

24,000 deals per group at seeds 11,000,000+, which no training, tuning or
selection step touched. Results are in bb/100, with the same cards for every player type:

| Opponents | Helper + learned v3 | Helper, no learned | Solid regular | Learned − no learned |
|---|---|---|---|---|
| B (loose) | 134.2 | 57.8 | 37.9 | **+76.4 ± 15.1** |
| C (tough) | 155.7 | 44.2 | 22.0 | **+111.4 ± 11.6** |
| H (real 50NL) | 163.9 | 64.4 | 25.9 | **+99.5 ± 12.0** |
| P (pros) | 177.7 | 50.3 | 11.8 | **+127.4 ± 11.7** |

### Does tracking opponents over a session pay? (seeds 13,000,000+)

200-hand sessions against the same players, with the app's running
statistics fed back in each hand, compared with the same helper that
forgets everyone after every hand:

| Opponents | With tracking | Without | Difference |
|---|---|---|---|
| C (tough) | 172.8 | 162.7 | +10.1 ± 8.1 |
| H (real 50NL) | 176.0 | 165.2 | +10.8 ± 7.5 |

Together: **+10.5 ± 5.5 bb/100**. Tracking also fixes most of the fold
over-estimate. Against H the helper expects 55.9% folds and gets 56.7%,
where without tracking it expected 59.9% and got 52.8%.

### Real-hand safety check, and the margin that ships

The last check replays the held-out Pluribus half (10,000 decisions
with every card known) and asks how often the advice matches what the
real player did (fold / check-call / bet-raise). With v3 at margin 0 the
match **fell from 74.1% to 24.5%**. In 525 of the 994 spots where
Pluribus or a pro folded, the helper raised instead. Seven engine sanity tests also
failed (for example K-10 offsuit under the gun was no longer folded, and
a weak hand facing a re-raise was played on).

The simulation results above are real against the simulated players,
but this says the small overrides exploit habits of those players
that strong real players do not share. The real-hand match for a range of
margins:

| Override margin (bb) | 0.1 | 0.5 | 1 | 2 | 3 | no learned layer |
|---|---|---|---|---|---|---|
| Matches the real player | 24.5% | 44.5% | 61.6% | **73.2%** | 74.0% | 74.1% |

The learned layer now only overrides the engine when it predicts at
least **2 big blinds** of gain. At that margin the advice matches real
players as often as the engine alone, and all 117 tests pass. One new
test checks that the learned layer never folds aces and never plays 7-2
offsuit into a re-raise.

Choosing the margin used the held-out Pluribus half, so that half is now
a selection set, not a clean test, for the decision layer. The margin-2
model was then played on fresh seeds (15,000,000+) against all four groups:

| Opponents | Helper + learned (2 bb margin) | Helper, no learned | Solid regular | Learned − no learned |
|---|---|---|---|---|
| B (loose) | 71.5 | 67.3 | 39.1 | +4.2 ± 9.7 |
| C (tough) | 71.2 | 44.4 | 18.9 | **+26.8 ± 8.0** |
| H (real 50NL) | 83.0 | 61.5 | 26.6 | **+21.5 ± 8.4** |
| P (pros) | 63.6 | 36.7 | 7.5 | **+26.9 ± 8.1** |
| **Average** | | | | **+19.9 ± 4.3** |

The margin trades about four fifths of the simulated gain for advice that real strong
players would recognise. The learned layer still adds about 20 bb/100,
and the whole helper beats a solid regular by 33–56 bb/100 in every
group. Adding session tracking (+10 bb/100) gives the full live app.

### First check on real hands (Pluribus vs. pros, every card known)

6,000 sampled decisions, tables v2 (trained on the first bots only):

| | Hand-written ranges | Trained v2 | Original logic (v1) |
|---|---|---|---|
| Information about opponents' real cards | −0.61 bits | **+0.27 bits** | — |
| Real hand wrongly ruled out | 6.3% | **0.17%** | — |
| Win-chance error (vs. 11.9 pts for random hands) | 10.4 pts | 10.4 pts | 11.9 pts |
| Advice matches Pluribus's move (fold / check-call / bet-raise) | 76.4% | **81.7%** | 66.3% |

### Safety rules on the learned layer (after the overnight run)

A probe of standard spots (110 preflop, 228 postflop) found repeated
plays that work against the simulated players but that real players
punish. Three small rules now stop the learned layer from making them.
The engine's own advice stands in those spots:

| Rule | What it stops | Same deals with − without (bb/100, seeds 17,000,000+) |
|---|---|---|
| Wet-board guard (temporary) | On the flop or turn with a flush or straight draw on board, trading a bet or raise for a check or call | +1.0 ± 1.9 |
| No deep preflop all-ins | Shoving 100 big blinds preflop with big pairs (bots call too wide) | −1.9 ± 3.4, together with the next rule |
| No oversized all-in bluffs | All-ins over 1.5× the pot with under a 50% chance of winning (bots fold too often) | (measured together with the rule above) |

Neither change is statistically significant against the simulated players, and both
rules remove plays that only pay against them. The guard was meant as
temporary, to come out once a decision model that sees board texture beats
the current model with the guard on. The first such model did not (below),
so the guard stays.

### A decision model that sees board texture (v4, did *not* ship)

The idea: give the learned layer the board's texture so it learns on its own
not to slow-play on draw-heavy boards, then remove the wet-board guard.

- **Inputs:** four new ones (board paired, most cards of one suit, how
  connected the ranks are, top card), 30 in all.
- **Training data:** 500,000 fresh rollout hands (seeds 2,000,000,000+)
  played under the shipped policy. The margin is scored against the base
  engine's move, the same way the app applies it.
- **Training result:** test gain over the base move is +0.41 ± 0.10 bb per
  decision at margin 0, and +0.23 ± 0.07 at margin 1 on validation. That is
  similar to v3.

Real held-out Pluribus half (10,000 decisions; how often the advice matches
the real player's fold / passive / aggressive move):

| Model | Match |
|---|---|
| Shipped: v3, margin 2, with guard | 73.2% |
| v4, margin 0.5, no guard | 70.0% |
| v4, margin 1, no guard (picked: smallest margin within 1 point) | 73.1% |
| v4, margin 1.5, no guard | 73.6% |
| v4, margin 2, no guard | 73.8% |
| v4, margin 3, no guard | 74.0% |

Same simulated deals (12,000 hands per population, fresh seeds 19,000,000+),
v4 at margin 1 with no guard vs. the shipped v3 with the guard (bb/100):

| Population | v4 − shipped | v4 − no learned layer |
|---|---|---|
| B | +0.2 ± 8.7 | +17.8 ± 10.0 |
| C | −2.9 ± 6.9 | −0.3 ± 8.5 |
| H | −1.0 ± 6.9 | +8.0 ± 7.8 |
| P | −5.5 ± 7.7 | +10.7 ± 8.5 |
| Average | −2.3 ± 3.8 | |

v4 ties on real hands and is slightly behind in simulation (not
significant). The rule was that v4 must beat the shipped model, so it did
not ship. It also did not fix the problem by itself:

- With the guard off, neither model slow-plays any of 96 strong-hand
  wet-board spots (sets, two pair, overpairs on four draw-heavy boards).
- On the set of fours on Q♦ 9♥ 4♥ 2♣, v4 rates calling at +16.1 against
  raising at +17.9. v3 rates them +9.4 against +15.5. So v4 actually rates
  calling there more highly than v3 does.

The guard costs nothing measurable (+1.0 ± 1.9 bb/100), so it stays until a
model wins outright.

## Playing against Claude Haiku

`sim/haiku.ts` plays the helper against Claude Haiku 5.5 in duplicate
format. Every deal is played twice with the two swapping seats, so the
cards cancel out and the result measures skill. Haiku sees the table in
words (position, cards, stacks in big blinds, the action so far, the
amount to call and the legal moves). It answers in a fixed JSON format;
illegal answers are repaired and counted. It needs an Anthropic API key
in `ANTHROPIC_API_KEY`, and each decision is one API call.

```
npx esbuild sim/haiku.ts --bundle --platform=node --format=esm --outfile=sim/dist/haiku.mjs
node sim/dist/haiku.mjs --hands 200 --players 2            # heads-up, 400 games
node sim/dist/haiku.mjs --hands 100 --players 6 --pop sim/out/pop-H.json
node sim/dist/haiku.mjs --hands 20 --mock                  # dry run, no API calls
```

It prints the helper's result in bb/100 ± standard error and writes every
Haiku decision to a JSONL log. Seeds start at 900,000,000, far from all
training and test seeds.

## After the Haiku table test: two fixes

The first real-world test (sim/out/trials-1114, 1,051 deals against five Haiku
opponents) came out as a tie between following the helper and Haiku playing on
its own. Two things in it needed fixing:

1. **An edge case in the helper:** against players who almost never fold, it
   kept expecting folds. It bluffed into them and priced its bets for folds
   that never came.
2. **The test table itself:** its opponents did not play like real people, so
   its money results could not be carried over to a real table.

### Fix 1: fold tracking (the edge case)

**What was wrong.** On a simulated table built to play like the Haiku table
(population K: loose, calls a lot), the helper expected **43%** folds when it
bet, and got **20%**. It made 1,343 bluffs that worked 22% of the time. Session
tracking recorded hands played, preflop raises, and postflop bets and calls,
but never whether a player folds when bet into.

The first idea, bigger value bets (1.5× pot bets, 2× raises), made things
worse: −13.9 ± 8.2 bb/100 on table K and −3.7 ± 5.4 on table H. With fold
chances that wrong, the bigger sizes got used as bluffs.

**The fix.**

- *Tracking.* Each player now also records how often they faced a bet or raise
  after the flop, and how often they folded to it: `postFaced` and `postFolds`,
  counted by `postflopFacing`. These are new optional `playerStats` fields, and
  the app's session stats fill them in.
- *The adjustment.* Every opponent's fold chances get a log-odds shift. It comes
  from their observed rate, shrunk toward the real rate. Real players fold
  **58%** of the time when bet into after the flop (551,937 such spots in the
  HandHQ hands). The prior is worth **20 faced bets**, which is what the real
  spread between players implies: a standard deviation of about 0.105, with the
  5th–95th percentile at 0.39–0.74. A few hands move the estimate a little; a
  long record moves it a lot.
- *What it changes.* The shift changes **how often** a player folds, not
  **which hands** they continue with. A first version shifted every hand's fold
  chance, so the helper treated anyone who folds less as calling with weak
  hands. Against strong, aggressive players (population P), who fold less
  because they reach the flop with good hands, it value-bet thin hands into
  better ones and lost −8.0 ± 3.2 bb/100. The record alone cannot tell a
  calling station from a strong player, so the continuing range stays as the
  model has it.

Fold tracking on vs. off, on the same deals (bb/100; fresh seeds 27,000,000+
for 50-hand sessions and 29,000,000+ for 200-hand sessions; 12,000 hands each):

| Table | 50-hand sessions | 200-hand sessions |
|---|---|---|
| K (calls a lot, like the AI table) | +6.0 ± 8.3 | **+13.4 ± 6.5** |
| P (strong players) | +1.8 ± 3.3 | −2.7 ± 2.9 |
| H (fitted to real hands) | +2.0 ± 4.1 | |
| B (held out, loose) | −3.8 ± 3.8 | |
| C (held out, tough) | −3.3 ± 3.6 | |

- **Realistic tables:** neutral. H, P, B and C together come to −0.8 ± 1.9.
- **Players who never fold:** it pays once the session is long enough to learn
  them. Over 200-hand sessions on table K, predicted folds moved from 40%
  toward the actual 22% (35%), and bluffs fell from about 1,000 to 701.
- **On the spots in the tests:** against a player who folded 3 of 40 times, a
  missed-draw bluff becomes a check. Top pair still bets for value.

### Fix 2: a test table that plays like real people

**What was wrong.** Measured from the Haiku table's own decision logs:

| | Haiku table | Real players ($0.25/$0.50, 385,068 hands) |
|---|---|---|
| Hands played (VPIP) | 71% | 26% |
| Fold to a small / medium / pot-sized bet | 17 / 23 / 33% | 45 / 63 / 72% |
| "Tight-aggressive" type: hands played | 76% | 18% |

Haiku also misread its own cards about 1 time in 5 (for example, it called
J♣ 7♣ "offsuit").

**Real player types.** `sim/realtypes.ts` sorts the 2,257 real players with
200+ hands into the same eight types, by VPIP and PFR, and measures each type
with the same code (`stats.ts`, which now accepts a seat filter). Even the
loosest real type ("station", 11% of seats) folds to a medium bet 61% of the
time. The results are saved in `sim/real-types.json`, which holds the type mix
and each type's habits.

**The new table** (`sim/realworld.ts`):

- **Real mix and real habits.** Seats are drawn with the real type mix, and
  each opponent is told its type's real numbers.
- **Card facts.** Every prompt spells out the cards (suited / offsuit / pair,
  starting-hand strength) and, after the flop, what the hand is and how many
  hands it beats. These are in `sim/cardfacts.ts`, which the head-to-head
  harness (`sim/haiku.ts`) now uses too.
- **Habit rules.** Told the numbers in words, Haiku still played 67% of hands
  and folded to small and medium bets 14% and 22% of the time; when asked, it
  almost never folds. So the frequencies are kept real by rule:
  - A hand a real player of that type would not play from that seat is folded
    without asking.
  - Facing a bet after the flop, the weakest holdings fold at the real rate for
    that bet size.

  Every other decision is Haiku's: call or raise, sizes, bluffs and checks.
  The rules were tuned on check sessions 0–29.
- **A built-in grade.** `--check` grades the opponents against real players of
  the same types. A table that does not pass is flagged.

**Result** (fresh sessions 100–123, 1,200 deals, each played twice; $1.72):

| | bb/100 before rake | after rake (5%, max 3 bb) |
|---|---|---|
| Following the helper | +32 ± 32 | +14 ± 31 |
| Haiku playing on its own (same card facts) | −259 ± 58 | −296 |
| Difference | **+291 ± 56** | **+311 ± 55** |

The table passed its own grade on those 1,200 deals:

| Statistic | Table | Real (same type mix) |
|---|---|---|
| VPIP | 22% | 26% |
| PFR | 13% | 10% |
| Fold to a flop continuation bet | 55% | 59% |
| Fold to a small / medium / pot-sized bet | 37 / 61 / 61% | 47 / 65 / 75% |
| Reached showdown | 30% | 21% |

The giant-pot pattern from the first test is gone. Big pots (50+ bb) are 5% of
deals instead of 19%, and the helper comes out ahead in them too: +1,874 bb
over 61 big pots, and +1,621 bb over 1,139 normal ones.

**What this does and does not show.**

- Against opponents who play like real people at these stakes, following the
  helper is about break-even after rake (+14 ± 31 bb/100). It is far better
  than Haiku deciding alone.
- Haiku on its own is a weak stand-in for a careful human: it calls far too
  much, and against players who fold their weak hands, calling pays off their
  strong ones. So the +311 gap measures the helper against an over-calling
  player, not against a typical person.
- The rule-based folds are cleaner than real people's. Real players sometimes
  call with weak hands and fold strong ones. That favours a player who respects
  bets, as the helper does.
- This is still a model of a real table, not a real table. The only real-money
  evidence remains the hand-history checks above.

## Facing one raise before the flop

**The complaint.** The helper said fold as soon as someone raised in front,
before any cards were out.

**What the data say.** Folding most hands to a raise is right. On 10,000 real
Pluribus hands, strong players folded 74% of the time when facing exactly one
raise, and the old rule folded 76%. What was mostly wrong was *which* hands
it folded. The old rule ranked hands by raw strength and seat alone. It ignored
the size of the raise and how well a hand plays after the flop.

| Hand, from the big blind vs one raise | Strong players kept it | Old rule |
|---|---|---|
| 6♠5♠ | 30 of 30 | fold |
| 4♠3♠ | 28 of 30 | fold |
| 7♠6♠ | 27 of 27 | fold |
| K4 offsuit (any seat) | 14 of 73 | often call |

**The fix.** `src/lib/poker/defend.ts` is a logistic model of whether a strong
player keeps a hand. It looks at the hand's strength, pairs, suits, connected
ranks, aces and two broadway cards. It also looks at the seat, the price of the
call and the number of players still in. Last, it uses how wide the raiser's
range is: their seat plus their raising record this session. So a player who
keeps raising gets played back more widely, and a single raise from an unknown
player does not. The model was fitted on hands 0–4,999 (12,094 decisions,
`sim/preflopcheck.ts`, `sim/fit_defend.py`). It is used only when stacks are at
least 50 big blinds deep, because the data are 100 big blinds deep. Below that,
the old rule applies.

**Held-out check** (hands 5,000–9,999, 11,990 decisions never used for
fitting). Agreement means the same fold-or-play choice as the real player.

| | Old rule | New rule |
|---|---|---|
| Rule alone | 85.9% | **93.4%** |
| Rule alone, Pluribus only | 87.4% | 94.9% |
| App (with the learned layer) | 86.2% | **90.5%** |
| App, big blind | 76.2% | 80.3% |

A boosted-tree model reached 94.1%, barely above the logistic model's 93.5%,
so the smaller model shipped. The app's overall fold rate barely moves: 70%
before and after, while real players fold 74%. What changes is which hands it
plays. It now keeps suited and connected hands and folds offsuit hands that only
look strong.

**Money** (paired simulation, same deals for both rules, realistic populations
H and P, 12,000 hands each; bb/100 with the new rule minus the old):

| Table | Preflop bluff limit on | Limit off (as shipped) |
|---|---|---|
| H, 50-hand sessions | −8.0 ± 4.2 | +8.9 ± 4.0 |
| P, 50-hand sessions | −7.0 ± 4.5 | +5.0 ± 4.9 |
| H, 200-hand sessions | +2.0 ± 3.8 | +1.2 ± 4.6 |
| P, 200-hand sessions | +1.6 ± 4.5 | −0.9 ± 6.2 |

As shipped, the new rule is ahead at three of the four tables (+3.6 ± 2.5 on
average). Across all eight runs it is about even. It does not make more money
for certain, but it does not lose any, and it picks the hands strong players
pick.

**A preflop bluff limit that did not ship.** As shipped, the learned layer
re-raises 12% of these spots, where real players re-raise 8%. Most of the extra
re-raises are middling hands from the big blind. Strong players rarely
re-raise these hands: of the 572 the layer chose, they re-raised 5 and folded
467. A rule that blocked them brought the app's re-raise rate down to 7.2%. But
it cost money at 6 of 7 simulated tables: −3.6 ± 3.5 to −11.2 ± 3.2 bb/100, and
+0.3 at the seventh. One of those tables (H) folds to a re-raise about as often
as real online players do (39% vs 36%). So the rule is off by default. It is
still there as `setPreflopBluffGuard`, and the simulator can test it as the
`pfguard` mode.

**Limits.**
- The data are six-handed and about 100 big blinds deep.
- The raises seen were 2–3 big blinds. Very large raises are an extrapolation.
- The "raises a lot" widening was learned from differences between seats, then
  applied to session statistics. That is a reasonable step, but it was not
  measured directly.
