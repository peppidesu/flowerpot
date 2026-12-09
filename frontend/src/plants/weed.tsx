// Weeds: scraggly, spiky, droopy, murky. Five archetypes:
// dandelion puff, thistle, nettle clump, crabgrass blades, thorny bramble with berries.

import type { ReactNode } from "react";
import { Ctx, drawStem, makeStem, rotPt, thornPts, jitterPts, petalGeom, type Pt, type Stem } from "./draw";
import { archetypeOf, clamp, lerp, type Traits } from "./genome";
import { weedPalette, type Palette } from "./palette";
import { blobPts, drawLeaves, drawPetal, xfAt } from "./parts";

function weedStem(t: Traits, H: number, hook = 1): Stem {
  const N = 10;
  const pts: Pt[] = [];
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const x = t.lean * H * 0.34 * f * f * hook + t.curve * H * 0.24 * Math.sin(Math.PI * f) + t.curve * H * 0.07 * Math.sin(3 * Math.PI * f);
    const y = -H * f + t.droop * 0.4 * H * Math.pow(f, 2.6) * hook;
    pts.push([x, y]);
  }
  return makeStem(pts);
}

export function drawWeed(ctx: Ctx, t: Traits): ReactNode {
  const arch = archetypeOf("weed", t.g);
  const pal = weedPalette(t);
  switch (arch) {
    case 0:
      return dandelion(ctx, t, pal);
    case 1:
      return thistle(ctx, t, pal);
    case 2:
      return nettle(ctx, t, pal);
    case 3:
      return crabgrass(ctx, t, pal);
    default:
      return bramble(ctx, t, pal);
  }
}

/** Thorns along a stem (genome[15] controls how many). */
function stemThorns(ctx: Ctx, t: Traits, stem: Stem, pal: Palette, from = 0.15, to = 0.95, label = "th"): ReactNode[] {
  const out: ReactNode[] = [];
  const n = 2 + Math.round(t.accent * 7);
  for (let i = 0; i < n; i++) {
    const rng = ctx.rng(label + i);
    const f = lerp(from, to, (i + 0.5) / n) + rng.jit(0.02);
    const at = stem.at(f);
    const side = i % 2 === 0 ? 1 : -1;
    const len = lerp(9, 17, t.spike) * (0.8 + rng.next() * 0.4);
    const tp = thornPts(0, 0, side * 70 - 0, len, 8);
    const t0 = Math.min(0.5, (at.y / stem.at(1).y) * 0.4);
    out.push(
      ctx.stage("leaf", at.x, at.y, t0, 0.25, at.ang + (side > 0 ? 0 : 0), () => [ctx.shape(tp, pal.accent2, { poly: true })]),
    );
  }
  return out;
}

