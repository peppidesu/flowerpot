// Reusable plant parts: leaves along a stem, decorated petals, centre discs.

import type { ReactNode } from "react";
import { Ctx, leafGeom, jitterPts, petalGeom, rotPt, type PetalGeom, type Pt, type Stem } from "./draw";
import { smoothstep, lerp, type Traits } from "./genome";
import type { Palette } from "./palette";

export type Xf = (p: Pt) => Pt;

export const xfAt = (ang: number, ox = 0, oy = 0): Xf => (p) => {
  const q = rotPt(p, ang);
  return [q[0] + ox, q[1] + oy];
};

export interface LeavesOpts {
  /** base length of a leaf in units */
  base: number;
  /** width/length ratio */
  ratio: number;
  /** 0..1 serration */
  serrate: number;
  teeth?: number;
  /** extra rotation towards hanging down (deg) */
  droopDeg: number;
  /** angle away from the stem (deg) */
  spread: number;
  /** range of stem fractions where leaves attach */
  from: number;
  to: number;
  bendBias?: number;
  fill: string;
  vein: string;
  label?: string;
}

/** Leaf pairs along the stem. t.leaves (1..4.5): whole part = pairs, fractional part = size of the last pair. */
export function drawLeaves(ctx: Ctx, t: Traits, stem: Stem, o: LeavesOpts): ReactNode[] {
  const out: ReactNode[] = [];
  const pairs = Math.ceil(t.leaves);
  const label = o.label ?? "leaf";
  for (let k = 0; k < pairs; k++) {
    const partial = k === pairs - 1 ? t.leaves - Math.floor(t.leaves) || 1 : 1;
    const size = lerp(0.55, 1, partial);
    for (const side of [1, -1]) {
      const rng = ctx.rng(`${label}${k}${side}`);
      const f = lerp(o.from, o.to, pairs === 1 ? 0.3 : k / (pairs - 1)) + (side === 1 ? 0 : 0.07) + rng.jit(0.02);
      const at = stem.at(Math.min(0.97, f));
      const L = o.base * t.leafSize * size * (1 - 0.18 * f) * (1 + rng.jit(0.08 + 0.2 * t.asym));
      const W = L * o.ratio;
      const ang = side * (o.spread + rng.jit(10 + 20 * t.asym)) + at.ang * 0.6;
      // droop: rotate the leaf towards the ground
      // never let a leaf tip hang below the soil line (y=+3)
      const maxAng = (Math.acos(Math.max(-1, Math.min(1, (at.y - 3) / L))) * 180) / Math.PI;
      const final = side * Math.min(Math.abs(ang + side * o.droopDeg * (0.5 + 0.5 * f)), maxAng);
      const g = leafGeom({ L, W, bend: side * L * (0.12 + (o.bendBias ?? 0)) * (0.5 + t.droop), serrate: o.serrate, teeth: o.teeth, round: t.round, ruffle: t.ruffle }, rng, ctx.wob);
      const t0 = Math.min(0.5, at.y / stem.at(1).y * 0.4);
      const dur = 0.3;
      out.push(
        ctx.stage("leaf", at.x, at.y, t0, dur, final, () => [
          ctx.shape(g.pts, o.fill, { poly: g.poly, sharp: g.sharp }),
          ctx.line(g.vein, o.vein, ctx.sw * 0.45),
        ]),
      );
    }
  }
  return out;
}

/** Decorations on a petal (spots / stripes / highlight), chosen by accent style (genome[15]). */
export function petalDecor(ctx: Ctx, t: Traits, geom: PetalGeom, len: number, wid: number, xf: Xf, pal: Palette, rngLabel: string): ReactNode[] {
  const out: ReactNode[] = [];
  const vcol = pal.petalVein;
  const lw = ctx.sw * 0.42;
  out.push(ctx.line(geom.vein.map(xf), vcol, lw));
  const rng = ctx.rng(rngLabel);
  switch (t.accentStyle) {
    case 1: {
      const n = 2 + Math.floor(t.accent * 8) % 4;
      for (let i = 0; i < n; i++) {
        const y = -len * (0.28 + 0.5 * ((i + 0.5) / n));
        const x = ((i % 2) * 2 - 1) * wid * 0.17 * (0.6 + rng.next() * 0.4);
        const p = xf([x, y]);
        out.push(ctx.dot(p[0], p[1], Math.max(1.3, wid * (0.04 + t.accent * 0.06)), pal.accent, 0));
      }
      break;
    }
    case 2: {
      for (const s of [-1, 1]) {
        const a = lerp(0.14, 0.26, t.accent);
        const pts: Pt[] = [[s * wid * a, -len * 0.18], [s * wid * a * 1.15, -len * 0.5], [s * wid * a * 0.5, -len * (0.62 + t.accent * 0.2)]];
        out.push(ctx.line(pts.map(xf), vcol, lw));
      }
      break;
    }
    case 3: {
      const k = lerp(0.42, 0.62, t.accent);
      const pts = geom.pts.map((p): Pt => [p[0] * k, p[1] * k - len * 0.1]);
      out.push(ctx.shape(pts.map(xf), pal.petalLight, { sharp: geom.sharp, stroke: "none" }));
      break;
    }
    default:
      break;
  }
  return out;
}

