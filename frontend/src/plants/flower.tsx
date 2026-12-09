// Flowers: five archetypes (daisy, tulip cup, lotus/layered, pom-pom, bell) chosen from the genome.
// Local head coordinates: origin = stem tip, up = -y.

import type { ReactNode } from "react";
import { Ctx, drawStem, makeStem, rotPt, jitterPts, type Pt, type Stem } from "./draw";
import { archetypeOf, clamp, lerp, smoothstep, type Traits } from "./genome";
import { flowerPalette, type Palette } from "./palette";
import { blobPts, drawCentre, drawLeaves, drawPetal, xfAt } from "./parts";

function flowerStem(t: Traits, arch: number): Stem {
  const H = t.stemH;
  const N = 10;
  const dir = t.lean >= 0 ? 1 : -1;
  if (arch === 4) {
    // bell: straight-ish stem with an arching hook; bells hang along the arch
    const ra = H * lerp(0.2, 0.3, t.len);
    const straight = H - ra;
    const pts: Pt[] = [];
    const nS = 6;
    for (let i = 0; i <= nS; i++) {
      const f = i / nS;
      pts.push([t.curve * H * 0.1 * Math.sin(Math.PI * f) + dir * 0.0, -straight * f]);
    }
    const sx = pts[nS][0];
    const sy = pts[nS][1];
    const th = 150 + t.droop * 25;
    const nA = 8;
    for (let i = 1; i <= nA; i++) {
      const a = (i / nA) * th;
      const ar = (a * Math.PI) / 180;
      pts.push([sx + dir * (ra - ra * Math.cos(ar)), sy - ra * Math.sin(ar)]);
    }
    return makeStem(pts);
  }
  const pts: Pt[] = [];
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    pts.push([t.lean * H * 0.28 * f * f + t.curve * H * 0.2 * Math.sin(Math.PI * f) + t.curve * H * 0.05 * Math.sin(2 * Math.PI * f), -H * f * (1 - 0.06 * Math.abs(t.curve))]);
  }
  return makeStem(pts);
}

export function drawFlower(ctx: Ctx, t: Traits, genome: number[]): ReactNode {
  const arch = archetypeOf("flower", genome);
  const pal = flowerPalette(t);
  const stem = flowerStem(t, arch);
  const tip = stem.at(1);
  const stemW = lerp(5, 8, t.wid * 0.5 + t.len * 0.5);

  const parts: ReactNode[] = [];
  parts.push(ctx.stemGroup(drawStem(ctx, stem, stemW, pal.stem)));
  parts.push(
    ...drawLeaves(ctx, t, stem, {
      base: 36,
      ratio: lerp(0.3, 0.5, t.wid),
      serrate: t.spike * 0.34,
      teeth: 3,
      droopDeg: t.droop * 28,
      spread: 52,
      from: 0.12,
      to: arch === 4 ? 0.45 : 0.62,
      fill: pal.leaf,
      vein: pal.leafDark,
    }),
  );

  const tiltK = arch === 1 || arch === 2 ? 0.3 : 0.7;
  const tilt = clamp(tip.ang * tiltK + t.lean * (arch === 1 || arch === 2 ? 4 : 12), -40, 40);
  if (arch === 4) {
    parts.push(...bellHeads(ctx, t, pal, stem));
  } else {
    const t0 = 0.55;
    parts.push(
      ctx.stage("bloom", tip.x, tip.y, t0, 0.45, tilt, () => {
        switch (arch) {
          case 0:
            return daisy(ctx, t, pal);
          case 1:
            return tulip(ctx, t, pal);
          case 2:
            return lotus(ctx, t, pal);
          default:
            return pompom(ctx, t, pal);
        }
      }),
    );
  }
  return parts;
}

// -------------------------------------------------------------------------------------------
// Daisy: radial petals, optional second/third rings, styled centre.
// -------------------------------------------------------------------------------------------
function daisy(ctx: Ctx, t: Traits, pal: Palette): ReactNode[] {
  const out: ReactNode[] = [];
  const cr = lerp(8, 17, t.centre);
  const Lp = lerp(18, 44, t.len);
  const r0 = cr * 0.55;
  const n = t.count;
  const step = 360 / n;
  const chord = ((step * Math.PI) / 180) * (r0 + Lp * 0.45);
  const Wp = Math.max(7, chord * lerp(0.8, 1.6, t.wid));
  const rot0 = (t.countF - t.count) * step * 0.5;
  for (let j = 0; j < t.layers; j++) {
    const sc = 1 - j * (0.2 + 0.14 * t.ruffle);
    const fill = j % 2 === 0 ? pal.petal : pal.petalLight;
    for (let i = 0; i < n; i++) {
      const rng = ctx.rng(`dp${j}_${i}`);
      const ang = i * step + (j * step) / 2 + rot0 + rng.jit(t.asym * 7);
      const len = Lp * sc * (1 + rng.jit(0.05 + 0.18 * t.asym));
      const xf = (p: Pt): Pt => rotPt([p[0], p[1] - r0], ang);
      out.push(...drawPetal(ctx, t, pal, { label: `dpe${j}_${i}`, len, wid: Wp * sc, bend: rng.jit(ctx.wob * 0.8), xf, fill, decor: j === 0 }));
    }
  }
  out.push(...drawCentre(ctx, t, pal, 0, 0, cr));
  return out;
}