// -------------------------------------------------------------------------------------------
// Dandelion puff
// -------------------------------------------------------------------------------------------
function dandelion(ctx: Ctx, t: Traits, pal: Palette): ReactNode {
  const stem = weedStem(t, t.stemH * 0.95);
  const tip = stem.at(1);
  const parts: ReactNode[] = [ctx.stemGroup(drawStem(ctx, stem, lerp(3.2, 5, t.wid), pal.stem, "stem", 0.9))];
  // basal rosette of jagged leaves
  parts.push(
    ...drawLeaves(ctx, t, stem, {
      base: 46,
      ratio: lerp(0.26, 0.4, t.wid),
      serrate: 0.55 + 0.45 * t.spike,
      teeth: 4,
      droopDeg: 35 + t.droop * 50,
      spread: 62,
      from: 0.02,
      to: 0.1,
      bendBias: 0.1,
      fill: pal.leaf,
      vein: pal.leafDark,
    }),
  );
  const tilt = clamp(tip.ang * 0.8 + t.lean * t.droop * 40, -60, 60);
  parts.push(
    ctx.stage("bloom", tip.x, tip.y, 0.55, 0.45, tilt, () => {
      const out: ReactNode[] = [];
      const R = lerp(17, 34, t.len);
      const cr = lerp(3.5, 8, t.centre);
      const n = 9 + Math.round(((t.countF - 3) / 11) * 17);
      const gapDir = ctx.rng("gapdir").next() * 360;
      const gap = t.asym * 110;
      const ball = blobPts(ctx, ctx.rng("ball"), 0, -R, R * 0.85, R * 0.85, 11, 1.4);
      out.push(ctx.shape(ball, pal.accent2, { stroke: "none" }));
      const tuft = Math.max(1.4, lerp(1.4, 3.2, t.accent));
      for (let i = 0; i < n; i++) {
        const rng = ctx.rng("sp" + i);
        const ang = (i / n) * 360 + rng.jit(5);
        let d = Math.abs(((ang - gapDir + 540) % 360) - 180);
        d = 180 - d; // angular distance to the gap centre
        if (d < gap / 2) continue;
        const L = R * (0.85 + rng.next() * 0.3);
        const p0 = rotPt([0, -L * 0.18], ang);
        const p1 = rotPt([0, -L], ang);
        out.push(ctx.line([[p0[0], p0[1] - R], [p1[0], p1[1] - R]], pal.petalVein, ctx.sw * 0.4, { poly: true, track: true }));
        const style = t.accentStyle;
        if (style === 1) {
          // little forked tuft
          const a = rotPt([-tuft, -tuft * 1.5], ang);
          const b = rotPt([tuft, -tuft * 1.5], ang);
          out.push(ctx.line([[p1[0] + a[0], p1[1] + a[1] - R], [p1[0], p1[1] - R], [p1[0] + b[0], p1[1] + b[1] - R]], pal.petalVein, ctx.sw * 0.4, { poly: true, track: true }));
        } else if (style === 3) {
          out.push(ctx.shape([[p1[0] - tuft * 0.8, p1[1] - R], [p1[0], p1[1] - R - tuft], [p1[0] + tuft * 0.8, p1[1] - R], [p1[0], p1[1] - R + tuft]], pal.petalLight, { poly: true, w: ctx.sw * 0.35 }));
        } else {
          out.push(ctx.dot(p1[0], p1[1] - R, style === 2 ? tuft * 1.2 : tuft, style === 2 ? pal.petalLight : pal.accent2, ctx.sw * 0.4));
        }
      }
      // seed bulb in the middle
      out.push(ctx.shape(blobPts(ctx, ctx.rng("bulb"), 0, -R, cr, cr, 8), pal.centreDark));
      out.push(ctx.dot(-cr * 0.25, -R - cr * 0.25, cr * 0.28, pal.centreLight, 0));
      return out;
    }),
  );
  return parts;
}

// -------------------------------------------------------------------------------------------
// Thistle: spiky bract bulb with a crown of purple spikes, thorny stem, big spiny leaves.
// -------------------------------------------------------------------------------------------
function thistle(ctx: Ctx, t: Traits, pal: Palette): ReactNode {
  const stem = weedStem(t, t.stemH, 0.7);
  const tip = stem.at(1);
  const parts: ReactNode[] = [ctx.stemGroup(drawStem(ctx, stem, lerp(4.5, 7, t.wid), pal.stem, "stem", 0.8))];
  parts.push(...stemThorns(ctx, t, stem, pal));
  parts.push(
    ...drawLeaves(ctx, t, stem, {
      base: 42,
      ratio: lerp(0.3, 0.46, t.wid),
      serrate: 0.8 + 0.2 * t.spike,
      teeth: 5,
      droopDeg: t.droop * 55,
      spread: 55,
      from: 0.1,
      to: 0.72,
      fill: pal.leaf,
      vein: pal.leafDark,
    }),
  );
  const tilt = clamp(tip.ang * 0.8 + t.lean * t.droop * 30, -45, 45);
  parts.push(
    ctx.stage("bloom", tip.x, tip.y, 0.55, 0.45, tilt, () => {
      const out: ReactNode[] = [];
      const cr = lerp(10, 19, t.centre);
      const spikes = clamp(Math.round(t.countF / 2) + 2, 4, 9);
      const L = lerp(24, 46, t.len);
      const fan = lerp(34, 74, t.spike) + ((t.countF - 3) / 11) * 12;
      const cy = -cr * 1.1;
      // crown spikes radiate from the bulb (behind it)
      for (let i = 0; i < spikes; i++) {
        const rng = ctx.rng("cr" + i);
        const u = i / (spikes - 1) - 0.5;
        const ang = u * 2 * fan + rng.jit(3 + 8 * t.asym);
        const len = L * (1 - 0.3 * Math.abs(u) * 2) * (1 + rng.jit(0.1));
        const xf = (p: Pt): Pt => {
          const q = rotPt([p[0], p[1] - cr * 0.8], ang);
          return [q[0], q[1] + cy];
        };
        const geom = petalGeom(len, lerp(6, 10, t.wid), 0.05, t.spike);
        const jp = jitterPts(geom.pts, rng, ctx.wob * 0.4, geom.sharp);
        out.push(ctx.shape(jp.map(xf), i % 2 ? pal.petalLight : pal.petal, { sharp: geom.sharp }));
      }
      // bulb: egg with scale chevrons
      const ry = cr * 1.15;
      out.push(ctx.shape(blobPts(ctx, ctx.rng("egg"), 0, cy, cr * 0.95, ry, 10), pal.leaf));
      for (let r = 0; r < 3; r++) {
        const y = cy - ry * 0.35 + r * ry * 0.45;
        const k = Math.sqrt(Math.max(0.05, 1 - Math.pow((y - cy) / ry, 2)));
        const w = cr * 0.9 * k;
        out.push(ctx.line([[-w, y - 2], [0, y + cr * 0.3], [w, y - 2]], pal.leafDark, ctx.sw * 0.42));
      }
      // little spiny bract tips on the bulb's lower edge
      const nt = 2 + Math.round(t.accent * 3);
      for (let i = 0; i < nt; i++) {
        const side = i % 2 ? 1 : -1;
        const y = cy + ry * (0.2 + 0.2 * Math.floor(i / 2));
        const x = side * cr * 0.9 * Math.sqrt(Math.max(0.1, 1 - Math.pow((y - cy) / ry, 2)));
        out.push(ctx.shape(thornPts(x, y, side * 80, 6 + 6 * t.spike, 5), pal.leafLight, { poly: true }));
      }
      return out;
    }),
  );
  return parts;
}

