// Seeds = "great ideas": a fat seed with a sprout, a glowing halo with radial sparkle lines,
// four-point sparkles, and (one archetype) a lightbulb bud. Four body archetypes:
// round, bean, acorn (capped), bulb (small seed + lightbulb on top).

import type { ReactNode } from "react";
import { Ctx, drawStem, leafGeom, makeStem, jitterPts, type Pt } from "./draw";
import { archetypeOf, lerp, type Traits } from "./genome";
import { seedPalette } from "./palette";
import { blobPts, drawLeaves } from "./parts";
import { col } from "./color";

type SeedPal = ReturnType<typeof seedPalette>;

function star(cx: number, cy: number, r: number, spike = 0.28, rot = 0): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2 + rot;
    const rr = i % 2 === 0 ? r : r * spike;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

export function drawSeed(ctx: Ctx, t: Traits): ReactNode {
  const arch = archetypeOf("seed", t.g);
  const pal = seedPalette(t);
  const rs = lerp(24, 36, t.centre) * (arch === 3 ? 0.78 : 1);
  const H = lerp(26, 64, (t.stemH - 78) / 90);
  const total = 2 * rs + H;
  const rb = lerp(11, 18, t.centre) * 1.1; // lightbulb glass radius
  const parts: ReactNode[] = [];

  // stem (starts hidden inside the seed body)
  const N = 8;
  const pts: Pt[] = [];
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    pts.push([t.curve * H * 0.34 * Math.sin(Math.PI * f) + t.lean * H * 0.3 * f * f, -total * f]);
  }
  const stem = makeStem(pts);
  const tip = stem.at(1);

  // glow halo (drawn first = behind everything)
  const gcy = arch === 3 ? -rb * 1.7 : -6;
  parts.push(ctx.stage("bloom", tip.x, tip.y, 0.5, 0.5, 0, () => glow(ctx, t, pal, gcy)));

  parts.push(ctx.stemGroup(drawStem(ctx, stem, lerp(5, 7.5, t.wid), pal.stem, "stem", 0.5)));

  // extra leaves along the stem + cotyledon pair at the tip
  parts.push(
    ...drawLeaves(ctx, { ...t, leaves: 1 + (t.leaves - 1) * 0.45 }, stem, {
      base: 24,
      ratio: lerp(0.45, 0.65, t.wid),
      serrate: 0,
      droopDeg: t.droop * 25,
      spread: 55,
      from: 0.3,
      to: arch === 3 ? 0.7 : 0.6,
      fill: pal.leaf,
      vein: pal.leafDark,
    }),
  );
  const tf = arch === 3 ? 0.9 : 1;
  const at = stem.at(tf);
  for (const side of [-1, 1]) {
    const rng = ctx.rng("cot" + side);
    const L = (20 + 12 * t.leafSize) * (1 + rng.jit(0.1 + 0.2 * t.asym));
    const g = leafGeom({ L, W: L * lerp(0.55, 0.8, t.wid), bend: side * L * 0.15, round: t.round, ruffle: t.ruffle }, rng, ctx.wob);
    parts.push(
      ctx.stage("leaf", at.x, at.y, 0.4, 0.3, side * (52 + rng.jit(10)) + at.ang * 0.5, () => [
        ctx.shape(g.pts, side > 0 ? pal.leaf : pal.leafLight, { sharp: g.sharp }),
        ctx.line(g.vein, pal.leafDark, ctx.sw * 0.45),
      ]),
    );
  }

  // seed body
  const tilt = arch === 1 ? t.lean * 22 : t.lean * 8;
  parts.push(ctx.stage("leaf", 0, 0, 0, 0.35, tilt, () => body(ctx, t, pal, arch, rs)));

  // lightbulb bud on the tip
  if (arch === 3) parts.push(ctx.stage("bloom", tip.x, tip.y, 0.55, 0.45, 0, () => bulb(ctx, t, pal, rb)));
  return parts;
}

