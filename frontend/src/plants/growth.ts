// Growth staging. One source of truth for both the React render path and the
// imperative `applyPlantGrowth` path.
//
// HOW A PARENT SHOULD DRIVE GROWTH
// --------------------------------
// 1. Simple: keep `growth` in state and pass it to <PlantArt growth={g} />. Rendering is cheap
//    (memoised by React Compiler on props), fine for a handful of plants animating at once.
// 2. Zero re-render: render <PlantArt growth={0} /> (or 1) once, grab the <svg> via a ref, and each rAF
//    call `applyPlantGrowth(svgEl, g)` (exported from ./index). It only rewrites the `transform`
//    attribute of the `[data-stage]` groups, never touching React state.
//
// Stages (g = 0..1):
//   stem   0.00-0.55  stem rises from the base (scaleY about the base, ease-out)
//   leaf   t0..t0+0.3 each leaf pair unfurls once the stem reaches it (small overshoot)
//   bloom  0.55-1.00  head pops with an overshooting back-ease (bigger bounce)
// All groups are anchored to the stem, so leaves/head ride up with the stem tip.

export type Stage = "stem" | "leaf" | "bloom";

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** Back-ease with overshoot c (1.70158 = classic). Returns exactly 1 at t=1. */
export const easeOutBack = (t: number, c = 1.70158) => {
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

export const STEM_END = 0.55;

export function stemProgress(g: number): number {
  return easeOutCubic(clamp01(g / STEM_END));
}

const r = (v: number) => Math.round(v * 10000) / 10000;

/** SVG transform string for a growth stage group. (ax, ay) is the anchor on the fully-grown stem. */
export function stageTransform(stage: Stage, g: number, ax: number, ay: number, t0: number, dur: number): string {
  const p = stemProgress(g);
  if (stage === "stem") return `scale(1 ${r(Math.max(p, 0.0001))})`;
  const t = clamp01((g - t0) / dur);
  const s = stage === "bloom" ? easeOutBack(t, 2.4) : easeOutBack(t, 1.2);
  return `translate(${r(ax)} ${r(ay * p)}) scale(${r(Math.max(s, 0.0001))})`;
}

/** Imperatively set growth on an already rendered PlantArt <svg>. No React re-render needed. */
export function applyPlantGrowth(svg: Element, g: number): void {
  g = clamp01(g);
  const root = svg.querySelector("[data-plant]");
  if (root) root.setAttribute("visibility", g <= 0 ? "hidden" : "visible");
  const els = svg.querySelectorAll("[data-stage]");
  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    const stage = el.getAttribute("data-stage") as Stage;
    const num = (k: string) => Number(el.getAttribute(k) ?? 0);
    el.setAttribute("transform", stageTransform(stage, g, num("data-x"), num("data-y"), num("data-t0"), num("data-dur")));
  }
}