// -------------------------------------------------------------------------------------------
// Nettle clump: several stems, broad drooping serrated leaves, dangling catkins.
// -------------------------------------------------------------------------------------------
function nettle(ctx: Ctx, t: Traits, pal: Palette): ReactNode {
  const parts: ReactNode[] = [];
  const nExtra = 1 + Math.round(t.centre * 1.2 + ((t.countF - 3) / 11) * 1.2); // 1..3 extra stems
  const stems: { stem: Stem; w: number; label: string; k: number }[] = [];
  const main = weedStem(t, t.stemH * 0.9, 0.8);
  stems.push({ stem: main, w: lerp(4, 6, t.wid), label: "stem", k: 0 });
  for (let i = 0; i < nExtra; i++) {
    const rng = ctx.rng("ex" + i);
    const side = i % 2 === 0 ? -1 : 1;
    const H = t.stemH * (0.5 + 0.3 * rng.next());
    const N = 8;
    const pts: Pt[] = [];
    const off = side * (10 + i * 9 + t.len * 12) * (0.8 + 0.4 * ((t.countF - 3) / 11));
    for (let j = 0; j <= N; j++) {
      const f = j / N;
      pts.push([off * f * 1.3 + side * H * 0.12 * Math.sin(Math.PI * f) * (0.5 + t.droop) , -H * f + t.droop * 0.3 * H * f * f * f]);
    }
    stems.push({ stem: makeStem(pts), w: lerp(3.2, 4.8, t.wid), label: "ex" + i, k: i + 1 });
  }
  const stemEls: ReactNode[] = [];
  for (const s of stems) stemEls.push(...drawStem(ctx, s.stem, s.w, pal.stem, s.label, 0.9));
  parts.push(ctx.stemGroup(stemEls));
  for (const s of stems) {
    const tt: Traits = s.k === 0 ? t : { ...t, leaves: Math.max(1, t.leaves - 0.8) };
    parts.push(
      ...drawLeaves(ctx, tt, s.stem, {
        base: 40,
        ratio: lerp(0.5, 0.8, t.wid),
        serrate: 0.75 + 0.25 * t.spike,
        teeth: 3 + Math.floor(t.countF / 3),
        droopDeg: 15 + t.droop * 55,
        spread: 58,
        from: 0.18,
        to: 0.82,
        bendBias: 0.05,
        fill: s.k % 2 ? pal.leafLight : pal.leaf,
        vein: pal.leafDark,
        label: "nl" + s.k,
      }),
    );
  }
  // dangling catkins at the tips
  for (const s of stems) {
    const tip = s.stem.at(1);
    parts.push(
      ctx.stage("bloom", tip.x, tip.y, 0.55 + s.k * 0.03, 0.36, 0, () => {
        const out: ReactNode[] = [];
        const m = 3 + Math.round(t.accent * 3);
        const len = lerp(12, 26, t.len);
        for (let i = 0; i < 2; i++) {
          const rng = ctx.rng(`ck${s.k}${i}`);
          const side = i === 0 ? -1 : 1;
          const line: Pt[] = [[0, 0], [side * 7, 3 + rng.jit(2)], [side * 9, 10 + len * 0.5], [side * 8 + rng.jit(2), 6 + len]];
          out.push(ctx.line(line, pal.leafDark, 2.2, { track: true }));
          for (let j = 0; j < m; j++) {
            const q = line[1 + (j % 3)];
            out.push(ctx.dot(q[0] + (j % 2 ? 2.5 : -2.5), q[1] + j * 1.5, 2.6 + t.centre * 1.5, pal.petalLight, ctx.sw * 0.5));
          }
        }
        out.push(ctx.dot(0, -4, 3.6 + t.centre * 3, pal.petal));
        return out;
      }),
    );
  }
  return parts;
}