export interface PetalArgs {
  label: string;
  len: number;
  wid: number;
  bend?: number;
  xf: Xf;
  fill: string;
  decor?: boolean;
  /** extra jitter multiplier */
  wobMul?: number;
}

export function drawPetal(ctx: Ctx, t: Traits, pal: Palette, a: PetalArgs): ReactNode[] {
  const rng = ctx.rng(a.label);
  const geom = petalGeom(a.len, a.wid, t.round, t.spike, a.bend ?? 0, 6, t.ruffle);
  const jp = jitterPts(geom.pts, rng, ctx.wob * 0.55 * (a.wobMul ?? 1), geom.sharp);
  const out: ReactNode[] = [ctx.shape(jp.map(a.xf), a.fill, { sharp: geom.sharp })];
  if (a.decor !== false) out.push(...petalDecor(ctx, t, geom, a.len, a.wid, a.xf, pal, a.label + "d"));
  return out;
}

/** Round-ish wobbly blob around (cx, cy). */
export function blobPts(ctx: Ctx, rng: ReturnType<Ctx["rng"]>, cx: number, cy: number, rx: number, ry: number, n = 9, amp = 1): Pt[] {
  const pts: Pt[] = [];
  const ph = rng.next() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const a = ph + (i / n) * Math.PI * 2;
    const j = 1 + rng.jit(0.04 * ctx.wob * amp);
    pts.push([cx + Math.cos(a) * rx * j, cy + Math.sin(a) * ry * j]);
  }
  return pts;
}

/** Disc centre with accent styles: plain+shine / dots / spiral / ring of stamens. */
export function drawCentre(ctx: Ctx, t: Traits, pal: Palette, cx: number, cy: number, r: number, label = "centre"): ReactNode[] {
  const rng = ctx.rng(label);
  const out: ReactNode[] = [ctx.shape(blobPts(ctx, rng, cx, cy, r, r, 9), pal.centre)];
  const ink = pal.centreDark;
  const lw = ctx.sw * 0.5;
  switch (t.accentStyle) {
    case 0: {
      // shine crescent + tiny dot
      const a: Pt[] = [[cx - r * 0.55, cy - r * 0.1], [cx - r * 0.45, cy - r * 0.5], [cx - r * 0.05, cy - r * 0.62]];
      out.push(ctx.line(a, pal.centreLight, Math.max(1.6, r * (0.14 + t.accent * 0.2))));
      break;
    }
    case 1: {
      const n = 6 + Math.floor(t.accent * 24) % 8;
      for (let i = 0; i < n; i++) {
        const rr = r * 0.78 * Math.sqrt((i + 0.5) / n);
        const a = i * 2.39996;
        out.push(ctx.dot(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, Math.max(1.1, r * (0.07 + t.accent * 0.06)), ink, 0));
      }
      break;
    }
    case 2: {
      const turns = lerp(1.4, 3, t.accent);
      const pts: Pt[] = [];
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const a = u * turns * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r * 0.78 * u, cy + Math.sin(a) * r * 0.78 * u]);
      }
      out.push(ctx.line(pts, ink, lw * 1.2));
      break;
    }
    default: {
      out.push(ctx.dot(cx, cy, r * lerp(0.4, 0.62, t.accent), pal.centreLight, lw * 0.9));
      const n = 5 + Math.floor(t.accent * 12) % 4;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        out.push(ctx.dot(cx + Math.cos(a) * r * 0.82, cy + Math.sin(a) * r * 0.82, Math.max(1, r * 0.09), ink, 0));
      }
    }
  }
  return out;
}

export { smoothstep };
