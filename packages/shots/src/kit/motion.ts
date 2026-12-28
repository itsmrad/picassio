/** Movement as plain sums of time: the same moment always gives the same answer. */

export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export const mix = (from: number, to: number, part: number) => from + (to - from) * part;

export const EASES = {
  linear: (p: number) => p,
  in: (p: number) => p ** 3,
  out: (p: number) => 1 - (1 - p) ** 3,
  smooth: (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2),
  snap: (p: number) => (p >= 1 ? 1 : 1 - 2 ** (-10 * p)),
  /** Goes a little too far and comes back. */
  over: (p: number) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2,
  /** Leans back first, as a body does before it jumps. */
  ready: (p: number) => 2.7 * p ** 3 - 1.7 * p ** 2,
} as const;
export type Ease = keyof typeof EASES;

/** From one value to another, beginning at `start` and taking `seconds`. */
export const go = (
  t: number,
  start: number,
  seconds: number,
  from: number,
  to: number,
  ease: Ease = "smooth",
) => mix(from, to, EASES[ease](clamp((t - start) / seconds)));

/** Through several values: [time, value, how it gets there]. */
export function keys(t: number, frames: [number, number, Ease?][]): number {
  const next = frames.findIndex(([at]) => at > t);
  if (next === 0) return frames[0]![1];
  if (next < 0) return frames.at(-1)![1];
  const [from, a] = frames[next - 1]!;
  const [to, b, ease] = frames[next]!;
  return go(t, from, to - from, a, b, ease);
}

/** 0 before `start`, then up to 1 like something on a spring. */
export function spring(t: number, start = 0, seconds = 0.5, bounce = 0.4) {
  const x = Math.max(0, t - start) / seconds;
  return 1 - Math.exp(-6 * (1 - bounce * 0.6) * x) * Math.cos(9 * bounce * x);
}

/** Always the same number from 0 to 1 for the same seed. */
export function chance(seed: number, more = 0) {
  const x = Math.sin(seed * 127.1 + more * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Wanders softly between -1 and 1 and never repeats. */
export function wander(t: number, seed = 0) {
  const at = Math.floor(t);
  const p = t - at;
  const value = (n: number) => chance(n, seed) * 2 - 1;
  return mix(value(at), value(at + 1), p * p * (3 - 2 * p));
}
