#!/bin/zsh
# Overnight stage 4: policy iteration — rollouts under the round-1 learned policy, retrain, compare.
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
while ! grep -q "stage 3 done" sim/out/pipeline3.log 2>/dev/null; do sleep 30; done
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim7.mjs --log-level=warning
S=sim/dist/sim7.mjs
MIX="mix:sim/out/pop-H.json=0.5,A=0.3,sim/out/pop-P.json=0.2"
CAL=sim/out/cal-v3.json
AM=sim/out/am-v1.json
BIAS=sim/out/bias-v1.json
echo "== $(date +%H:%M) rollouts round 2 (default policy = round-1 learned)"
node $S rollouts --pop "$MIX" --hands ${ROLLOUT2_HANDS:-400000} --chunk 400 --seed 60000000 --cal $CAL --am $AM --bias $BIAS --dm sim/out/dm-v1.json --out sim/out/ro-2 | tail -1
echo "== $(date +%H:%M) train decision model round 2"
~/miniconda3/envs/pokerml/bin/python sim/train_decisions.py sim/out/ro-1,sim/out/ro-2 sim/out/dm-v2.json 2>&1 | grep -v Warning
for POPN in B C sim/out/pop-H.json sim/out/pop-P.json; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) held-out round 2: $T"
  node $S eval --pop $POPN --hands 12000 --chunk 400 --seed 7000000 --cal $CAL --am $AM --bias $BIAS --dm sim/out/dm-v2.json --dm2 sim/out/dm-v1.json --modes app,app2,nolearn,tag --out sim/out/e4-$T.json | tail -1
done
node sim/report.mjs sim/out/e4-*.json
echo "== $(date +%H:%M) stage 4 done"