function glow(ctx: Ctx, t: Traits, pal: SeedPal, cy: number): ReactNode[] {
  const out: ReactNode[] = [];
  const Rg = lerp(26, 42, t.wid);
  out.push(ctx.shape(blobPts(ctx, ctx.rng("halo"), 0, cy, Rg, Rg, 12, 1.2), pal.glow, { stroke: "none" }));
  out.push(ctx.shape(blobPts(ctx, ctx.rng("core"), 0, cy, Rg * 0.62, Rg * 0.62, 10, 1.2), pal.glowCore, { stroke: "none" }));
  const n = 6 + 2 * Math.round(((t.countF - 3) / 11) * 4);
  const rayLen = Rg * lerp(0.4, 1.0, t.len);
  const bw = lerp(1.2, 6, t.spike);
  for (let i = 0; i < n; i++) {
    const rng = ctx.rng("ray" + i);
    const a = (i / n) * Math.PI * 2 + 0.1 + ((t.countF - 3) / 11) * 0.3 + rng.jit(0.05 + 0.1 * t.asym);
    const long = i % 2 === 0;
    const L = rayLen * (long ? 1 : 0.55) * (1 + rng.jit(0.1));
    const r0 = Rg * 1.1;
    const dx = Math.sin(a);
    const dy = -Math.cos(a);
    const px = -dy;
    const py = dx;
    const tri: Pt[] = [
      [dx * r0 + px * bw, cy + dy * r0 + py * bw],
      [dx * (r0 + L), cy + dy * (r0 + L)],
      [dx * r0 - px * bw, cy + dy * r0 - py * bw],
    ];
    out.push(ctx.shape(tri, pal.ray, { poly: true, w: ctx.sw * 0.55 }));
  }
  // four-point sparkles
  const ns = 2 + Math.round(t.accent * 2);
  for (let i = 0; i < ns; i++) {
    const rng = ctx.rng("sp" + i);
    const a = rng.next() * Math.PI * 2;
    const rr = Rg * (1.7 + 0.5 * rng.next()) + rayLen * 0.6;
    const r = 5 + 5 * rng.next() + 3 * t.accent;
    out.push(ctx.shape(star(Math.sin(a) * rr, cy - Math.cos(a) * rr, r), pal.accent2, { poly: true, w: ctx.sw * 0.6 }));
  }
  return out;
}

function bulb(ctx: Ctx, t: Traits, pal: SeedPal, rb: number): ReactNode[] {
  const out: ReactNode[] = [];
  const cy = -rb * 1.7;
  const metal = col([30, 10, 62]);
  // neck/base
  const nk: Pt[] = [[-rb * 0.5, cy + rb * 0.55], [-rb * 0.42, cy + rb * 1.45], [rb * 0.42, cy + rb * 1.45], [rb * 0.5, cy + rb * 0.55]];
  out.push(ctx.shape(nk, metal, { poly: true }));
  for (const k of [0.8, 1.1]) out.push(ctx.line([[-rb * 0.46, cy + rb * k], [rb * 0.46, cy + rb * k]], col([30, 10, 40]), ctx.sw * 0.45, { poly: true }));
  // glass
  out.push(ctx.shape(blobPts(ctx, ctx.rng("glass"), 0, cy, rb, rb * lerp(1.0, 1.22, t.round), 11), pal.centreLight));
  // filament zigzag
  const fz: Pt[] = [[-rb * 0.3, cy + rb * 0.6], [-rb * 0.3, cy - rb * 0.1], [-rb * 0.12, cy + rb * 0.2], [0, cy - rb * 0.2], [rb * 0.12, cy + rb * 0.2], [rb * 0.3, cy - rb * 0.1], [rb * 0.3, cy + rb * 0.6]];
  out.push(ctx.line(fz, pal.ray, ctx.sw * 0.5, { poly: true }));
  out.push(ctx.line([[-rb * 0.6, cy - rb * 0.1], [-rb * 0.45, cy - rb * 0.55], [-rb * 0.1, cy - rb * 0.72]], "#ffffff", Math.max(2, rb * 0.16)));
  return out;
}

