// Flat-colour helpers. All HSL maths happens here, output is always #rrggbb.

/** [hue 0..360, saturation 0..100, lightness 0..100] */
export type HSL = [number, number, number];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function hslToHex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  s = clamp(s, 0, 100) / 100;
  l = clamp(l, 0, 100) / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

/** Colour from an HSL triple with optional deltas (dl lightness, ds saturation, dh hue). */
export function col(c: HSL, dl = 0, ds = 0, dh = 0): string {
  return hslToHex(c[0] + dh, c[1] + ds, c[2] + dl);
}

export function mixHsl(a: HSL, b: HSL, t: number): HSL {
  // shortest-arc hue mix
  let dh = ((b[0] - a[0] + 540) % 360) - 180;
  return [a[0] + dh * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
