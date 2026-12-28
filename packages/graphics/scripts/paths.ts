/** Small tools for outlines, used only when the art files are made. */
import { type Loop, loopsOf, type Point } from "../src/path.ts";

export { loopsOf };

export function outline({ start, curves }: Loop, steps = 6): Point[] {
  const points: Point[] = [start];
  let from = start;
  for (const [a, b, c] of curves) {
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const n = 1 - t;
      const mix = (k: 0 | 1) =>
        n ** 3 * from[k] + 3 * n * n * t * a[k] + 3 * n * t * t * b[k] + t ** 3 * c[k];
      points.push([mix(0), mix(1)]);
    }
    from = c;
  }
  return points;
}

export const area = (points: Point[]) =>
  Math.abs(
    points.reduce((sum, [x, y], i) => {
      const [nx, ny] = points[(i + 1) % points.length]!;
      return sum + x * ny - nx * y;
    }, 0) / 2,
  );

export function inside([x, y]: Point, points: Point[]): boolean {
  let odd = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
}

/** How many other loops each loop lies in. Odd ones are holes in the ink. */
export function depths(loops: Loop[]): number[] {
  const outlines = loops.map((loop) => outline(loop));
  return outlines.map(
    (points, i) =>
      outlines.filter((other, k) => {
        if (k === i) return false;
        const hits = points.filter((_, n) => n % 5 === 0).map((p) => inside(p, other));
        return hits.filter(Boolean).length > hits.length / 2;
      }).length,
  );
}

/** Whole numbers, each counted from the point before: short, and exact enough at any size used. */
export function write(loops: Loop[]): string {
  const round = ([x, y]: Point): Point => [Math.round(x), Math.round(y)];
  const join = (numbers: number[]) =>
    numbers.map((n, i) => (i && n >= 0 ? ` ${n}` : `${n}`)).join("");
  return loops
    .map(({ start, curves }) => {
      let at = round(start);
      const parts = [`M${join(at)}`];
      for (const curve of curves) {
        const [a, b, c] = curve.map(round) as [Point, Point, Point];
        const step = [a, b, c].flatMap(([x, y]) => [x - at[0], y - at[1]]);
        if (step.every((n) => n === 0)) continue;
        const line = step[0] === 0 && step[1] === 0 && step[2] === step[4] && step[3] === step[5];
        parts.push(line ? `l${join(step.slice(4))}` : `c${join(step)}`);
        at = c;
      }
      return `${parts.join("")}z`;
    })
    .join("");
}
