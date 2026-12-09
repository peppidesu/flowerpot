import type { Kind } from "./protocol";
import { plantBounds } from "./plants";
import { hash01 } from "./util";

/** The scene lives in a fixed 1600x1000 design space (16:10), scaled to fit by CSS. */
export const STAGE_W = 1600;
export const STAGE_H = 1000;

/** Pot geometry shared by the scene art and the layout. */
/** Pot geometry shared by the scene art and the layout. A small `soilRy` = a shallow viewing angle. */
export const POT = { cx: 800, soilY: 656, soilRx: 400, soilRy: 18 };

export interface LayoutItem { id: string; kind: Kind; genome: number[]; slot: number }

export interface Placement {
  id: string;
  kind: Kind;
  /** base (stem root) in design px */
  x: number;
  y: number;
  /** rotation around the base, degrees (positive = clockwise) */
  rot: number;
  /** rendered plant height (px) and width */
  size: number;
  width: number;
  /** approximate head position in design px (for tooltips / name tags / rain) */
  headX: number;
  headY: number;
  z: number;
}

interface Circle { x: number; y: number; r: number }
interface Candidate { x: number; y: number; rot: number; m: number; z: number; bias: number }

const BOUQUET_BASE = 340; // plant height at scale 1
const WEED_BASE = 215;
/** Per-kind size factor inside the bouquet: flowers are the stars, seeds stay small. */
const KIND_SIZE: Record<Kind, number> = { flower: 1.2, seed: 0.85, weed: 1 };

/** Stepped density levels: most additions keep earlier plants exactly where they are. */
const BOUQUET_STEPS = [0, 4, 8, 14, 22, 34, 50, 70, 100, 150];
const BOUQUET_SCALE = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.43, 0.37, 0.31, 0.26];
const WEED_STEPS = [0, 3, 6, 10, 16, 24, 36, 50, 80];
const WEED_SCALE = [1, 0.88, 0.76, 0.66, 0.56, 0.48, 0.4, 0.34, 0.28];

function level(count: number, steps: number[]): number {
  let l = 0;
  for (let i = 0; i < steps.length; i++) if (count >= steps[i]) l = i;
  return l;
}

/** Size of the leafy mound the bouquet grows out of. */
export interface Mound { rx: number; ry: number }
export function moundFor(lvl: number): Mound {
  const f = Math.pow(lvl / (BOUQUET_STEPS.length - 1), 0.85);
  return { rx: POT.soilRx - 15 + 150 * f, ry: 50 + 150 * f };
}

function circlesFor(kind: Kind, x: number, y: number, rot: number, size: number, width: number): Circle[] {
  const rad = (rot * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  if (kind === "weed") {
    const r = Math.min(width, size) * 0.42;
    return [
      { x: x + dx * size * 0.5, y: y + dy * size * 0.5, r },
      { x: x + dx * size * 0.2, y: y + dy * size * 0.2, r: r * 0.6 },
    ];
  }
  const hr = Math.min(width * 0.5, size * 0.32) * 0.95;
  return [
    { x: x + dx * size * 0.8, y: y + dy * size * 0.8, r: hr },
    { x: x + dx * size * 0.4, y: y + dy * size * 0.4, r: hr * 0.25 },
  ];
}

/**
 * Uniform grid over placed circles, so overlap queries only touch nearby plants instead of every
 * plant placed so far (the naive scan made a 500-plant layout take ~0.6 s).
 */
const CELL = 128;
class CircleGrid {
  private cells = new Map<number, Circle[]>();
  private maxR = 0;
  private static key(cx: number, cy: number): number {
    return (cx + 1024) * 4096 + (cy + 1024);
  }
  add(c: Circle): void {
    const k = CircleGrid.key(Math.floor(c.x / CELL), Math.floor(c.y / CELL));
    const cell = this.cells.get(k);
    if (cell) cell.push(c);
    else this.cells.set(k, [c]);
    if (c.r > this.maxR) this.maxR = c.r;
  }
  cost(cs: Circle[], extra: Circle[]): number {
    let cost = overlapCost(cs, extra);
    for (const a of cs) {
      const reach = a.r + this.maxR;
      const x0 = Math.floor((a.x - reach) / CELL);
      const x1 = Math.floor((a.x + reach) / CELL);
      const y0 = Math.floor((a.y - reach) / CELL);
      const y1 = Math.floor((a.y + reach) / CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const cell = this.cells.get(CircleGrid.key(cx, cy));
          if (cell) cost += overlapCost([a], cell);
        }
      }
    }
    return cost;
  }
}

