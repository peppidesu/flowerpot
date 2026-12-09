// Drawing context + primitive shapes shared by flower / weed / seed renderers.
// Everything is flat-filled with a thick round-joined ink outline (inherited from the root <g>).
// Hand-drawn wobble = deterministic jitter on path points (seeded per element, so adding a
// petal never reshuffles the others).

import type { ReactElement, ReactNode } from "react";
import { Rng, hash32 } from "./rng";
import { stageTransform, type Stage } from "./growth";
import { clamp01 } from "./genome";

export type Pt = [number, number];
export const INK = "#2b2118";

export const rad = (deg: number) => (deg * Math.PI) / 180;
export const rotPt = (p: Pt, deg: number): Pt => {
  const a = rad(deg);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
};
export const num = (v: number): string => {
  const s = (Math.round(v * 10) / 10).toString();
  return s === "-0" ? "0" : s;
};

/** Catmull-Rom -> cubic bezier path. `sharp` indices become cusps. */
export function smoothD(pts: Pt[], closed: boolean, sharp?: ReadonlySet<number>): string {
  const n = pts.length;
  if (n < 2) return "";
  const get = (i: number): Pt => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${num(pts[0][0])} ${num(pts[0][1])}`;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    let c1x = p1[0] + (p2[0] - p0[0]) / 6;
    let c1y = p1[1] + (p2[1] - p0[1]) / 6;
    let c2x = p2[0] - (p3[0] - p1[0]) / 6;
    let c2y = p2[1] - (p3[1] - p1[1]) / 6;
    if (sharp && sharp.has(i % n)) {
      c1x = p1[0] + (p2[0] - p1[0]) / 3;
      c1y = p1[1] + (p2[1] - p1[1]) / 3;
    }
    if (sharp && sharp.has((i + 1) % n)) {
      c2x = p2[0] - (p2[0] - p1[0]) / 3;
      c2y = p2[1] - (p2[1] - p1[1]) / 3;
    }
    d += `C${num(c1x)} ${num(c1y)} ${num(c2x)} ${num(c2y)} ${num(p2[0])} ${num(p2[1])}`;
  }
  return closed ? d + "Z" : d;
}

export function polyD(pts: Pt[], closed: boolean): string {
  let d = "";
  for (let i = 0; i < pts.length; i++) d += `${i ? "L" : "M"}${num(pts[i][0])} ${num(pts[i][1])}`;
  return closed ? d + "Z" : d;
}

export function jitterPts(pts: Pt[], rng: Rng, amp: number, keep?: ReadonlySet<number>): Pt[] {
  return pts.map((p, i) => (keep && keep.has(i) ? p : ([p[0] + rng.jit(amp), p[1] + rng.jit(amp)] as Pt)));
}

export interface ShapeOpts {
  closed?: boolean;
  poly?: boolean;
  sharp?: ReadonlySet<number>;
  /** stroke width override (units); defaults to the inherited ink width */
  w?: number;
  /** stroke colour override (default ink) */
  stroke?: string;
}

export class Ctx {
  minX = Infinity;
  maxX = -Infinity;
  minY = Infinity;
  maxY = -Infinity;
  private m: number[] = [1, 0, 0, 1, 0, 0];
  private stack: number[][] = [];
  private keyN = 0;
  constructor(
    /** ink stroke width in art units */
    public sw: number,
    private seedBase: number,
    /** wobble amplitude in art units (genome[14]) */
    public wob: number,
    /** growth progress 0..1 */
    public growth: number,
  ) {}

  rng(label: string): Rng {
    return new Rng((this.seedBase ^ hash32(label)) >>> 0);
  }

  key(): number {
    return this.keyN++;
  }

  push(tx: number, ty: number, rotDeg = 0): void {
    this.stack.push(this.m);
    const [ma, mb, mc, md, me, mf] = this.m;
    const a = rad(rotDeg);
    const c = Math.cos(a);
    const s = Math.sin(a);
    this.m = [ma * c + mc * s, mb * c + md * s, -ma * s + mc * c, -mb * s + md * c, ma * tx + mc * ty + me, mb * tx + md * ty + mf];
  }
  pop(): void {
    this.m = this.stack.pop()!;
  }
  track(pts: Pt[], pad = 0): void {
    const [a, b, c, d, e, f] = this.m;
    for (const [x, y] of pts) {
      const X = a * x + c * y + e;
      const Y = b * x + d * y + f;
      if (X - pad < this.minX) this.minX = X - pad;
      if (X + pad > this.maxX) this.maxX = X + pad;
      if (Y - pad < this.minY) this.minY = Y - pad;
      if (Y + pad > this.maxY) this.maxY = Y + pad;
    }
  }

  /** A growth-staged group anchored on the stem at (ax, ay), content built in local coords. */
  stage(stage: Stage, ax: number, ay: number, t0: number, dur: number, rotDeg: number, build: () => ReactNode): ReactElement {
    this.push(ax, ay, rotDeg);
    const kids = build();
    this.pop();
    return (
      <g
        key={this.key()}
        data-stage={stage}
        data-x={num(ax)}
        data-y={num(ay)}
        data-t0={t0}
        data-dur={dur}
        transform={stageTransform(stage, this.growth, ax, ay, t0, dur)}
      >
        {rotDeg ? <g transform={`rotate(${num(rotDeg)})`}>{kids}</g> : kids}
      </g>
    );
  }

  stemGroup(kids: ReactNode): ReactElement {
    return (
      <g key={this.key()} data-stage="stem" data-x="0" data-y="0" data-t0="0" data-dur="0" transform={stageTransform("stem", this.growth, 0, 0, 0, 0)}>
        {kids}
      </g>
    );
  }

  /** Closed/open filled shape with ink outline. */
  shape(pts: Pt[], fill: string, o: ShapeOpts = {}): ReactElement {
    const closed = o.closed ?? true;
    this.track(pts);
    const d = o.poly ? polyD(pts, closed) : smoothD(pts, closed, o.sharp);
    return <path key={this.key()} d={d} fill={fill} strokeWidth={o.w} stroke={o.stroke} />;
  }

  /** Stroke-only line (no fill), coloured. */
  line(pts: Pt[], stroke: string, w: number, o: { poly?: boolean; track?: boolean } = {}): ReactElement {
    if (o.track) this.track(pts);
    const d = o.poly ? polyD(pts, false) : smoothD(pts, false);
    return <path key={this.key()} d={d} fill="none" stroke={stroke} strokeWidth={w} />;
  }

  dot(x: number, y: number, r: number, fill: string, w?: number): ReactElement {
    this.track([[x - r, y - r], [x + r, y + r]]);
    return <circle key={this.key()} cx={num(x)} cy={num(y)} r={num(r)} fill={fill} strokeWidth={w} />;
  }
}

// ---------------------------------------------------------------------------------------------
// Petal / leaf geometry
// ---------------------------------------------------------------------------------------------

const roundP = (t: number) => 2 * Math.sqrt(Math.max(0, t * (1 - t)));
const pointyP = (t: number) => Math.pow(t, 0.75) * Math.pow(1 - t, 1.1);
const spoonP = (t: number) => Math.pow(t, 1.7) * Math.sqrt(Math.max(0, 1 - Math.pow(t, 5)));
function maxOf(fn: (t: number) => number): number {
  let m = 0;
  for (let i = 1; i < 100; i++) m = Math.max(m, fn(i / 100));
  return m;
}
const pointyMax = maxOf(pointyP);
const spoonMax = maxOf(spoonP);

/** Petal half-width profile (0..1). roundness 0 = pointy, 0.5 = round, 1 = spoon. */
export function petalProfile(t: number, roundness: number, spike: number): number {
  const a = pointyP(t) / pointyMax;
  const b = roundP(t);
  const c = spoonP(t) / spoonMax;
  const v = roundness < 0.5 ? a + (b - a) * (roundness / 0.5) : b + (c - b) * ((roundness - 0.5) / 0.5);
  return v * (1 - 0.55 * spike * Math.pow(t, 4));
}

export interface PetalGeom {
  pts: Pt[];
  sharp: Set<number>;
  /** centre-line (vein) points */
  vein: Pt[];
}

/**
 * Petal pointing up from (0,0) to (0,-len). `bend` curves the centre line (units, +x).
 * Base is a cusp; tip is a cusp when the shape is pointy.
 */
export function petalGeom(len: number, wid: number, roundness: number, spike: number, bend = 0, n = 6, ruffle = 0): PetalGeom {
  const right: Pt[] = [];
  const left: Pt[] = [];
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const hw = (petalProfile(t, roundness, spike) * wid) / 2 + (i % 2 ? 1 : -1) * ruffle * wid * 0.07;
    const cx = bend * Math.sin(Math.PI * t);
    right.push([cx + hw, -len * t]);
    left.push([cx - hw, -len * t]);
  }
  const pts: Pt[] = [[0, 0], ...right, [0, -len], ...left.reverse()];
  const sharp = new Set<number>([0]);
  if (roundness < 0.3) sharp.add(n);
  const vein: Pt[] = [[0, -len * 0.1], [bend * 0.7, -len * 0.5], [0, -len * 0.82]];
  return { pts, sharp, vein };
}

export interface LeafOpts {
  L: number;
  W: number;
  bend?: number;
  /** 0 smooth .. 1 deeply saw-toothed */
  serrate?: number;
  teeth?: number;
  /** 0 pointy-late .. 1 blunt-early shape (genome[5]) */
  round?: number;
  /** wavy edge amount (genome[13]) */
  ruffle?: number;
}

/** Leaf pointing up from (0,0). Returns outline (poly if serrated) + vein. */
export function leafGeom(o: LeafOpts, rng: Rng, wob: number): { pts: Pt[]; poly: boolean; sharp: Set<number>; vein: Pt[] } {
  const { L, W } = o;
  const bend = o.bend ?? 0;
  const ser = o.serrate ?? 0;
  const poly = ser > 0.3;
  const m = poly ? Math.max(3, o.teeth ?? 4) * 2 : 5;
  const right: Pt[] = [];
  const left: Pt[] = [];
  for (let i = 1; i <= m; i++) {
    const t = i / (m + 1);
    let hw = (W / 2) * Math.sin(Math.PI * Math.pow(t, 0.55 + 0.4 * (o.round ?? 0.5))) * (1 + (i % 2 ? 1 : -1) * (o.ruffle ?? 0) * 0.14);
    let dy = 0;
    if (poly) {
      if (i % 2 === 0) {
        hw *= 1 + 0.35 * ser;
        dy = -0.6 * (L / (m + 1)) * ser;
      } else hw *= 0.7;
    }
    const cx = bend * Math.sin(Math.PI * t);
    const y = -L * t + dy;
    right.push([cx + hw + rng.jit(wob * 0.4), y + rng.jit(wob * 0.3)]);
    left.push([cx - hw + rng.jit(wob * 0.4), y + rng.jit(wob * 0.3)]);
  }
  const pts: Pt[] = [[0, 0], ...right, [bend * 0.2, -L], ...left.reverse()];
  const sharp = new Set<number>([0, m + 1]);
  const vein: Pt[] = [[0, -L * 0.05], [bend * 0.8, -L * 0.5], [bend * 0.2, -L * 0.82]];
  return { pts, poly, sharp, vein };
}

// ---------------------------------------------------------------------------------------------
// Stem
// ---------------------------------------------------------------------------------------------

export interface Stem {
  pts: Pt[];
  /** point + tangent angle (deg clockwise from up) at fraction f (0 base .. 1 tip) */
  at(f: number): { x: number; y: number; ang: number };
}

export function makeStem(pts: Pt[]): Stem {
  const N = pts.length - 1;
  return {
    pts,
    at(f: number) {
      const t = clamp01(f) * N;
      const i = Math.min(N - 1, Math.floor(t));
      const u = t - i;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        x: a[0] + (b[0] - a[0]) * u,
        y: a[1] + (b[1] - a[1]) * u,
        ang: (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI,
      };
    },
  };
}

/** Ink-outlined stem line (fat ink stroke below, coloured stroke above). */
export function drawStem(ctx: Ctx, stem: Stem, width: number, fill: string, label = "stem", jitter = 0.5): ReactElement[] {
  const rng = ctx.rng(label);
  const pts = stem.pts.map((p, i) => (i === 0 ? p : ([p[0] + rng.jit(ctx.wob * jitter), p[1] + rng.jit(ctx.wob * jitter * 0.5)] as Pt)));
  ctx.track(pts, width / 2);
  const d = smoothD(pts, false);
  return [
    <path key={ctx.key()} d={d} fill="none" stroke={INK} strokeWidth={width + ctx.sw * 2} />,
    <path key={ctx.key()} d={d} fill="none" stroke={fill} strokeWidth={width} />,
  ];
}

/** Thorn / spike triangle pointing along angle `ang` (deg from up) from (x,y). */
export function thornPts(x: number, y: number, ang: number, len: number, base: number): Pt[] {
  const t = rotPt([0, -len], ang);
  const a = rotPt([-base / 2, 0], ang);
  const b = rotPt([base / 2, 0], ang);
  return [
    [x + a[0], y + a[1]],
    [x + t[0], y + t[1]],
    [x + b[0], y + b[1]],
  ];
}
