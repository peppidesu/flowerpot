// Light-weight test script (no framework). Run from frontend/:
//   npx tsx src/plants/plants.test.tsx
// Asserts: determinism, no NaN/undefined in markup, bounds sanity, growth staging, archetype
// coverage, and that every genome index changes the markup for every kind + archetype.

import { renderToStaticMarkup } from "react-dom/server";
import { PlantArt, plantBounds } from "./PlantArt";
import { ARCHETYPES, archetypeOf, decode } from "./genome";
import { Rng } from "./rng";
import { stageTransform } from "./growth";
import type { Kind } from "../protocol";

const KINDS: Kind[] = ["flower", "weed", "seed"];
let failures = 0;
let checks = 0;
function ok(cond: boolean, msg: string) {
  checks++;
  if (!cond) {
    failures++;
    console.error("FAIL:", msg);
  }
}

const rnd = (seed: number, n = 16) => {
  const r = new Rng(seed);
  return Array.from({ length: n }, () => Math.round((0.05 + 0.9 * r.next()) * 10000) / 10000);
};
const render = (kind: Kind, genome: number[], extra: { size?: number; growth?: number; seed?: string } = {}) =>
  renderToStaticMarkup(<PlantArt kind={kind} genome={genome} {...extra} />);

// 1. determinism + sanity ------------------------------------------------------------------------
for (const kind of KINDS) {
  for (let i = 0; i < 60; i++) {
    const g = rnd(i * 31 + 7);
    const a = render(kind, g, { seed: "abc" });
    const b = render(kind, g, { seed: "abc" });
    ok(a === b, `${kind}#${i} deterministic`);
    ok(!/NaN|Infinity|undefined/.test(a), `${kind}#${i} has no NaN/Infinity/undefined`);
    const c = render(kind, g, { seed: "other" });
    ok(a !== c, `${kind}#${i} seed changes wobble`);
    const { width, height } = plantBounds(kind, g);
    ok(Number.isFinite(width) && Number.isFinite(height) && width > 20 && height > 60, `${kind}#${i} bounds finite/positive (${width}x${height})`);
    ok(width / height > 0.15 && width / height < 3.2, `${kind}#${i} aspect sane (${(width / height).toFixed(2)})`);
    ok(height < 520 && width < 520, `${kind}#${i} bounds not absurd (${width}x${height})`);
    const vb = /viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(a)!;
    ok(Math.abs(Number(vb[3]) - width) < 0.11 && Math.abs(Number(vb[4]) - height) < 0.11, `${kind}#${i} viewBox matches plantBounds`);
    ok(Math.abs(Number(vb[1]) + width / 2) < 0.11, `${kind}#${i} viewBox centred on base x=0`);
  }
}

// 2. degenerate genomes never blow up ----------------------------------------------------------------
const odd: number[][] = [
  Array(16).fill(0),
  Array(16).fill(1),
  Array(16).fill(0.5),
  [],
  [0.3],
  Array(16).fill(NaN),
  Array(20).fill(2),
  Array(16).fill(-1),
];
for (const kind of KINDS)
  for (const [i, g] of odd.entries()) {
    const m = render(kind, g);
    ok(!/NaN|Infinity|undefined/.test(m), `${kind} odd genome #${i} renders cleanly`);
  }

// 3. growth staging ---------------------------------------------------------------------------------
for (const kind of KINDS) {
  const g = rnd(99);
  const full = render(kind, g);
  const half = render(kind, g, { growth: 0.3 });
  const zero = render(kind, g, { growth: 0 });
  ok(full !== half && half !== zero, `${kind} growth changes markup`);
  ok(/visibility="hidden"/.test(zero) && /visibility="visible"/.test(full), `${kind} growth 0 hidden`);
  const stages = full.match(/data-stage="[a-z]+"/g) ?? [];
  ok(stages.length >= 3, `${kind} has staged groups (${stages.length})`);
  ok(!/scale\(/.test(full.replace(/scale\(1 1\)/g, "").replace(/scale\(1\)/g, "")), `${kind} growth=1 -> all stage scales are exactly 1`);
}
ok(stageTransform("bloom", 0.5, 10, -50, 0.55, 0.45).includes("scale(0.0001)"), "bloom hidden before 0.55");
{
  const peak = Math.max(...Array.from({ length: 101 }, (_, i) => Number(/scale\(([\d.]+)\)/.exec(stageTransform("bloom", 0.55 + (0.45 * i) / 100, 0, 0, 0.55, 0.45))![1])));
  ok(peak > 1.05, `bloom overshoots (peak ${peak})`);
}

// 4. archetype coverage ------------------------------------------------------------------------------
for (const kind of KINDS) {
  const seen = new Set<number>();
  for (let i = 0; i < 400; i++) seen.add(archetypeOf(kind, rnd(i + 5000)));
  ok(seen.size === ARCHETYPES[kind].length, `${kind}: all ${ARCHETYPES[kind].length} archetypes reachable (${[...seen].join(",")})`);
}

// 5. every genome index is visibly used -- for every kind AND archetype ------------------------------
for (const kind of KINDS) {
  const nArch = ARCHETYPES[kind].length;
  for (let arch = 0; arch < nArch; arch++) {
    const bases: number[][] = [];
    for (let i = 0; bases.length < 24 && i < 4000; i++) {
      const g = rnd(i + 20000);
      if (archetypeOf(kind, g) === arch) bases.push(g);
    }
    ok(bases.length >= 12, `${kind}/${ARCHETYPES[kind][arch]} sample genomes found`);
    for (let idx = 0; idx < 16; idx++) {
      let conclusive = 0;
      let same = 0;
      for (const base of bases) {
        for (const d of [0.1, -0.1]) {
          const g2 = base.slice();
          g2[idx] = Math.min(1, Math.max(0, g2[idx] + d));
          if (archetypeOf(kind, g2) !== arch) continue; // archetype flip is not a clean signal
          conclusive++;
          if (render(kind, base, { seed: "t" }) === render(kind, g2, { seed: "t" })) same++;
          break;
        }
      }
      ok(conclusive >= 3 && same === 0, `${kind}/${ARCHETYPES[kind][arch]} genome[${idx}] changes markup (conclusive=${conclusive}, identical=${same})`);
    }
  }
}

// 6. decode ranges -------------------------------------------------------------------------------------
{
  const lo = decode(Array(16).fill(0));
  const hi = decode(Array(16).fill(1));
  ok(lo.count === 3 && hi.count === 14, "petal count maps to 3..14");
  ok(lo.stemH < hi.stemH && lo.layers === 1 && hi.layers === 3, "stem/layers ranges");
}

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) throw new Error(`${failures} plant checks failed`);