function overlapCost(cs: Circle[], placed: Circle[]): number {
  let cost = 0;
  for (const a of cs) {
    for (const b of placed) {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const reach = a.r + b.r;
      if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
      const o = reach - Math.sqrt(dx * dx + dy * dy);
      if (o > 0) cost += o * o;
    }
  }
  return cost;
}

function bouquetCandidates(slot: number, kind: Kind, mound: Mound): Candidate[] {
  const out: Candidate[] = [];
  const ms = kind === "seed" ? [0.7, 0.9] : [0.85, 1.0, 1.2];
  for (let iu = -7; iu <= 7; iu++) {
    const u = iu / 7.5;
    for (let iv = 0; iv <= 6; iv++) {
      const v = iv / 6;
      if (u * u + v * v > 1) continue;
      const jx = (hash01(`bx${slot}${iu}${iv}`) - 0.5) * 16;
      // Roots stand on the soil ring (a shallow ellipse), each with a little soil mound drawn at its base (see
      // PlantNode). The bouquet's dome comes from HEIGHT: rows towards the back are a bit higher and taller.
      const x = POT.cx + u * Math.min(mound.rx * 0.88, POT.soilRx - 60) + jx;
      const y = POT.soilY + 8 - v * POT.soilRy * 1.5 + Math.abs(u) * 3;
      for (let j = -1; j <= 1; j += 2) {
        const rot = u * 24 + j * 9;
        for (const m0 of ms) {
          const bias =
            12 * v + 0.12 * Math.abs(x - POT.cx) + 25 * (m0 - 0.85) + hash01(`b${slot}${iu}${iv}${j}${m0}`) * 40;
          const m = m0 * (1 + 0.8 * v);
          out.push({ x, y, rot, m, z: 100 + Math.round((y - 250) / 2), bias });
        }
      }
    }
  }
  return out;
}

function weedCandidates(slot: number): Candidate[] {
  const out: Candidate[] = [];
  // sprouting out of the pot's edges, leaning away
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < 3; j++) {
        out.push({
          x: POT.cx + side * (POT.soilRx - 50 + k * 14),
          y: POT.soilY + 6 + k * 3,
          rot: side * (38 + j * 16),
          m: 0.85,
          z: 90,
          bias: hash01(`we${slot}${side}${k}${j}`) * 70 - 20,
        });
      }
    }
  }
  // scattered over the ground around the pot
  const rows = [892, 922, 952, 978];
  for (const side of [-1, 1]) {
    // as many columns as fit between the pot and the stage edge (the pot is wide: ~8 per side)
    for (let ix = 0; ix < 8; ix++) {
      // start just outside the pot base, which is narrower than the rim
      const bx = side > 0 ? POT.cx + POT.soilRx + 10 + ix * 40 : POT.cx - POT.soilRx - 10 - ix * 40;
      rows.forEach((by, iy) => {
        const jitter = hash01(`wg${slot}${side}${ix}${iy}`);
        out.push({
          x: bx + (jitter - 0.5) * 24,
          y: by,
          rot: side * 5 + (hash01(`wr${slot}${side}${ix}${iy}`) - 0.5) * 14,
          m: 0.78 + 0.26 * (iy / 3),
          z: 700 + iy * 10,
          bias: Math.abs(bx - POT.cx) * 0.45 + jitter * 70,
        });
      });
    }
  }
  return out;
}

/**
 * Deterministic layout. Plants are placed greedily in slot order, so placements are
 * prefix-stable at a fixed scale tier. Flowers & seeds fan out of the pot like a bouquet;
 * weeds poke out of the rim edges and the ground around the pot.
 *
 * Ghost items (typing previews) are placed after all real plants and never count toward the
 * density tiers, so someone starting to type can't resize or reshuffle the bouquet.
 */
export interface Layout { places: Map<string, Placement>; mound: Mound; bouquetCount: number }

interface Tiers { sBouquet: number; sWeed: number; mound: Mound; tierKey: string; nBouquet: number }