// -------------------------------------------------------------------------------------------
// Tulip: cup of overlapping upright petals seen from the side, green calyx, peeking stamens.
// -------------------------------------------------------------------------------------------
function tulip(ctx: Ctx, t: Traits, pal: Palette): ReactNode[] {
  const out: ReactNode[] = [];
  const nSide = clamp(Math.round(1 + ((t.countF - 3) / 11) * 2.4), 1, 3);
  const H = lerp(54, 84, t.len);
  const W = lerp(34, 56, t.wid);
  const spread = lerp(7, 17, (t.countF - 3) / 11) + t.ruffle * 7;
  const bendIn = lerp(4, 12, t.round);

  // stamens behind the petals
  const stamens = 2 + Math.round(t.centre * 3);
  for (let i = 0; i < stamens; i++) {
    const a = (i / (stamens - 1 || 1) - 0.5) * 36;
    const p = rotPt([0, -H * (0.95 + t.centre * 0.25)], a);
    out.push(ctx.line([[0, -H * 0.3], [p[0] * 0.6, p[1] * 0.7], p], pal.centreDark, ctx.sw * 0.6));
    out.push(ctx.dot(p[0], p[1], lerp(2.5, 5, t.centre), pal.centre, ctx.sw * 0.7));
  }
  // second, shorter back layer
  if (t.layers > 1) {
    for (const s of [-1, 1]) {
      const rng = ctx.rng("tb" + s);
      out.push(...drawPetal(ctx, t, pal, { label: "tback" + s, len: H * 0.92, wid: W * 0.9, bend: -s * bendIn * 0.4, xf: xfAt(s * (spread * (nSide + 1.3)) + rng.jit(4)), fill: pal.petalDark, decor: false }));
    }
  }
  // centre petal (back), then side pairs from the outermost inwards
  out.push(...drawPetal(ctx, t, pal, { label: "tc", len: H, wid: W, bend: ctx.rng("tcb").jit(2 + t.asym * 5), xf: xfAt(0), fill: t.layers > 2 ? pal.petalDark : pal.petal }));
  for (let k = nSide; k >= 1; k--) {
    for (const s of [-1, 1]) {
      const rng = ctx.rng(`ts${k}${s}`);
      const fill = k % 2 === 1 ? pal.petal : pal.petalLight;
      out.push(
        ...drawPetal(ctx, t, pal, {
          label: `tp${k}${s}`,
          len: H * (1 - 0.07 * (k - 1)) * (1 + rng.jit(0.04 + 0.12 * t.asym)),
          wid: W * (1 - 0.06 * (k - 1)),
          bend: -s * bendIn,
          xf: xfAt(s * spread * k + rng.jit(2 + 6 * t.asym)),
          fill,
        }),
      );
    }
  }
  // calyx
  for (const a of [-42, 0, 42]) {
    out.push(...drawPetal(ctx, t, pal, { label: "cx" + a, len: H * 0.24, wid: W * 0.4, xf: xfAt(a, 0, 3), fill: pal.leaf, decor: false, wobMul: 0.5 }));
  }
  return out;
}

