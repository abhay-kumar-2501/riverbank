#!/bin/zsh
# Overnight stage 1: calibrated populations → tables → action data → action model.
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
S=sim/dist/sim4.mjs
while [ ! -f sim/out/pop-H.json ]; do sleep 15; done
echo "== $(date +%H:%M) fit pros population P (Pluribus training half only)"
node $S fitpop --real sim/out/stats-pluribus-train.json --from C --sessions 60 --gens 30 --out sim/out/pop-P.json | tail -2
MIX="mix:sim/out/pop-H.json=0.5,A=0.3,sim/out/pop-P.json=0.2"
echo "== $(date +%H:%M) preflop tables from the mix"
node $S collect --pop "$MIX" --hands 4000000 --chunk 50000 --seed 1 --out sim/out/counts-M.json | tail -1
node $S fit --in sim/out/counts-M.json --out sim/out/cal-v3.json | tail -1
echo "== $(date +%H:%M) action data"
node $S actions --pop "$MIX" --sessions 22000 --chunk 200 --seed 100000000 --out sim/out/act-M | tail -1
node $S actions --pop B --sessions 4000 --chunk 200 --seed 200000000 --out sim/out/act-B | tail -1
node $S actions --pop C --sessions 4000 --chunk 200 --seed 300000000 --out sim/out/act-C | tail -1
node $S actions --pop sim/out/pop-H.json --sessions 4000 --chunk 200 --seed 400000000 --out sim/out/act-H | tail -1
echo "== $(date +%H:%M) train action model"
~/miniconda3/envs/pokerml/bin/python sim/train_actions.py sim/out/act-M sim/out/act-B sim/out/am-v1.json 6000000 2>&1 | grep -v Warning
echo "== $(date +%H:%M) stage 1 done"
