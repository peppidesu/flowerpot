// Tiny deterministic PRNG helpers. Never use Math.random in the plants module.

/** FNV-1a 32-bit string hash. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 wrapped in a small convenience class. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** symmetric jitter in [-amp, amp] */
  jit(amp: number): number {
    return (this.next() * 2 - 1) * amp;
  }
  /** integer in [a, b) */
  int(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
}
