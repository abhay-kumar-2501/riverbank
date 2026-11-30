# Training run scripts

These are the scripts from the overnight training run written up in
[`docs/training-report.md`](../../docs/training-report.md). They are kept as
the record of exactly what was run, with which seeds and data splits. They are
not a general build step: the app ships the resulting model files
(`src/lib/poker/*.json`) and never runs these.

| Script | Report section | What it does |
|---|---|---|
| `stage1-action-model.sh` | Opponent-action model (stage 1) | Fits population P to the Pluribus training half, collects preflop tables from the 50/30/20 H/A/P mix, generates action data and trains the opponent-action model (`am-v1`). |
| `stage2-bias-and-retune.sh` | Predicting real players' next action; Simulated held-out play; Strategy re-tuning | Fits the real-data bias correction on Absolute 50NL, scores next-action prediction on the held-out Full Tilt 50NL and Absolute 200NL sites, compares table versions on populations B, C and H, and runs the strategy sweep in `tune-variants-round2.json`. |
| `run-stage2-after-stage1.sh` | | Waits for stage 1's log to say it finished, then starts stage 2. |
| `stage3-decision-model.sh` | Learned decisions from counterfactual rollouts (stage 3) | Counterfactual rollouts, trains decision model v1, held-out play on B, C, H and P. |
| `stage4-policy-iteration-round2.sh` | Policy iteration, round 2 (stage 4) | Rollouts under the round-1 policy, trains v2 on rounds 1 + 2, compares v2 with v1. |
| `stage5-confirm-and-install.sh` | Final confirmation on fresh seeds; session tracking; real-hand safety check | Fresh-seed confirmation, session-tracking test, real-hand validation, then copies the chosen models into `src/lib/poker/` and runs tests, typecheck, lint and build. |
| `stage6-bigger-action-model.sh` | A bigger opponent model that did *not* ship (stage 6) | Retrains the action model on twice the data and compares it with v1 on the held-out real sites. |
| `stage7-policy-iteration-round3.sh` | Policy iteration, round 3 (stage 7) | Rollouts under v2, trains v3 on all three rounds, compares v3 with v2. |
| `stage8-board-texture-model.sh` | A decision model that sees board texture (v4, did *not* ship) | Texture-aware rollouts, trains v4, sweeps the override margin on real hands, compares with the shipped model. |
| `tune-variants-round2.json` | Strategy re-tuning | Strategy variants for `sim/tune.mjs` in stage 2. |

## Running them

Each script `cd`s to the repository root and expects:

- Node from a conda env named `poker` and Python with LightGBM from an env
  named `pokerml` (paths are set at the top of each script; edit them for
  another machine).
- The PHH hand histories in `sim/data/phh-dataset` (see the report's "Real
  hand data"; git-ignored).
- A bundled simulator in `sim/dist/` (built inside each script with
  `npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/simN.mjs`,
  except stage 1, which uses one built beforehand).

Outputs go to `sim/out/` (git-ignored). Several stages wait for a marker
before starting (`sim/out/pop-H.json`, `sim/out/strategy-ready`,
`sim/out/models-chosen`, `sim/out/round3-config`, `sim/out/shovecheck.log`,
or the previous stage's log in `sim/out/pipelineN.log`, the name the logs had
when the run was made). Those markers were written by hand after reviewing
the previous results, which is where the model choices in the report were
made. To rerun a stage on its own, create its marker first.

Seeds are fixed in every command, so a rerun on the same data reproduces the
same hands. Training, tuning, rollout and test seeds never overlap (see
"Leakage controls" in the report).