// -------------------------------------------------------------------------------------------
// Crabgrass: fan of drooping blades from the base + a culm with finger-like seed spikes.
// -------------------------------------------------------------------------------------------
function crabgrass(ctx: Ctx, t: Traits, pal: Palette): ReactNode {
  const parts: ReactNode[] = [];
  const stem = weedStem(t, t.stemH * 0.78, 0.9);
  const tip = stem.at(1);
  parts.push(ctx.stemGroup(drawStem(ctx, stem, lerp(2.8, 4, t.wid), pal.stem, "stem", 0.6)));
  // long narrow grass leaves on the culm (genome[8], [9])
  parts.push(
    ...drawLeaves(ctx, t, stem, { base: 52, ratio: 0.17, serrate: 0, droopDeg: 30 + t.droop * 40, spread: 26, from: 0.08, to: 0.5, bendBias: 0.12, fill: pal.leafLight, vein: pal.leafDark, label: "cl" }),
  );

  const nB = clamp(t.count + 2, 5, 16);
  const maxSpread = lerp(30, 72, 0.5 + (t.lean * 0.25));
  const order: { i: number; ang: number }[] = [];
  for (let i = 0; i < nB; i++) {
    const rng = ctx.rng("bl" + i);
    const u = nB === 1 ? 0 : i / (nB - 1) - 0.5;
    order.push({ i, ang: u * 2 * maxSpread + rng.jit(5 + t.asym * 14) });
  }
  order.sort((a, b) => Math.abs(b.ang) - Math.abs(a.ang));
  order.forEach(({ i, ang }, k) => {
    const rng = ctx.rng("blade" + i);
    const L = lerp(46, 96, t.len) * t.leafSize * (1 - 0.3 * (Math.abs(ang) / maxSpread)) * (0.85 + rng.next() * 0.3);
    const W = lerp(9, 16, t.wid) * (0.7 + 0.5 * t.leafSize / 1.5);
    const bend = Math.sign(ang || 1) * L * (0.12 + 0.55 * t.droop) * (0.7 + rng.next() * 0.6);
    const right: Pt[] = [];
    const left: Pt[] = [];
    const n = 8;
    const sharp = new Set<number>([0, n]);
    for (let j = 1; j < n; j++) {
      const u = j / n;
      const cx = bend * u * u;
      const hw = (W / 2) * Math.pow(1 - u, 0.5 + t.round * 0.7) * (j % 2 === 0 && t.spike > 0.55 ? 1 + 0.5 * t.spike : 1);
      right.push([cx + hw, -L * u * (1 - 0.15 * u * t.droop)]);
      left.push([cx - hw, -L * u * (1 - 0.15 * u * t.droop)]);
    }
    const tipP: Pt = [bend, -L * (1 - 0.15 * t.droop)];
    const outline: Pt[] = [[0, 0], ...right, tipP, ...left.reverse()];
    const jp = jitterPts(outline, rng, ctx.wob * 0.45, sharp);
    const vein: Pt[] = [[0, -L * 0.08], [bend * 0.3, -L * 0.45], [bend * 0.8, -L * 0.82]];
    const t0 = 0.05 + 0.3 * (k / nB);
    parts.push(
      ctx.stage("leaf", (rng.jit(4)), 0, t0, 0.3, ang, () => [
        ctx.shape(jp, k % 2 ? pal.leaf : pal.leafLight, { sharp, poly: t.spike > 0.7 }),
        ctx.line(vein, pal.leafDark, ctx.sw * 0.4),
      ]),
    );
  });

  // finger-like seed head
  const tilt = clamp(tip.ang * 0.8 + t.lean * t.droop * 30, -45, 45);
  parts.push(
    ctx.stage("bloom", tip.x, tip.y, 0.55, 0.45, tilt, () => {
      const out: ReactNode[] = [];
      const m = 3 + Math.round(t.centre * 3);
      const L = lerp(26, 52, t.len) * (0.85 + 0.35 * t.centre);
      for (let i = 0; i < m; i++) {
        const rng = ctx.rng("fg" + i);
        const u = m === 1 ? 0 : i / (m - 1) - 0.5;
        const ang = u * 2 * lerp(24, 55, t.droop) + rng.jit(5);
        const len = L * (1 - 0.25 * Math.abs(u)) * (0.9 + rng.next() * 0.2);
        const geom = petalGeom(len, lerp(7, 12, t.wid), 0.1, t.spike, rng.jit(3));
        const jp = jitterPts(geom.pts, rng, ctx.wob * 0.4, geom.sharp);
        out.push(ctx.shape(jp.map(xfAt(ang)), pal.petal, { sharp: geom.sharp }));
        // seed ticks
        const nt = 2 + Math.round(t.accent * 3);
        for (let j = 0; j < nt; j++) {
          const y = -len * (0.3 + (0.55 * j) / nt);
          const a = xfAt(ang)([-2.2, y]);
          const b = xfAt(ang)([2.2, y]);
          out.push(ctx.line([a, b], pal.petalLight, ctx.sw * 0.45, { poly: true }));
        }
      }
      return out;
    }),
  );
  return parts;
}

