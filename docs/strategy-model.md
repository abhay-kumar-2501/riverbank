# How the poker helper decides

This explains the methods behind `/api/analyze`, where they come from
(statistics, game theory, finance), and how accurate each part is.

## 1. Chance of winning: Monte Carlo and exact counting

**Method.** Deal out the unknown cards (the rest of the board, opponents'
hands) at random thousands of times, and count how often you win (ties
count as a share).

**Accuracy (statistics).** Each deal is a random draw, so the estimate
has a standard error of `sqrt(p(1-p)/n)`. With `n = 30,000` deals and
`p = 0.5`, that's 0.29 percentage points, so a 95% margin of about
±0.6 points. The API returns that margin (`equityMargin`).

**Exact counting.** Heads-up on the turn or river there are few enough
possibilities (at most 46 river cards × about 1,000 opponent hands) to
check every one. That gives zero sampling error, and the API marks it
`exact: true`.

## 2. What opponents hold: Bayesian updating

**Method (Bayes' rule).** Start with a *prior*, the hands a player could
hold, and multiply each hand by the *likelihood* that a player holding it
would have acted the way this player did:

```
P(hand | actions) ∝ P(hand) × P(actions | hand)
```

- **Before the flop**, the prior is a "top X% of hands" range that depends
  on the action and the seat. Raising first from early position means
  about the top 12%; from the button, about the top 45%. A re-raise means
  roughly the top 30% of the raiser's range. Callers don't keep their very
  best hands at full weight, because those usually re-raise (a "capped"
  range).
- **After the flop**, each bet, call, check or raise multiplies every
  possible hand by a likelihood that depends on how well the hand connects
  with the board (strong, good pair, weak pair, draw, nothing) **and on
  the bet size**. Small bets come from a wide, "merged" range. Big bets
  are "polarized": very strong hands or bluffs, rarely medium hands.

**Player tendencies (Beta-Binomial shrinkage).** If the app knows how
often a player voluntarily plays a hand (VPIP) and raises (PFR) over many
hands, it blends those counts with a typical player (25% / 17%) using a
Beta prior worth 15 hands. Early in a session the typical player
dominates; after 100+ hands, the observed player does. This is the same
"credibility weighting" insurers use for small samples.

## 3. What to do: expected value (EV)

Each option is scored by the chips it wins **on average**, looking one
betting round ahead:

```
EV(fold)  = 0
EV(check) = R × equity × pot
EV(call)  = R × equity × (pot + call) − call
EV(bet B) = F × pot + (1 − F) × (R × equityWhenCalled × (pot + 2B) − B)
```

- `F` is the chance that every opponent folds. It's estimated from their
  range: hands with nothing fold to a bet most of the time, strong hands
  never fold, and more fold to bigger bets.
- `equityWhenCalled` is your chance of winning against only the hands that
  would call. That's lower than your overall chance, because worse hands
  fold.
- `R` is **equity realization** (from solver research). Acting last lets
  you use your hand's full value (about 1.05); acting first wastes some of
  it (about 0.9). On the river, or when all-in, `R = 1`.

The app picks the option with the highest EV. A tiny edge for betting
still goes to checking or calling, since they risk less.

## 4. Bluffing: fold equity and game theory

A bet can win two ways: the opponent folds now (**fold equity**), or you
have the best hand at the end. The EV formula above covers both, so the
app suggests:

- a **value bet** when you're likely ahead and worse hands will call,
- a **semi-bluff** with a draw: some folds now, plus outs if called,
- a **bluff** with a weak hand when folds alone make money.

**Break-even fold rate ("alpha").** A bluff of `B` into a pot `P` pays off
if the opponent folds more than `B / (P + B)` of the time. A half-pot bluff
needs 33% folds; a pot-size bluff needs 50%. The advice text shows both
numbers.

**Minimum defense frequency (MDF).** To stop you from profiting with any
two cards, the opponent must keep going with `P / (P + B)` of their hands.
Most real players fold more than that against big bets, which is why
bluffing works in practice.

**Game-theory optimal (GTO) balance.** A balanced river betting range has
`B / (P + 2B)` bluffs (25% for a pot-size bet). The app doesn't try to be
unexploitable; it maximizes EV against the ranges it has estimated, an
"exploitative" strategy. The difference is explained in section 6.

## 5. Before the flop: position charts

Equity against random hands misleads before the flop, because most
players at the table will fold. So when the app knows the seats, it uses
standard opening ranges that depend on how many players are still to act
after you. Facing a raise, it re-raises with about the top 30% of the
raiser's range and calls with a wider band; the band is wider in position
and in the big blind, which already has chips in. Big all-in decisions
fall back to equity versus the estimated range against the pot odds.

## 6. What's not used, and why

- **Counterfactual regret minimization (CFR)** is what poker "solvers" use
  to compute game-theory-optimal play. It needs minutes to hours of
  computation per spot, far too slow for a live helper on a phone or a
  serverless function. A precomputed, simplified river solver is a
  possible future step.
- **The Kelly criterion** (finance) sizes bets to grow a bankroll fastest.
  It's about how much of your bankroll to bring to a game, not about
  single-hand decisions, so it doesn't apply here.

## 7. Known limits

- The range percentages and likelihood tables are reasonable defaults,
  not fitted to real hand histories. Player stats (section 2) correct them
  over time.
- The EV model looks one betting round ahead. It doesn't plan multi-street
  lines (bet the flop, check the turn, and so on), or account for how much
  more you could win later when you hit (implied odds).
- Postflop hand strength uses five coarse groups.
