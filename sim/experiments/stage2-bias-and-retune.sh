#!/bin/zsh
# Overnight stage 2: measure the new models; re-tune strategy on the real-data-fitted players.
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd "$(dirname "$0")/../.."
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim5.mjs --log-level=warning
S=sim/dist/sim5.mjs
P=sim/data/phh-dataset/data/pluribus
HQ=sim/data/phh-dataset/data/handhq
BIAS=sim/out/bias-v1.json
echo "== $(date +%H:%M) real-data bias correction (fit on Absolute 50NL only)"
node $S fitbias --dir "$HQ/ABS-2009-07-01_2009-07-23_50NLH_OBFU" --hands 80000 --chunk 4000 --cal sim/out/cal-v3.json --am sim/out/am-v1.json --out $BIAS | tail -1
echo "== $(date +%H:%M) real next-action test on held-out sites"
for D in FTP-2009-07-01_2009-07-23_50NLH_OBFU ABS-2009-07-01_2009-07-23_200NLH_OBFU; do
  for B in none $BIAS; do
    echo "-- $D bias=$B"
    node $S realactions --dir "$HQ/$D" --hands 30000 --chunk 3000 --freq sim/out/freq-abs50.json --cal sim/out/cal-v3.json --am sim/out/am-v1.json --bias $B --out "sim/out/ra-$D-$(basename $B .json).json" | tail -1
  done
done
echo "== $(date +%H:%M) real hands: v3 tables + action model"
node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal sim/out/cal-v3.json --am sim/out/am-v1.json --bias $BIAS --out sim/out/real-v3am.json | tail -1
echo "== $(date +%H:%M) real hands: v3 tables only"
node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal sim/out/cal-v3.json --out sim/out/real-v3.json | tail -1
echo "== $(date +%H:%M) real hands: v2 tables (baseline, test half)"
node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal sim/out/cal-v2.json --out sim/out/real-v2-test.json | tail -1
for POPN in B C sim/out/pop-H.json; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) held-out $T: v2 tables / v3 tables / v3 + action model"
  node $S eval --pop $POPN --hands 9000 --chunk 500 --seed 5000000 --cal sim/out/cal-v2.json --modes app,simple,tag --out sim/out/e2-$T-v2.json | tail -1
  node $S eval --pop $POPN --hands 9000 --chunk 500 --seed 5000000 --cal sim/out/cal-v3.json --modes app,simple,tag --out sim/out/e2-$T-v3.json | tail -1
  node $S eval --pop $POPN --hands 9000 --chunk 500 --seed 5000000 --cal sim/out/cal-v3.json --am sim/out/am-v1.json --bias $BIAS --modes app,simple,tag --out sim/out/e2-$T-v3am.json | tail -1
done
node sim/report.mjs sim/out/e2-*.json
echo "== $(date +%H:%M) strategy sweep on real-data-fitted players"
SIM=$S POP=sim/out/pop-H.json AM=sim/out/am-v1.json BIAS=$BIAS TAG=H- node sim/tune.mjs sim/out/cal-v3.json 25000 30000000 '{}' sim/out/tune-round2.json sim/experiments/tune-variants-round2.json
echo "== $(date +%H:%M) stage 2 done"
