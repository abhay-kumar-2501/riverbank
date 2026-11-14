#!/bin/zsh
# Stage 7: policy iteration round 3 — rollouts under the best learned policy so far, retrain on all rounds, compare.
# Waits for sim/out/round3-config: "<am.json> <bias.json> <default-dm.json>" (written after stages 4 and 6 are reviewed).
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
while [ ! -f sim/out/round3-config ]; do sleep 30; done
read AM BIAS DMDEF < sim/out/round3-config
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim10.mjs --log-level=warning
S=sim/dist/sim10.mjs
MIX="mix:sim/out/pop-H.json=0.5,A=0.3,sim/out/pop-P.json=0.2"
CAL=sim/out/cal-v3.json
echo "== $(date +%H:%M) rollouts round 3 (default policy = $DMDEF, am $AM)"
node $S rollouts --pop "$MIX" --hands ${ROLLOUT3_HANDS:-300000} --chunk 400 --seed 80000000 --cal $CAL --am $AM --bias $BIAS --dm $DMDEF --out sim/out/ro-3 | tail -1
echo "== $(date +%H:%M) train decision model round 3"
~/miniconda3/envs/pokerml/bin/python sim/train_decisions.py sim/out/ro-1,sim/out/ro-2,sim/out/ro-3 sim/out/dm-v3.json 2>&1 | grep -v Warning
for POPN in B C sim/out/pop-H.json sim/out/pop-P.json; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) held-out round 3: $T"
  node $S eval --pop $POPN --hands 12000 --chunk 400 --seed 9000000 --cal $CAL --am $AM --bias $BIAS --dm sim/out/dm-v3.json --dm2 $DMDEF --modes app,app2,nolearn,tag --out sim/out/e7-$T.json | tail -1
done
node sim/report.mjs sim/out/e7-*.json
echo "== $(date +%H:%M) stage 7 done"
