# Training report: simulated players

_Results are filled in at the end of the run (see "Results")._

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

_Filled in as the overnight stages finish._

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

### First check on real hands (Pluribus vs. pros, every card known)

6,000 sampled decisions, tables v2 (trained on the first bots only):

| | Hand-written ranges | Trained v2 | Original logic (v1) |
|---|---|---|---|
| Information about opponents' real cards | −0.61 bits | **+0.27 bits** | — |
| Real hand wrongly ruled out | 6.3% | **0.17%** | — |
| Win-chance error (vs. 11.9 pts for random hands) | 10.4 pts | 10.4 pts | 11.9 pts |
| Advice matches Pluribus's move (fold / check-call / bet-raise) | 76.4% | **81.7%** | 66.3% |
