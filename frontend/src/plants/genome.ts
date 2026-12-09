// Decode a 16-float genome into named, range-mapped traits (see SPEC.md index table).
// Pure, dependency-free. Every index 0..15 feeds at least one trait here, and the
// renderers use every trait in every archetype (verified by plants.test.ts).

import type { Kind } from "../protocol";

export const GENOME_LEN = 16;

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Normalise any input into 16 finite floats in [0,1]. Missing/invalid entries become 0.5. */
export function normaliseGenome(genome: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < GENOME_LEN; i++) {
    const v = genome[i];
    out.push(typeof v === "number" && Number.isFinite(v) ? clamp01(v) : 0.5);
  }
  return out;
}

export interface Traits {
  /** raw normalised genome */
  g: number[];
  /** [0] hue offset, 0..1 */
  hue: number;
  /** [1] saturation/lightness shift, -1..1 */
  tone: number;
  /** [2] petal / blade count (3..14), and its continuous form */
  count: number;
  countF: number;
  /** [3] petal / blade length factor 0..1 */
  len: number;
  /** [4] petal width factor 0..1 */
  wid: number;
  /** [5] roundness 0 (pointy) .. 0.5 (round) .. 1 (spoon) */
  round: number;
  /** [6] stem height in art units */
  stemH: number;
  /** [7] stem curvature -1..1 */
  curve: number;
  /** [8] leaf pairs, continuous 1..3.8 (fractional part = size of last pair) */
  leaves: number;
  /** [9] leaf size multiplier 0.6..1.5 */
  leafSize: number;
  /** [10] centre / bulb size factor 0..1 */
  centre: number;
  /** [11] droop 0..1 */
  droop: number;
  /** [11] lean -1..1 (sign gives direction) */
  lean: number;
  /** [12] spikiness / jaggedness 0..1 */
  spike: number;
  /** [13] ruffle amount 0..1 */
  ruffle: number;
  /** [13] layers 1..3 */
  layers: number;
  /** [14] wobble amplitude in art units */
  wobble: number;
  /** [14] asymmetry 0..1 */
  asym: number;
  /** [15] accent detail 0..1 */
  accent: number;
  /** [15] accent style bucket 0..3 (plain, dots, spiral, ring) */
  accentStyle: number;
}

export function decode(genome: readonly number[]): Traits {
  const g = normaliseGenome(genome);
  const countF = 3 + g[2] * 11;
  return {
    g,
    hue: g[0],
    tone: g[1] * 2 - 1,
    count: clamp(Math.round(countF), 3, 14),
    countF,
    len: g[3],
    wid: g[4],
    round: g[5],
    stemH: lerp(78, 168, g[6]),
    curve: g[7] * 2 - 1,
    leaves: 1 + g[8] * 2.8,
    leafSize: lerp(0.6, 1.5, g[9]),
    centre: g[10],
    droop: g[11],
    lean: g[11] * 2 - 1,
    spike: g[12],
    ruffle: g[13],
    layers: 1 + Math.min(2, Math.floor(g[13] * 3)),
    wobble: lerp(0.3, 2.2, g[14]),
    asym: g[14],
    accent: g[15],
    accentStyle: Math.min(3, Math.floor(g[15] * 4)),
  };
}

/** Roughly uniform [0,1) hash-free score from a weighted genome mix. Smooth, so similar genomes pick the same archetype. */
function score(g: number[], w: [number, number][]): number {
  let key = 0;
  let wsum = 0;
  let w2 = 0;
  for (const [i, wt] of w) {
    key += g[i] * wt;
    wsum += wt;
    w2 += wt * wt;
  }
  key /= wsum;
  // sd of a weighted mean of values with sd ~0.26
  const sd = 0.26 * Math.sqrt(w2) / wsum;
  const z = (key - 0.5) / sd;
  return 1 / (1 + Math.exp(-1.7 * z)); // logistic ~ normal CDF => approx uniform
}

export const ARCHETYPES: Record<Kind, string[]> = {
  flower: ["daisy", "tulip", "lotus", "pompom", "bell"],
  weed: ["dandelion", "thistle", "nettle", "crabgrass", "bramble"],
  seed: ["round", "bean", "acorn", "bulb"],
};

/** Archetype index for a (kind, genome). Smooth in the genome so near genomes share an archetype. */
export function archetypeOf(kind: Kind, genome: readonly number[]): number {
  const g = normaliseGenome(genome);
  const n = ARCHETYPES[kind].length;
  const u =
    kind === "flower"
      ? score(g, [[13, 0.35], [5, 0.25], [2, 0.2], [10, 0.2]])
      : kind === "weed"
        ? score(g, [[12, 0.4], [11, 0.2], [2, 0.2], [14, 0.2]])
        : score(g, [[10, 0.3], [5, 0.3], [4, 0.2], [13, 0.2]]);
  return Math.min(n - 1, Math.floor(u * n));
}