// -------------------------------------------------------------------------------------------
// Lotus: open fan of pointy petals in 2-4 tiers, golden seedpod in the middle.
// -------------------------------------------------------------------------------------------
function lotus(ctx: Ctx, t: Traits, pal: Palette): ReactNode[] {
  const out: ReactNode[] = [];
  const tiers = 1 + t.layers; // 2..4
  const per = clamp(Math.round(t.countF / 2 + 1), 3, 7);
  const H = lerp(50, 80, t.len);
  const W = lerp(26, 44, t.wid);
  const maxSpread = lerp(50, 80, t.ruffle * 0.5 + t.lean * 0.1 + 0.5);
  for (let j = 0; j < tiers; j++) {
    const u = j / (tiers - 1); // 0 outer .. 1 inner
    const sp = maxSpread * (1 - 0.65 * u);
    const len = H * (1 - 0.3 * u);
    const fill = j % 2 === 0 ? pal.petalDark : pal.petal;
    const fillF = u > 0.85 ? pal.petalLight : fill;
    for (let i = 0; i < per; i++) {
      const rng = ctx.rng(`lt${j}_${i}`);
      const f = per === 1 ? 0 : i / (per - 1) - 0.5; // -0.5..0.5
      const ang = f * 2 * sp + (j % 2) * (sp / per) * 0.5 + rng.jit(t.asym * 5);
      out.push(
        ...drawPetal(ctx, t, pal, {
          label: `lp${j}_${i}`,
          len: len * (1 + rng.jit(0.04 + 0.12 * t.asym)),
          wid: W * (1 - 0.2 * u) * lerp(1.05, 0.8, (t.countF - 3) / 11),
          bend: -Math.sign(ang) * 5 * u,
          xf: xfAt(ang, 0, 0),
          fill: fillF,
          decor: j >= tiers - 2,
        }),
      );
    }
  }
  // golden pod / stamens
  const cr = lerp(5, 11, t.centre);
  out.push(ctx.shape(blobPts(ctx, ctx.rng("lpod"), 0, -cr * 0.4, cr * 1.1, cr * 0.8, 8), pal.centre));
  out.push(...drawCentre(ctx, t, pal, 0, -cr * 0.35, cr * 0.7, "lc").slice(1));
  // calyx
  for (const a of [-50, 50]) out.push(...drawPetal(ctx, t, pal, { label: "lcx" + a, len: H * 0.3, wid: W * 0.5, xf: xfAt(a, 0, 3), fill: pal.leaf, decor: false, wobMul: 0.5 }));
  return out;
}

// -------------------------------------------------------------------------------------------
// Pom-pom: a ball made of overlapping puffs (phyllotaxis), starburst edges with spikiness.
// -------------------------------------------------------------------------------------------
function pompom(ctx: Ctx, t: Traits, pal: Palette): ReactNode[] {
  const out: ReactNode[] = [];
  const R = lerp(28, 46, t.len);
  const N = Math.round(lerp(10, 30, (t.countF - 3) / 11));
  const rho = lerp(8, 13, t.wid) * (R / 32);
  const cy = -R * 0.6;
  const elong = lerp(1.3, 0.85, t.round);
  // back ring
  const nb = 6 + t.layers * 2;
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * Math.PI * 2 + 0.3;
    const rr = R * (0.9 + 0.1 * t.ruffle);
    const x = Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr * 0.95;
    out.push(puff(ctx, t, `pb${i}`, x, y, rho * (1.15 + 0.3 * t.ruffle), 1, a, pal.petalDark));
  }
  for (let i = 0; i < N; i++) {
    const u = i / N;
    const r = R * Math.sqrt(1 - u) * 0.92;
    const a = i * 2.39996 + 0.5;
    const x = Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 0.95;
    let fill: string;
    switch (t.accentStyle) {
      case 1:
        fill = i % 3 === 0 ? pal.petalLight : pal.petal;
        break;
      case 2:
        fill = i % 2 === 0 ? pal.petal : pal.petalLight;
        break;
      case 3:
        fill = u < 0.35 ? pal.petalDark : u > 0.8 ? pal.petalLight : pal.petal;
        break;
      default:
        fill = u < 0.5 ? pal.petal : pal.petalLight;
    }
    out.push(puff(ctx, t, `pp${i}`, x, y, rho * (1 - 0.3 * u), elong, a, fill));
  }
  const cr = lerp(3, 8, t.centre);
  out.push(...drawCentre(ctx, t, pal, 0, cy, cr, "pc"));
  return out;
}

function puff(ctx: Ctx, t: Traits, label: string, x: number, y: number, r: number, elong: number, ang: number, fill: string): ReactNode {
  const rng = ctx.rng(label);
  const m = 8;
  const sharp = new Set<number>();
  const pts: Pt[] = [];
  const ph = ang;
  for (let i = 0; i < m; i++) {
    const a = (i / m) * Math.PI * 2;
    const spiky = t.spike > 0.35 && i % 2 === 0;
    const k = spiky ? 1 + t.spike * 0.55 : 1 - t.spike * 0.1;
    if (spiky) sharp.add(i);
    const rx = r * elong * k * (1 + rng.jit(0.05 * ctx.wob));
    const ry = r * k * (1 + rng.jit(0.05 * ctx.wob));
    const q = rotPt([Math.cos(a) * rx, Math.sin(a) * ry], (ph * 180) / Math.PI);
    pts.push([x + q[0], y + q[1]]);
  }
  return ctx.shape(pts, fill, { sharp, poly: t.spike > 0.7 });
}

