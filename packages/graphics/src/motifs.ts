import { alpha } from "./color.ts";
import { clamp01 } from "./ease.ts";
import { circle, type Point } from "./shapes.ts";
import type { Stage } from "./stage.ts";

/** Printed dots that shrink from one side to the other. */
export function halftone(s: Stage, x: number, y: number, r: number, color: string, angle = 0.4) {
  const { ctx } = s;
  const gap = Math.max(24 * s.u, r / 10);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = -r; i <= r; i += gap)
    for (let j = -r; j <= r; j += gap) {
      if (i * i + j * j > r * r) continue;
      const px = x + i * cos - j * sin;
      const py = y + i * sin + j * cos;
      const size = gap * 0.62 * clamp01(1 - (j + r) / (r * 2.05));
      if (size < 0.8 || px < -size || py < -size || px > s.w + size || py > s.h + size) continue;
      ctx.moveTo(px + size, py);
      ctx.arc(px, py, size, 0, Math.PI * 2);
    }
  ctx.fill();
}

export function leaf(
  s: Stage,
  at: Point,
  angle: number,
  size: number,
  look: { fill: string | null; stroke: string },
) {
  const { ctx } = s;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(size * 0.3, -size * 0.36, size * 0.75, -size * 0.28, size, 0);
  ctx.bezierCurveTo(size * 0.75, size * 0.28, size * 0.3, size * 0.36, 0, 0);
  if (look.fill) {
    ctx.fillStyle = look.fill;
    ctx.fill();
  } else {
    ctx.strokeStyle = look.stroke;
    ctx.lineWidth = 2.6 * s.u;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size * 0.82, 0);
    ctx.stroke();
  }
  ctx.restore();
}

/** One layer of paper hills across the frame. */
export function hill(s: Stage, y: number, height: number, color: string, seed: number, shift = 0) {
  const { ctx, w, h } = s;
  const crest = (x: number) =>
    y -
    height * (0.5 + 0.5 * Math.sin((x / w) * 4.2 + seed * 2.1) * Math.cos((x / w) * 2.3 + seed));
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= 32; i++) ctx.lineTo((w * i) / 32, crest((w * i) / 32 + shift));
    ctx.lineTo(w, h);
    ctx.closePath();
  };
  ctx.save();
  // The paper edge: a darker copy just above.
  ctx.translate(0, -5 * s.u);
  path();
  ctx.fillStyle = "rgba(40,20,50,0.13)";
  ctx.fill();
  ctx.translate(0, 5 * s.u);
  path();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

export function cloud(s: Stage, x: number, y: number, size: number, color: string) {
  const { ctx } = s;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [dx, dy, r] of [
    [-0.55, 0.05, 0.28],
    [-0.15, -0.14, 0.4],
    [0.32, -0.02, 0.32],
    [0.66, 0.1, 0.2],
  ] as const) {
    ctx.moveTo(x + dx * size + r * size, y + dy * size);
    ctx.arc(x + dx * size, y + dy * size, r * size, 0, Math.PI * 2);
  }
  ctx.rect(x - size * 0.7, y + size * 0.02, size * 1.45, size * 0.28);
  ctx.fill();
}

/** Points of light that come and go in the upper part of the frame, down to `reach` of its height. */
export function stars(s: Stage, reach: number, color: string) {
  const next = s.random("stars");
  for (let i = 0; i < 44; i++) {
    const [x, y] = [next() * s.w, next() * s.h * reach];
    s.ctx.fillStyle = alpha(color, 0.3 + 0.3 * Math.sin(s.realMs / 700 + i * 2));
    circle(s.ctx, x, y, (1.4 + next() * 2.4) * s.u);
    s.ctx.fill();
  }
}
