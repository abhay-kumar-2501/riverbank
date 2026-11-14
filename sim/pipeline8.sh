#!/bin/zsh
# Board-texture decision model (the permanent fix for the wet-board guard).
#  1. Rollouts under the shipped policy (decision model v3, 2 bb margin, guard on), recording the
#     30 decision inputs (board texture included) and the base engine's own move. Fresh seeds 2,000,000,000+.
#  2. Train v4; margins are scored against the base engine's move, the way the app applies them.
#  3. Real held-out Pluribus half: advice-match rate for v4 (guard off) at several margins, and for
#     the shipped v3 + guard. Pick the smallest margin that matches real players at least as well
#     as the shipped advice, less 1 point.
#  4. Same simulated deals (fresh seeds 19,000,000+): v4 with no guard vs shipped v3 + guard vs no learned layer.
set -e
export PATH=~/miniconda3/envs/poker/bin:$PATH
cd ~/Developer/poker-helper
while ! grep -q "shove check done" sim/out/shovecheck.log 2>/dev/null; do sleep 30; done
npx esbuild sim/main.ts --bundle --platform=node --format=esm --outfile=sim/dist/sim13.mjs --log-level=warning
S=sim/dist/sim13.mjs
MIX="mix:sim/out/pop-H.json=0.5,A=0.3,sim/out/pop-P.json=0.2"
CAL=sim/out/cal-v3.json
AM=sim/out/am-v1.json
BIAS=sim/out/bias-v1.json
CUR=sim/out/dm-v3m2.json
P=sim/data/phh-dataset/data/pluribus
PY=~/miniconda3/envs/pokerml/bin/python

echo "== $(date +%H:%M) texture rollouts (${ROLLOUT4_HANDS:-500000} hands)"
node $S rollouts --pop "$MIX" --hands ${ROLLOUT4_HANDS:-500000} --chunk 400 --seed 2000000000 --cal $CAL --am $AM --bias $BIAS --dm $CUR --out sim/out/ro-4 | tail -1

echo "== $(date +%H:%M) train texture model v4"
$PY sim/train_decisions.py sim/out/ro-4 sim/out/dm-v4.json 2>&1 | grep -v Warning

echo "== $(date +%H:%M) real-hand margin sweep"
for M in 0.5 1 1.5 2 3; do
  python3 -c "import json,sys;d=json.load(open('sim/out/dm-v4.json'));d['meta']['margin']=float(sys.argv[1]);json.dump(d,open('sim/out/dm-v4m'+sys.argv[1]+'.json','w'),separators=(',',':'))" $M
done
( node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal $CAL --am $AM --bias $BIAS --dm $CUR --guard on --out sim/out/real-v3g.json | tail -1 > sim/out/real-v3g.line ) &
for M in 0.5 1 1.5 2 3; do
  ( node $S realeval --dir $P --skip 5000 --hands 5000 --chunk 250 --perhand 2 --cal $CAL --am $AM --bias $BIAS --dm sim/out/dm-v4m$M.json --guard off --out sim/out/real-v4m$M.json | tail -1 > sim/out/real-v4m$M.line ) &
done
wait
CHOSEN=$(python3 - <<'EOF'
import json
cur = json.loads(open("sim/out/real-v3g.line").read())["agreeAppPct"]
print(f"shipped v3 + guard: {cur:.1f}% match", file=open("/dev/stderr", "w"))
pick = None
for m in ("0.5", "1", "1.5", "2", "3"):
    a = json.loads(open(f"sim/out/real-v4m{m}.line").read())["agreeAppPct"]
    print(f"v4 margin {m}: {a:.1f}% match", file=open("/dev/stderr", "w"))
    if pick is None and a >= cur - 1.0:
        pick = m
print(pick or "3")
EOF
)
cp sim/out/dm-v4m$CHOSEN.json sim/out/dm-v4-chosen.json
echo "chosen margin for v4: $CHOSEN"

for POPN in B C sim/out/pop-H.json sim/out/pop-P.json; do
  T=$(basename $POPN .json)
  echo "== $(date +%H:%M) texture model vs shipped+guard: $T"
  node $S eval --pop $POPN --hands 12000 --chunk 400 --seed 19000000 --cal $CAL --am $AM --bias $BIAS --dm sim/out/dm-v4-chosen.json --dm2 $CUR --modes noguard,app2,nolearn --out sim/out/e8-$T.json | tail -1
done
node sim/report.mjs sim/out/e8-*.json
echo "== $(date +%H:%M) permanent fix done"
