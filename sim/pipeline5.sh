#!/bin/zsh
# Final stage: confirmation tests on fresh seeds, real-data validation, install the chosen models, test and build.
# Waits for sim/out/models-chosen: "<dm.json> <am.json> <bias.json>".
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
while [ ! -f sim/out/models-chosen ]; do sleep 30; done
read DM AM BIAS < sim/out/models-chosen
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim8.mjs --log-level=warning
S=sim/dist/sim8.mjs
P=sim/data/phh-dataset/data/pluribus
CAL=sim/out/cal-v3.json
# Seeds 11,000,000+ were never used for training, tuning or model selection.
for POPN in B C sim/out/pop-H.json sim/out/pop-P.json; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) final confirmation: $T"
  node $S eval --pop $POPN --hands 24000 --chunk 400 --seed 11000000 --cal $CAL --am $AM --bias $BIAS --dm $DM --modes app,nolearn,tag --out sim/out/final-$T.json | tail -1
done
node sim/report.mjs sim/out/final-*.json
# Sessions: the same opponents for 200 hands; does the helper's opponent tracking pay? (seeds 13,000,000+, fresh)
for POPN in sim/out/pop-H.json C; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) session test (opponent tracking): $T"
  node $S eval --pop $POPN --hands 24000 --chunk 400 --session 200 --seed 13000000 --cal $CAL --am $AM --bias $BIAS --dm $DM --modes app,blind,tag --out sim/out/session-$T.json | tail -1
done
node sim/report.mjs sim/out/session-*.json
echo "== $(date +%H:%M) real-data validation (held-out Pluribus half)"
echo "-- final models with learned decisions ($DM)"
node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal $CAL --am $AM --bias $BIAS --dm $DM --out sim/out/real-final.json | tail -1
echo "-- same without learned decisions"
node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal $CAL --am $AM --bias $BIAS --out sim/out/real-final-nolearn.json | tail -1
echo "== $(date +%H:%M) install models"
cp $CAL src/lib/poker/calibration.json
cp $AM src/lib/poker/actionModel.json
cp $BIAS src/lib/poker/outcomeBias.json
cp $DM src/lib/poker/decisionModel.json
ls -la src/lib/poker/*.json
npx vitest run 2>&1 | grep -E "Tests|×|FAIL" | head -10
npx tsc --noEmit && echo "tsc ok"
npx eslint src/lib/poker sim && echo "eslint ok"
npm run build 2>&1 | tail -15
echo "== $(date +%H:%M) models installed; report next"
