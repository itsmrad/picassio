import { ease, mix as lerp } from "@picassio/render/animate";

export { clamp01, mix as lerp } from "@picassio/render/animate";

export const EASE = {
  linear: (p: number) => p,
  /** Long, confident arrival: most of the way in a quarter of the time. */
  out: (p: number) => 1 - (1 - p) ** 5,
  soft: (p: number) => ease("out", p),
  in: (p: number) => ease("in", p),
  inOut: (p: number) => ease("inOut", p),
  back: (p: number) => ease("back", p),
  spring: (p: number) => ease("spring", p),
  /** From rest to rest, with a long soft landing. */
  settle: (p: number) => (p >= 1 ? 1 : (1 - (1 + 7 * p) * Math.exp(-7 * p)) / SETTLED),
};
const SETTLED = 1 - 8 * Math.exp(-7);

/** Goes past its place by `share` of the way, once, and comes back softly. */
export function overshoot(p: number, share: number): number {
  if (p >= 1) return 1;
  const swing = 7.5;
  const fade = (-Math.log(share) * swing) / Math.PI;
  // The last of the swing is taken out over the whole length, so that it ends exactly in place.
  const left = (at: number) =>
    Math.exp(-fade * at) * (Math.cos(swing * at) + (fade / swing) * Math.sin(swing * at));
  return 1 - left(p) + left(1) * p ** 3;
}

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
