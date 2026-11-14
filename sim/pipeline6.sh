#!/bin/zsh
# Improvement cycle after stage 4: bigger action model on double the data, refit bias, compare on real held-out sites.
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
while ! grep -q "stage 4 done" sim/out/pipeline4.log 2>/dev/null; do sleep 30; done
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim9.mjs --log-level=warning
S=sim/dist/sim9.mjs
MIX="mix:sim/out/pop-H.json=0.5,A=0.3,sim/out/pop-P.json=0.2"
HQ=sim/data/phh-dataset/data/handhq
echo "== $(date +%H:%M) more action data (fresh seeds)"
node $S actions --pop "$MIX" --sessions 22000 --chunk 200 --seed 700000000 --out sim/out/act-M2 | tail -1
echo "== $(date +%H:%M) train bigger action model"
NUM_LEAVES=63 ~/miniconda3/envs/pokerml/bin/python sim/train_actions.py sim/out/act-M,sim/out/act-M2 sim/out/act-B sim/out/am-v2.json 12000000 450 2>&1 | grep -v Warning
echo "== $(date +%H:%M) refit bias for the bigger model"
node $S fitbias --dir "$HQ/ABS-2009-07-01_2009-07-23_50NLH_OBFU" --hands 80000 --chunk 4000 --cal sim/out/cal-v3.json --am sim/out/am-v2.json --out sim/out/bias-v2.json | tail -1
echo "== $(date +%H:%M) real next-action test: v2 vs v1"
for D in FTP-2009-07-01_2009-07-23_50NLH_OBFU ABS-2009-07-01_2009-07-23_200NLH_OBFU; do
  echo "-- $D am-v2"
  node $S realactions --dir "$HQ/$D" --hands 30000 --chunk 3000 --freq sim/out/freq-abs50.json --cal sim/out/cal-v3.json --am sim/out/am-v2.json --bias sim/out/bias-v2.json --out "sim/out/ra2-$D.json" | tail -1
done
echo "== $(date +%H:%M) improvement cycle done"
