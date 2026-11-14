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

### First check on real hands (Pluribus vs. pros, every card known)

6,000 sampled decisions, tables v2 (trained on the first bots only):

| | Hand-written ranges | Trained v2 | Original logic (v1) |
|---|---|---|---|
| Information about opponents' real cards | −0.61 bits | **+0.27 bits** | — |
| Real hand wrongly ruled out | 6.3% | **0.17%** | — |
| Win-chance error (vs. 11.9 pts for random hands) | 10.4 pts | 10.4 pts | 11.9 pts |
| Advice matches Pluribus's move (fold / check-call / bet-raise) | 76.4% | **81.7%** | 66.3% |
