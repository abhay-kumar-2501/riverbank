#!/bin/zsh
# Wait for stage 1, then run stage 2.
cd "$(dirname "$0")/../.."
while ! grep -q "stage 1 done" sim/out/pipeline1.log 2>/dev/null; do
  if grep -q "rror" sim/out/pipeline1.log 2>/dev/null; then echo "stage 1 failed"; exit 1; fi
  sleep 20
done
./sim/experiments/stage2-bias-and-retune.sh > sim/out/pipeline2.log 2>&1
