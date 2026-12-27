import type { AnimatableProp, Easing, Keyframe, Transform } from "@picassio/core";

/** Progress from 0 to 1, shaped by an easing. `back` and `spring` go past 1 on the way. */
export function ease(easing: Easing, progress: number): number {
  const p = clamp01(progress);
  switch (easing) {
    case "linear":
      return p;
    case "in":
      return p ** 3;
    case "out":
      return 1 - (1 - p) ** 3;
    case "inOut":
      return p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
    case "back":
      return 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
    case "spring":
      return p === 1 ? 1 : 1 - Math.exp(-7 * p) * Math.cos(4 * Math.PI * p);
    case "hold":
      return p < 1 ? 0 : 1;
  }
}

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
export const mix = (from: number, to: number, p: number) => from + (to - from) * p;

/** Value of a property at a moment of the clip's own time. */
export function animated(transform: Transform, prop: AnimatableProp, localMs: number): number {
  const keyframes = transform.keyframes[prop];
  if (!keyframes?.length) return transform[prop];
  let before: Keyframe | undefined;
  let after: Keyframe | undefined;
  // Keyframes may be stored in any order.
  for (const k of keyframes) {
    if (k.atMs <= localMs) {
      if (!before || k.atMs >= before.atMs) before = k;
    } else if (!after || k.atMs < after.atMs) after = k;
  }
  if (!before) return after!.value;
  if (!after) return before.value;
  const progress = (localMs - before.atMs) / (after.atMs - before.atMs);
  return mix(before.value, after.value, ease(after.ease, progress));
}
