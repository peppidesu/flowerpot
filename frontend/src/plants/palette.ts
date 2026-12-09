// Palettes per kind. Flat colours from genome[0] (hue offset) and genome[1] (saturation/lightness shift).

import { col, type HSL } from "./color";
import { lerp, type Traits } from "./genome";

export interface Palette {
  petal: string;
  petalLight: string;
  petalDark: string;
  petalVein: string;
  centre: string;
  centreDark: string;
  centreLight: string;
  leaf: string;
  leafDark: string;
  leafLight: string;
  stem: string;
  accent: string;
  accent2: string;
}

/** Warm/cheerful hue arc: pinks-reds-oranges-yellows (55%) + cyan-blue-purple-magenta (45%); greens skipped. */
export function flowerHue(h01: number): number {
  return h01 < 0.55 ? -30 + 95 * (h01 / 0.55) : 190 + 130 * ((h01 - 0.55) / 0.45);
}

export function flowerPalette(t: Traits): Palette {
  const h = flowerHue(t.hue);
  const hn = ((h % 360) + 360) % 360;
  const petal: HSL = [h, lerp(72, 92, (1 - t.tone) / 2) + 0, lerp(57, 70, (t.tone + 1) / 2)];
  const yellowish = hn > 35 && hn < 80;
  const centre: HSL = yellowish ? [24 + t.accent * 12, 62, 34] : [40 + t.accent * 14, 94, 56];
  const leafH = 100 + t.hue * 38;
  const leaf: HSL = [leafH, 46 + t.tone * 8, 44];
  return {
    petal: col(petal),
    petalLight: col(petal, 11, -6),
    petalDark: col(petal, -13, 2),
    petalVein: col(petal, -24, 0),
    centre: col(centre),
    centreDark: col(centre, -16),
    centreLight: col(centre, 14),
    leaf: col(leaf),
    leafDark: col(leaf, -14),
    leafLight: col(leaf, 9),
    stem: col(leaf, -3, 0),
    accent: col(petal, -30, -10),
    accent2: col([hn + 30, 85, 78]),
  };
}

/** Murky greens / olive browns / sickly purples. */
export function weedPalette(t: Traits): Palette {
  const pick = t.hue; // 0..1
  let leaf: HSL;
  let petal: HSL;
  if (pick < 0.5) {
    // murky olive greens
    leaf = [62 + pick * 80, 34 + t.tone * 8, 38 + t.tone * 3];
    petal = [280 + t.accent * 30, 34, 48];
  } else if (pick < 0.78) {
    // dry brown-ish
    leaf = [30 + (pick - 0.5) * 70, 38 + t.tone * 6, 38];
    petal = [10 + t.accent * 20, 42, 42];
  } else {
    // sickly purple-green
    leaf = [150 - (pick - 0.78) * 100, 26, 37];
    petal = [300 + t.accent * 20, 36 + t.tone * 6, 44];
  }
  const centre: HSL = [petal[0] + 10, petal[1] - 6, petal[2] + 22];
  return {
    petal: col(petal),
    petalLight: col(petal, 12, 2),
    petalDark: col(petal, -10),
    petalVein: col(petal, -18),
    centre: col(centre),
    centreDark: col(centre, -14),
    centreLight: col(centre, 12),
    leaf: col(leaf),
    leafDark: col(leaf, -12),
    leafLight: col(leaf, 8),
    stem: col(leaf, -4),
    accent: col([petal[0], 28, 82]),
    accent2: col([48, 22, 84]),
  };
}

/** Seeds: warm earthy coat + a glowing "idea" yellow. */
export function seedPalette(t: Traits): Palette & { glow: string; glowCore: string; ray: string } {
  const coatH = 18 + t.hue * 40; // browns/ochres
  const coat: HSL = [coatH, 46 + t.tone * 10, 46 + t.tone * 6];
  const leafH = 95 + t.hue * 50;
  const leaf: HSL = [leafH, 52, 50];
  const glowH = 46 + (t.hue - 0.5) * 20;
  return {
    petal: col(coat),
    petalLight: col(coat, 14),
    petalDark: col(coat, -14),
    petalVein: col(coat, -22),
    centre: col([glowH, 98, 62]),
    centreDark: col([glowH, 90, 52]),
    centreLight: col([glowH, 100, 82]),
    leaf: col(leaf),
    leafDark: col(leaf, -14),
    leafLight: col(leaf, 10),
    stem: col(leaf, -4),
    accent: col(coat, -26),
    accent2: col([glowH, 100, 68]),
    glow: col([glowH, 100, 88]),
    glowCore: col([glowH, 100, 70]),
    ray: col([glowH + 4, 100, 58]),
  };
}
