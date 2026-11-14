// Paired A/B sweep of strategy settings on the training population.
// usage: node sim/tune.mjs <cal.json> <hands> <seed> <base-json> <outfile> [variants-json-file]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const [cal, hands, seed, base, out, variantsFile] = process.argv.slice(2);
const variants = variantsFile ? JSON.parse(readFileSync(variantsFile, "utf8")) : {
  "evMargin 0": { evMargin: 0 },
  "evMargin 0.05": { evMargin: 0.05 },
  "realize 1/1": { realizeIP: 1, realizeOOP: 1 },
  "realize 1.1/0.8": { realizeIP: 1.1, realizeOOP: 0.8 },
  "bets .5/.75/1.25": { betSizes: [0.5, 0.75, 1.25] },
  "bets .25-1.5": { betSizes: [0.25, 0.5, 0.75, 1, 1.5] },
  "raises .6/1/1.5": { raiseSizes: [0.6, 1, 1.5] },
  "open x0.8": { openScale: 0.8 },
  "open x1.25": { openScale: 1.25 },
  "defend x0.7": { defendScale: 0.7 },
  "defend x1.3": { defendScale: 1.3 },
  "3bet x0.7": { threeBetScale: 0.7 },
  "3bet x1.4": { threeBetScale: 1.4 },
};
const results = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : {};
for (const [name, alt] of Object.entries(variants)) {
  if (results[name]) continue;
  const file = `sim/out/tune-${process.env.TAG ?? ""}${name.replace(/[^a-z0-9]+/gi, "_")}.json`;
  execFileSync("node", [process.env.SIM ?? "sim/dist/sim.mjs", "eval", "--pop", process.env.POP ?? "A", "--hands", hands, "--chunk", "1000", "--seed", seed,
    "--cal", cal, "--am", process.env.AM ?? "none", "--bias", process.env.BIAS ?? "none", "--modes", "app,alt", "--base", base, "--alt", JSON.stringify(alt), "--out", file], { stdio: "ignore" });
  const r = JSON.parse(readFileSync(file, "utf8"));
  const n = r.hands;
  const mean = (r.diff.alt / n) * 100;
  const se = Math.sqrt(Math.max(0, r.diffSq.alt / n - (r.diff.alt / n) ** 2) / n) * 100;
  // diff = app − alt, so the variant's gain is −diff.
  results[name] = { gain: -mean, se, app: (r.net.app / n) * 100, alt: (r.net.alt / n) * 100 };
  writeFileSync(out, JSON.stringify(results, null, 1));
  console.log(`${name.padEnd(18)} gain ${(-mean).toFixed(1).padStart(6)} ± ${se.toFixed(1)} bb/100`);
}