// -------------------------------------------------------------------------------------------
// Bell: hanging bells with scalloped rim and a clapper along an arching stem.
// -------------------------------------------------------------------------------------------
function bellHeads(ctx: Ctx, t: Traits, pal: Palette, stem: Stem): ReactNode[] {
  const out: ReactNode[] = [];
  const nb = t.layers; // 1..3
  const fracs = nb === 1 ? [1] : nb === 2 ? [0.55, 1] : [0.3, 0.65, 1];
  for (let b = 0; b < nb; b++) {
    const fr = fracs[b];
    // arch fraction f along whole stem: stem has 6 straight segments + 8 arc segments
    const f = (6 + fr * 8) / 14;
    const at = stem.at(f);
    const size = 1 - 0.2 * (nb - 1 - b);
    const t0 = 0.5 + b * 0.04;
    out.push(ctx.stage("bloom", at.x, at.y, t0, 0.4, 0, () => bell(ctx, t, pal, size, b)));
  }
  return out;
}

function bell(ctx: Ctx, t: Traits, pal: Palette, size: number, b: number): ReactNode[] {
  const out: ReactNode[] = [];
  const Hb = lerp(38, 62, t.len) * size;
  const Wm = lerp(34, 58, t.wid) * size;
  const ped = 9 * size;
  const rng = ctx.rng("bell" + b);
  const flare = 0.34 * (1 - 0.6 * t.round) + 0.12 * ((t.countF - 3) / 11);
  const right: Pt[] = [];
  const left: Pt[] = [];
  const rows = 8;
  const bellR = (u: number) => 0.05 + 0.88 * Math.pow(Math.sin(Math.min(1, u / 0.62) * Math.PI * 0.5), 0.6) + flare * smoothstep(0.72, 1, u);
  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    const r = ((Wm / 2) * bellR(u)) / (0.92 + flare) * (1 + rng.jit(0.03 * ctx.wob));
    const y = ped + Hb * u;
    right.push([r, y]);
    left.push([-r, y]);
  }
  // scalloped rim: lobes = petal count (3..9)
  const lobes = clamp(Math.round(t.count / 2), 3, 5);
  const rimR = right[rows][0];
  const outline: Pt[] = [[0, ped - 2]];
  const sharp = new Set<number>([0]);
  for (let i = 1; i <= rows; i++) outline.push(right[i]);
  for (let i = 0; i < lobes; i++) {
    const x0 = rimR - (i / lobes) * rimR * 2;
    const x1 = rimR - ((i + 1) / lobes) * rimR * 2;
    outline.push([(x0 + x1) / 2, ped + Hb + 5 + t.ruffle * 6]);
    if (i < lobes - 1) {
      if (t.spike > 0.6) sharp.add(outline.length);
      outline.push([x1, ped + Hb - 2 - t.spike * 3]);
    }
  }
  for (let i = rows; i >= 1; i--) outline.push(left[i]);
  const jp = jitterPts(outline, rng, ctx.wob * 0.4, sharp);
  // pedicel from stem
  out.push(ctx.line([[0, 0], [0, ped * 0.6], [0, ped]], pal.stem, 4.5));
  // clapper
  out.push(ctx.line([[0, ped + Hb * 0.6], [0, ped + Hb + 9 + t.centre * 6]], pal.centreDark, ctx.sw * 0.6));
  out.push(ctx.dot(0, ped + Hb + 9 + t.centre * 6, lerp(2.5, 5.5, t.centre), pal.centre, ctx.sw * 0.7));
  out.push(ctx.shape(jp, b % 2 === 0 ? pal.petal : pal.petalLight, { sharp }));
  // accents
  const lw = ctx.sw * 0.42;
  switch (t.accentStyle) {
    case 1: {
      const n = 3 + Math.floor(t.accent * 8) % 4;
      for (let i = 0; i < n; i++) {
        const y = ped + Hb * (0.35 + 0.5 * ((i + 0.5) / n));
        const x = (((i % 3) - 1) * Wm * 0.2) * (0.5 + 0.5 * ((y - ped) / Hb));
        out.push(ctx.dot(x, y, Math.max(1.4, Wm * (0.03 + t.accent * 0.04)), pal.accent, 0));
      }
      break;
    }
    case 2: {
      for (const s of [-0.28, 0, 0.28]) out.push(ctx.line([[s * Wm * 0.2, ped + 3], [s * Wm * 0.5, ped + Hb * 0.55], [s * Wm * 0.75, ped + Hb * 0.92]], pal.petalVein, lw));
      break;
    }
    case 3: {
      const y = ped + Hb * lerp(0.62, 0.8, t.accent);
      const w = ((Wm / 2) * bellR((y - ped) / Hb)) / (0.92 + flare);
      out.push(ctx.line([[-w, y], [0, y + 4], [w, y]], pal.petalDark, ctx.sw * 0.9));
      break;
    }
    default:
      out.push(ctx.line([[-Wm * 0.2, ped + Hb * 0.3], [-Wm * 0.26, ped + Hb * 0.6]], pal.petalLight, Math.max(2, Wm * 0.07)));
  }
  return out;
}
