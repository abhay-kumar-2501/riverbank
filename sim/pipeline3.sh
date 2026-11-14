#!/bin/zsh
# Overnight stage 3: counterfactual rollouts → decision model → held-out tests.
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
while [ ! -f sim/out/strategy-ready ]; do sleep 20; done
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim6.mjs --log-level=warning
S=sim/dist/sim6.mjs
MIX="mix:sim/out/pop-H.json=0.5,A=0.3,sim/out/pop-P.json=0.2"
CAL=sim/out/cal-v3.json
AM=sim/out/am-v1.json
BIAS=sim/out/bias-v1.json
HANDS=${ROLLOUT_HANDS:-500000}
echo "== $(date +%H:%M) rollouts ($HANDS hands)"
node $S rollouts --pop "$MIX" --hands $HANDS --chunk 400 --seed 50000000 --cal $CAL --am $AM --bias $BIAS --out sim/out/ro-1 | tail -1
echo "== $(date +%H:%M) train decision model"
~/miniconda3/envs/pokerml/bin/python sim/train_decisions.py sim/out/ro-1 sim/out/dm-v1.json 2>&1 | grep -v Warning
for POPN in B C sim/out/pop-H.json sim/out/pop-P.json; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) held-out $T"
  node $S eval --pop $POPN --hands 12000 --chunk 400 --seed 6000000 --cal $CAL --am $AM --bias $BIAS --dm sim/out/dm-v1.json --modes app,nolearn,simple,tag --out sim/out/e3-$T.json | tail -1
done
node sim/report.mjs sim/out/e3-*.json
echo "== $(date +%H:%M) stage 3 done"
