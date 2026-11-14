// Summarise an eval JSON: node sim/report.mjs file [file...]
import { readFileSync } from "node:fs";
for (const f of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(f, "utf8")); const a = r.accuracy; const n = r.hands;
  const se = (sum, sq) => Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2) / n) * 100;
  console.log(`\n== ${f} (${n} hands, ${a.decisions} app decisions, ${(a.ms / a.decisions).toFixed(1)} ms each)`);
  for (const m of r.modes) console.log(`  ${m.padEnd(7)} ${(r.net[m] / n * 100).toFixed(1).padStart(7)} ± ${se(r.net[m], r.netSq[m]).toFixed(1)} bb/100` + (m !== r.modes[0] ? `   ${r.modes[0]} − ${m}: ${(r.diff[m] / n * 100).toFixed(1)} ± ${se(r.diff[m], r.diffSq[m]).toFixed(1)}` : ""));
  console.log(`  equity error: read ${(a.absErr / a.decisions * 100).toFixed(2)} pts, random-hands ${(a.absErrRandom / a.decisions * 100).toFixed(2)} pts, bias ${(a.bias / a.decisions * 100).toFixed(2)} pts, RMSE ${(Math.sqrt(a.sqErr / a.decisions) * 100).toFixed(2)} vs ${(Math.sqrt(a.sqErrRandom / a.decisions) * 100).toFixed(2)}`);
  console.log(`  read information: ${(a.bits / a.bitsCount).toFixed(3)} bits/opponent, real hand ruled out ${(a.misses / a.bitsCount * 100).toFixed(1)}%`);
  console.log(`  folds when betting: predicted ${(a.foldPred / a.folds * 100).toFixed(1)}%, actual ${(a.foldActual / a.folds * 100).toFixed(1)}% (n=${a.folds}), Brier ${(a.foldBrier / a.folds).toFixed(3)}; bluffs ${a.bluffs}, worked ${(a.bluffFolds / Math.max(1, a.bluffs) * 100).toFixed(1)}%`);
  console.log(`  equity calibration (pred→true): ` + a.calib.filter((b) => b[2] > 30).map((b) => `${(b[0] / b[2] * 100).toFixed(0)}→${(b[1] / b[2] * 100).toFixed(0)}`).join(" "));
  console.log(`  fold calibration (pred→actual): ` + a.foldCalib.filter((b) => b[2] > 20).map((b) => `${(b[0] / b[2] * 100).toFixed(0)}→${(b[1] / b[2] * 100).toFixed(0)}`).join(" "));
}