// -------------------------------------------------------------------------------------------
// Bramble: zig-zag thorny cane with scraggly leaves and a few sad berries.
// -------------------------------------------------------------------------------------------
function bramble(ctx: Ctx, t: Traits, pal: Palette): ReactNode {
  const parts: ReactNode[] = [];
  const H = t.stemH;
  const N = 10;
  const pts: Pt[] = [];
  const dir = t.lean >= 0 ? 1 : -1;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const zig = (i % 2 ? 1 : -1) * (4 + 6 * t.spike) * f;
    const x = dir * H * lerp(0.35, 0.65, t.len) * Math.pow(f, 1.8) * (0.3 + t.droop) + t.curve * H * 0.2 * Math.sin(Math.PI * f) + zig;
    const y = -H * Math.sin(f * Math.PI * 0.5 * (0.9 + 0.1 * (1 - t.droop))) * (1 - 0.3 * t.droop * f);
    pts.push([x, y]);
  }
  const stem = makeStem(pts);
  const tip = stem.at(1);
  parts.push(ctx.stemGroup(drawStem(ctx, stem, lerp(5, 8, t.wid), pal.stem, "stem", 0.5)));
  parts.push(...stemThorns(ctx, t, stem, pal, 0.12, 0.98));
  parts.push(
    ...drawLeaves(ctx, t, stem, {
      base: 28,
      ratio: lerp(0.45, 0.7, t.wid),
      serrate: 0.6 + 0.4 * t.spike,
      teeth: 4,
      droopDeg: 20 + t.droop * 40,
      spread: 62,
      from: 0.2,
      to: 0.8,
      fill: pal.leaf,
      vein: pal.leafDark,
    }),
  );
  parts.push(
    ctx.stage("bloom", tip.x, tip.y, 0.55, 0.45, 0, () => {
      const out: ReactNode[] = [];
      const nb = clamp(Math.round(2 + ((t.countF - 3) / 11) * 4), 2, 6);
      const r = lerp(6, 12, t.centre) * (0.9 + 0.2 * ((t.countF - 3) / 11));
      const rng0 = ctx.rng("berries");
      // short pedicel
      out.push(ctx.line([[0, 0], [rng0.jit(3), 8]], pal.stem, 4.5, { track: true }));
      for (let i = 0; i < nb; i++) {
        const rng = ctx.rng("br" + i);
        const a = (i / nb) * Math.PI * 2 + 0.7;
        const rr = (i === 0 ? 0 : r * lerp(1.05, 1.5, t.ruffle)) * (0.8 + 0.4 * rng.next());
        const x = Math.cos(a) * rr;
        const y = 8 + r + Math.sin(a) * rr * 0.9 + (i === 0 ? 0 : 3);
        const fill = i % 2 ? pal.petal : pal.petalDark;
        out.push(ctx.shape(blobPts(ctx, rng, x, y, r * (1 - 0.06 * i), r * (1 - 0.06 * i), 8), fill));
        out.push(ctx.dot(x - r * 0.3, y - r * 0.3, Math.max(1.2, r * 0.18), pal.petalLight, 0));
      }
      // sad little crown on top berry
      out.push(...drawPetal(ctx, t, pal, { label: "crown", len: 9, wid: 8, xf: xfAt(0, 0, 5), fill: pal.leafDark, decor: false }));
      return out;
    }),
  );
  return parts;
}
