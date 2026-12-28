/** Small sums shared by everything that moves. All depend only on what they are given. */

export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const ease = (x: number) => {
  const k = clamp(x);
  return k * k * (3 - 2 * k);
};
/** Arrives a little too far, then settles. */
export const spring = (x: number) => {
  const k = clamp(x) - 1;
  return 1 + 2.7 * k * k * k + 1.7 * k * k;
};
export const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function hashOf(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

/** Random numbers from 0 to 1 that are the same for the same name every time. */
export function seeded(name: string) {
  let state = hashOf(name) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wanders softly between -1 and 1. */
export const wander = (t: number, name: string) => {
  const p = (hashOf(name) % 1000) / 159;
  return (
    (Math.sin(t * 0.9 + p) + Math.sin(t * 1.7 + p * 2.3) * 0.6 + Math.sin(t * 3.1 + p) * 0.25) /
    1.85
  );
};

/** 0 outside, 1 inside, with soft ends. */
export const during = (t: number, from: number, length: number, soft = 0.2) =>
  ease((t - from) / soft) * (1 - ease((t - from - length + soft) / soft));

/** The shortest way round from one direction to another. */
export const towards = (from: number, to: number, k: number) => {
  const way = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + way * k;
};
