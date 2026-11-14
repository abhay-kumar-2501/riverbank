import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readHands, type RealHand } from "./phh";
import { computeStats } from "./stats";

/** Walk a folder of .phh/.phhs files and return all parsed hands. */
export function loadFolder(dir: string, limit = Infinity): RealHand[] {
  const out: RealHand[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      if (out.length >= limit) return;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".phh") || p.endsWith(".phhs")) out.push(...readHands(p));
    }
  };
  walk(dir);
  return out.slice(0, limit);
}

/** Statistics of hands [skip, skip + limit) of a folder (sorted file order). */
export function realStats(dir: string, limit?: number, skip = 0) {
  const all = loadFolder(dir, limit !== undefined ? skip + limit : undefined);
  const hands = all.slice(skip);
  return { hands, stats: computeStats(hands) };
}
