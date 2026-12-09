// Procedural doodle plants. Pure + deterministic: same props -> identical markup.
//
// Coordinate system: art units, plant base at (0,0), growing towards -y. The viewBox is derived from the
// plant's own extents (plantBounds) so `size` is always the pixel height and width follows the aspect.
//
// GROWTH: see ./growth.ts for how a parent should drive `growth` (state, or imperatively via
// applyPlantGrowth(svgEl, g) without any React re-render).

import type { ReactNode } from "react";
import type { Kind } from "../protocol";
import { Ctx, INK } from "./draw";
import { decode } from "./genome";
import { hash32 } from "./rng";
import { drawFlower } from "./flower";
import { drawWeed } from "./weed";
import { drawSeed } from "./seed";

export interface PlantArtProps {
  kind: Kind;
  genome: number[];
  /** pixel height, default 160 */
  size?: number;
  /** 0..1 grow-in progress, default 1 */
  growth?: number;
  /** stable id for the per-plant wobble pattern (e.g. plant.id) */
  seed?: string;
  className?: string;
}

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const PAD = 8;
const PAD_BOTTOM = 3;

function buildRaw(kind: Kind, genome: readonly number[], seed: string, sw: number, growth: number): { node: ReactNode; box: Box } {
  const t = decode(genome);
  const ctx = new Ctx(sw, hash32(kind + "|" + seed), t.wobble, growth);
  const node = kind === "flower" ? drawFlower(ctx, t, t.g) : kind === "weed" ? drawWeed(ctx, t) : drawSeed(ctx, t);
  // always include the base point
  ctx.track([[0, 0]]);
  return { node, box: { minX: ctx.minX, maxX: ctx.maxX, minY: ctx.minY, maxY: ctx.maxY } };
}

const boxCache = new Map<string, Box>();

function boxFor(kind: Kind, genome: readonly number[]): Box {
  const key = kind + "|" + decode(genome).g.map((v) => v.toFixed(4)).join(",");
  let b = boxCache.get(key);
  if (!b) {
    b = buildRaw(kind, genome, "", 3.5, 1).box;
    if (boxCache.size > 1500) boxCache.clear();
    boxCache.set(key, b);
  }
  return b;
}

/** Layout info in art units (height ~ 120-260). Use width/height for the aspect ratio. */
export function plantBounds(kind: Kind, genome: number[]): { width: number; height: number } {
  const b = boxFor(kind, genome);
  const half = Math.max(Math.abs(b.minX), Math.abs(b.maxX)) + PAD;
  return { width: Math.round(half * 2 * 10) / 10, height: Math.round((-b.minY + PAD + PAD_BOTTOM) * 10) / 10 };
}

export function PlantArt(props: PlantArtProps) {
  // Defaults are applied here, not in the parameter pattern: the React Compiler cannot lower
  // destructuring defaults (AssignmentPattern) and would silently skip this, the hottest component.
  const { kind, genome, className } = props;
  const size = props.size ?? 160;
  const growth = props.growth ?? 1;
  const seed = props.seed ?? "";
  const b = boxFor(kind, genome);
  const { width: w, height: h } = plantBounds(kind, genome);
  // ~2.4px stroke at 60px tall .. ~3.5px at 160px .. 4.4px at 400px
  const px = Math.min(4.4, Math.max(2.2, 1.8 + size * 0.011));
  const sw = Math.round(Math.min(8, Math.max(2.4, (px * h) / size)) * 100) / 100;
  const g = growth < 0 ? 0 : growth > 1 ? 1 : growth;
  const { node } = buildRaw(kind, genome, seed, sw, g);
  const vbY = b.minY - PAD;
  return (
    <svg
      className={className}
      viewBox={`${-w / 2} ${Math.round(vbY * 10) / 10} ${w} ${h}`}
      width={Math.round(((size * w) / h) * 10) / 10}
      height={size}
      style={{ overflow: "visible", display: "block" }}
      role="img"
      aria-label={kind}
    >
      <g
        data-plant=""
        visibility={g <= 0 ? "hidden" : "visible"}
        fill="none"
        stroke={INK}
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {node}
      </g>
    </svg>
  );
}
