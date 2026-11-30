# Riverbank

**Live:** [riverbank-ashen.vercel.app](https://riverbank-ashen.vercel.app/) · Part of [Abhay Kumar's selected work](https://abhay-kumar-2501.github.io/work/).

Riverbank is a Texas Hold'em decision tool for study, practice and home games.
You record the hand as it is played (seats, blinds, each player's move, your
two cards and the shared cards, typed or read from a photo) and it shows your
chance to win with its error margin, what a call is worth on average, what
each opponent's betting suggests about their hand, and a suggested move with
the reason behind it. The engine runs on the server: Monte Carlo or exact
equity, Bayesian range updating, expected-value scoring with fold equity, and
a learned override layer trained on 543,000 simulated decision points and
checked against 10,000 real decisions with every card known.

<p>
  <img src="screenshots/1-home.png" width="200" alt="Home screen: player count, stakes and quick-start tables">
  <img src="screenshots/4-your-turn.png" width="200" alt="Your turn: chance to win, call value and a suggested raise">
  <img src="screenshots/9-learned.png" width="200" alt="Turn decision with reads on two opponents and advice from the learned layer">
  <img src="screenshots/10-learned-why.png" width="200" alt="Why sheet: every number behind the suggestion and the value of each option">
</p>

Home · your turn · a later street with opponent reads · the Why sheet.

## How it decides

Each request to `POST /api/analyze` goes through four steps. The full method,
with formulas and sources, is in [docs/strategy-model.md](docs/strategy-model.md).

1. **Opponent ranges.** Each opponent starts from a preflop range set by
   their action and seat, and every later bet, call or check re-weights their
   possible hands by Bayes' rule. A boosted-tree model of how each kind of
   hand acts, trained on simulated players and corrected against real hand
   histories, supplies the likelihoods. Session statistics (hands played,
   raises, folds to bets) shift each player's read, shrunk toward a typical
   player until there is enough data.
2. **Chance to win.** Monte Carlo against those ranges (up to 40,000 deals
   within a 400 ms budget) with a 95% margin, or an exact count heads-up once
   the turn is out.
3. **Advice.** Before the flop: position-based opening ranges, and a
   logistic model of which hands strong players keep against one raise.
   After the flop: every option (fold, check or call, several bet sizes,
   all-in) is scored by expected value, counting the chance everyone folds.
4. **Learned override.** A decision model trained on counterfactual rollouts
   (every candidate move replayed on the same cards) may replace the advice,
   but only when it predicts at least 2 big blinds more. Three guards block
   plays that only pay against simulated players. When it takes over, the
   app labels the advice "From practice hands".

## Accuracy and limits

All figures are from [docs/training-report.md](docs/training-report.md) and
[docs/strategy-model.md](docs/strategy-model.md). bb/100 is big blinds won per
100 hands; ± is one standard error.

| What | Result |
|---|---|
| Equity margin (Monte Carlo, 30,000 deals, 50% spot) | ±0.6 points at 95%; 0 when counted exactly |
| Advice matches the real player's move, 10,000 held-out Pluribus-vs-pros decisions | 73.2% (engine without the learned layer: 74.1%) |
| Facing one preflop raise, fold-or-play agreement with strong players, 11,990 held-out decisions | 93.4% for the rule (old rule: 85.9%); 90.5% for the full app |
| Predicting real players' next action on two sites never trained on (log loss, lower is better) | 1.052 and 1.007, against 1.080 and 1.027 for a frequency model fitted to real data |
| Learned layer vs engine alone, four simulated populations, fresh seeds | +19.9 ± 4.3 bb/100 on average |
| Whole helper vs a solid regular, same simulated deals | ahead by 33 to 56 bb/100 in every population |
| Tracking opponents over 200-hand sessions (simulated) | +10.5 ± 5.5 bb/100 |
| Table of Claude Haiku players held to real players' frequencies, 1,200 deals | +14 ± 31 bb/100 after rake: about break-even |

Limits:

- Money results come from simulation. The only real-hand evidence is the
  hand-history checks above, and the held-out Pluribus half was also used to
  choose the 2-big-blind override margin, so it is no longer a clean test for
  that layer.
- The real data is six-handed and about 100 big blinds deep; deeper stacks,
  full rings and very large raises are extrapolations.
- Expected value looks one betting round ahead. It does not plan multi-street
  lines or count implied odds.
- It exploits the ranges it estimates rather than playing game-theory-optimal
  poker, and those estimates can be wrong.

## Architecture

```
src/
  app/
    page.tsx              single-page app shell
    api/analyze/          POST: equity, reads, options and advice (no external calls)
    api/recognize/        POST: reads cards from a photo with Claude vision
  components/             UI: Home, TableView, HeroHud, ActionDock, sheets, card picker, camera
  lib/
    poker/                the engine
      game.ts             hand-tracking state machine (pure; runs in the browser)
      analyze.ts          request validation and the four-step pipeline above
      ranges.ts           Bayesian opponent ranges
      model.ts, gbdt.ts   learned opponent-action model and its tree runtime
      equity.ts           Monte Carlo and exact equity
      decide.ts           preflop charts and postflop expected value
      defend.ts           facing-one-raise logistic model
      learned.ts          rollout-trained decision layer
      *.json              shipped models and calibration tables
    vision/               photo upload (browser) and Claude vision call (server)
    copy.ts, money.tsx    UI wording and currency formatting
sim/                      simulator, real-data evaluation and training (Node + Python)
  experiments/            the scripts behind the training report, stage by stage
docs/                     strategy model, training report, brand guide
screenshots/              app screenshots
```

The browser keeps the game state in `localStorage` and sends each decision
point to `/api/analyze`. The engine makes no network calls; only card
scanning uses an external API.

## Run locally

Requires Node.js 20 or later.

```bash
npm install
cp .env.example .env.local   # optional: add ANTHROPIC_API_KEY for card scanning
npm run dev                  # http://localhost:3000
```

Without `ANTHROPIC_API_KEY`, everything works except reading cards from a
photo: the camera reports that scanning is off, and cards can be tapped in.
`CARD_VISION_MODEL` (default `claude-haiku-5-5`) and `CARD_VISION_EFFORT`
(default `low`) tune the vision call. `npm run build` produces a standard
Next.js build; both API routes run on the Node.js runtime.

## Tests

```bash
npm test             # vitest: engine, ranges, game-state fuzzing, simulator, vision input checks
npx tsc --noEmit     # typecheck
npm run lint         # eslint
```

The tests pin behaviour that matters at the table: the learned layer never
folds aces or shoves a weak hand into a re-raise, chips are conserved over
thousands of random hands, and bluffing stops against a player who almost
never folds.

Retraining is documented in [sim/experiments/README.md](sim/experiments/README.md).
It needs the public PHH hand-history dataset and a Python environment with
LightGBM, and is not part of the normal build.

## Fair play

Riverbank is for practice, study and friendly home games. Don't use it where
outside assistance is against the rules, including casinos, card rooms and
online poker sites.
