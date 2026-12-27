export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const lerp = (from: number, to: number, p: number) => from + (to - from) * p;

/** Every curve is a formula, so any frame can be drawn alone. */
export const EASE = {
  linear: (p: number) => p,
  /** Long, confident arrival. */
  out: (p: number) => 1 - (1 - p) ** 5,
  soft: (p: number) => 1 - (1 - p) ** 3,
  in: (p: number) => p ** 3,
  inOut: (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
  back: (p: number) => 1 + 2.4 * (p - 1) ** 3 + 1.4 * (p - 1) ** 2,
  spring: (p: number) =>
    p >= 1 ? 1 : 1 - Math.exp(-7 * p) * (Math.cos(9 * p) + 0.78 * Math.sin(9 * p)),
};
export type EaseName = keyof typeof EASE;

/** The same seed always gives the same numbers. */
export function random(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(text: string): number {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** Smooth noise from -1 to 1. Used for hand-drawn lines and gentle drift. */
export function noise(x: number, seed = 0): number {
  const at = (n: number) => {
    const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const whole = Math.floor(x);
  const part = x - whole;
  return lerp(at(whole), at(whole + 1), part * part * (3 - 2 * part));
}
