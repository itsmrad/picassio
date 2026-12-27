import { clamp01, EASE, lerp } from "./ease.ts";
import type { Point } from "./shapes.ts";
import type { Stage } from "./stage.ts";

/**
 * Moves the camera close to each stop as its beat comes, then back until everything shows. What is
 * drawn after this, in frame coordinates, is seen through it. Returns 1 once the camera is back.
 */
export function follow(
  s: Stage,
  beats: number[],
  stops: Point[],
  /** How close it gets, and where in the frame a stop then sits. */
  { zoom, goal }: { zoom: number; goal: Point },
): number {
  const away = s.grow(Math.min(beats.at(-1)! + 1500, s.durationMs - 1200), 800);
  let { x, y } = stops[0]!;
  stops.forEach((stop, i) => {
    if (!i) return;
    const p = EASE.inOut(clamp01((s.realMs - beats[i]! + 160) / s.after(620)));
    x = lerp(x, stop.x, p);
    y = lerp(y, stop.y, p);
  });
  const size = 1 + (zoom - 1) * s.grow(beats[0]!, 700) * (1 - away);
  // Never past the edge of the frame.
  const shift = (length: number, at: number, to: number) =>
    Math.max(length - length * size, Math.min(0, to - at * size));
  s.ctx.translate(shift(s.w, x, goal.x), shift(s.h, y, goal.y));
  s.ctx.scale(size, size);
  return away;
}