function body(ctx: Ctx, t: Traits, pal: SeedPal, arch: number, rs: number): ReactNode[] {
  const out: ReactNode[] = [];
  const rng = ctx.rng("body");
  let cx = 0;
  let cy = -rs;
  let rx = rs;
  let ry = rs * lerp(0.88, 1.08, t.round);
  if (arch === 1) {
    rx = rs * lerp(1.15, 1.4, t.wid);
    ry = rs * 0.82;
    cy = -ry;
  } else if (arch === 2) {
    rx = rs * 0.85;
    ry = rs * 1.1;
    cy = -ry;
  }
  const unit = (u: number, v: number): Pt => [cx + u * rx, cy + v * ry];

  // outline
  const n = 12;
  const outline: Pt[] = [];
  const sharp = new Set<number>();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    let u = Math.cos(a);
    let v = Math.sin(a);
    if (arch === 2) {
      // acorn nut: widest in the upper third, a point at the bottom
      if (v > 0) {
        u *= 1 - 0.55 * Math.pow(v, 2.2);
        v *= 1.05;
      }
      if (i === n / 2) sharp.add(i);
    }
    if (arch === 1 && i === 0) v += 0.45; // kidney dent
    if (arch === 0 && t.spike > 0.6) v *= 1 + 0.08 * (i % 2 ? 1 : -1);
    const j = 1 + rng.jit(0.025 * ctx.wob);
    const p = unit(u * j, v * j);
    outline.push(p);
  }
  const lit = outline.map((p): Pt => [cx + (p[0] - cx) * 0.84 - rx * 0.06, cy + (p[1] - cy) * 0.84 - ry * 0.07]);
  out.push(ctx.shape(jitterPts(outline, rng, 0, sharp), pal.petalDark, { sharp }));
  out.push(ctx.shape(lit, pal.petal, { sharp, stroke: "none" }));

  // coat pattern (genome[15])
  const lw = ctx.sw * 0.5;
  switch (t.accentStyle) {
    case 1: {
      const m = 2 + Math.round(t.accent * 2);
      for (let i = 0; i < m; i++) {
        const u = (i / (m - 1 || 1) - 0.5) * 1.1;
        const line: Pt[] = [unit(u * 0.5, -0.8), unit(u * 1.1, 0), unit(u * 0.5, 0.8)];
        out.push(ctx.line(line, pal.accent, lw));
      }
      break;
    }
    case 2: {
      const m = 5 + Math.round(t.accent * 6);
      for (let i = 0; i < m; i++) {
        const r2 = ctx.rng("sk" + i);
        const a = r2.next() * Math.PI * 2;
        const rr = Math.sqrt(r2.next()) * 0.7;
        const p = unit(Math.cos(a) * rr, Math.sin(a) * rr);
        out.push(ctx.dot(p[0], p[1], 1.4 + r2.next() * 1.6 + t.accent, pal.accent, 0));
      }
      break;
    }
    case 3: {
      const turns = lerp(1.2, 2.4, t.accent);
      const sp: Pt[] = [];
      for (let i = 0; i <= 16; i++) {
        const u = i / 16;
        const a = u * turns * Math.PI * 2;
        sp.push(unit(Math.cos(a) * 0.62 * u, Math.sin(a) * 0.62 * u));
      }
      out.push(ctx.line(sp, pal.accent, lw));
      break;
    }
    default: {
      const l: Pt[] = [unit(-0.6, -0.1), unit(-0.5, -0.5), unit(-0.15, -0.65)];
      out.push(ctx.line(l, pal.petalLight, Math.max(2.4, rs * (0.1 + t.accent * 0.12))));
    }
  }
  // acorn cap
  if (arch === 2) {
    const capH = ry * 0.62;
    const base = cy - ry * 0.3;
    const capPts: Pt[] = [[cx - rx * 1.06, base]];
    const sharpC = new Set<number>([0]);
    for (let i = 1; i < 7; i++) {
      const a = Math.PI + (i / 7) * Math.PI;
      capPts.push([cx + Math.cos(a) * rx * 1.06, base - Math.sin(-a) * capH * 0 + Math.sin(a) * capH]);
    }
    sharpC.add(capPts.length);
    capPts.push([cx + rx * 1.06, base]);
    capPts.push([cx, base + 4 + t.spike * 4]);
    out.push(ctx.shape(capPts, pal.accent, { sharp: sharpC }));
    const top = base;
    for (let i = 0; i < 3; i++) out.push(ctx.line([[cx - rx * 0.8 + i * rx * 0.55, top - capH * 0.05], [cx - rx * 0.6 + i * rx * 0.55, top + capH * 0.05]], pal.petalDark, lw, { poly: true }));
  }
  return out;
}