function tiersFor(items: LayoutItem[]): Tiers {
  const nBouquet = items.filter((i) => i.kind !== "weed").length;
  const bLevel = level(nBouquet, BOUQUET_STEPS);
  const wLevel = level(items.length - nBouquet, WEED_STEPS);
  return {
    sBouquet: BOUQUET_SCALE[bLevel],
    sWeed: WEED_SCALE[wLevel],
    mound: moundFor(bLevel),
    tierKey: `${bLevel}/${wLevel}`,
    nBouquet,
  };
}

/** Pick the cheapest candidate spot for one plant. Pure: does not touch the grid. */
function place(it: LayoutItem, t: Tiers, grid: CircleGrid, extra: Circle[]): { p: Placement; circles: Circle[] } {
  const isWeed = it.kind === "weed";
  const b = plantBounds(it.kind, it.genome);
  const aspect = b.height > 0 ? b.width / b.height : 0.8;
  const unit = (isWeed ? WEED_BASE * t.sWeed : BOUQUET_BASE * t.sBouquet) * KIND_SIZE[it.kind];
  const cands = isWeed ? weedCandidates(it.slot) : bouquetCandidates(it.slot, it.kind, t.mound);

  let best: Candidate = cands[0];
  let bestCost = Infinity;
  let bestCircles: Circle[] = [];
  for (const c of cands) {
    const size = unit * c.m;
    const cs = circlesFor(it.kind, c.x, c.y, c.rot, size, size * aspect);
    const head = cs[0];
    // cheap bounds penalties first, so hopeless candidates skip the overlap query
    let cost = c.bias;
    if (!isWeed && head.y - head.r < 110) cost += (110 - (head.y - head.r)) ** 2 * 2;
    if (head.x - head.r < 90) cost += (90 - (head.x - head.r)) ** 2;
    if (head.x + head.r > STAGE_W - 90) cost += (head.x + head.r - (STAGE_W - 90)) ** 2;
    if (cost >= bestCost) continue;
    cost += grid.cost(cs, extra);
    if (cost < bestCost) {
      bestCost = cost;
      best = c;
      bestCircles = cs;
    }
  }

  const size = unit * best.m;
  const rad = (best.rot * Math.PI) / 180;
  return {
    p: {
      id: it.id,
      kind: it.kind,
      x: best.x,
      y: best.y,
      rot: best.rot,
      size,
      width: size * aspect,
      headX: best.x + Math.sin(rad) * size * 0.85,
      headY: best.y - Math.cos(rad) * size * 0.85,
      z: best.z,
    },
    circles: bestCircles,
  };
}

/** Incremental state for the real (non-ghost) plants: appending a plant only places that plant. */
interface BaseState { ids: string[]; tierKey: string; grid: CircleGrid; places: Map<string, Placement> }
let base: BaseState = { ids: [], tierKey: "", grid: new CircleGrid(), places: new Map() };
let cacheKey = "";
let cacheVal: Layout = { places: new Map(), mound: moundFor(0), bouquetCount: 0 };

const itemKey = (i: LayoutItem) => `${i.id}:${i.kind}`;

export function layoutPlants(items: LayoutItem[], ghosts: LayoutItem[] = []): Layout {
  const key = `${items.map(itemKey).join("|")}#${ghosts.map(itemKey).join("|")}`;
  if (key === cacheKey) return cacheVal;

  const sorted = [...items].sort((a, b) => a.slot - b.slot);
  const t = tiersFor(sorted);
  const ids = sorted.map(itemKey);

  // Reuse the previous placements when the new list only appends plants within the same tier.
  const extendsBase =
    base.tierKey === t.tierKey && base.ids.length <= ids.length && base.ids.every((id, i) => id === ids[i]);
  if (!extendsBase) base = { ids: [], tierKey: t.tierKey, grid: new CircleGrid(), places: new Map() };
  for (let i = base.ids.length; i < sorted.length; i++) {
    const { p, circles } = place(sorted[i], t, base.grid, []);
    for (const c of circles) base.grid.add(c);
    base.places.set(p.id, p);
    base.ids.push(ids[i]);
  }

  // Fresh Map each time: consumers (and the React Compiler's memo cache) compare by identity.
  const places = new Map(base.places);
  const ghostCircles: Circle[] = [];
  for (const g of [...ghosts].sort((a, b) => a.slot - b.slot)) {
    const { p, circles } = place(g, t, base.grid, ghostCircles);
    ghostCircles.push(...circles);
    places.set(p.id, p);
  }

  cacheKey = key;
  cacheVal = { places, mound: t.mound, bouquetCount: t.nBouquet };
  return cacheVal;
}
