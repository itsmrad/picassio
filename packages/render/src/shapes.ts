import { clamp01, ease } from "./animate.ts";
import type { Ctx } from "./layers.ts";

/** Adds to the path the part of the frame where the next picture is there, from none at 0 to all at 1. */
export type Shape = (ctx: Ctx, w: number, h: number, p: number) => void;

const TURN = Math.PI * 2;
/** The same number for the same input, from 0 to 1. */
const chance = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** An opening from the middle, where people look. */
const iris: Shape = (ctx, w, h, p) => {
  const r = (Math.hypot(w, h) / 2) * ease("inOut", p) * 1.01;
  ctx.moveTo(w / 2 + r, h / 2);
  ctx.arc(w / 2, h / 2, r, 0, TURN);
};

/** Rows of dots stand this much closer than the dots in a row. */
const ROW = 0.87;

/** Printed dots that grow along a slanted front until they close. */
const dots: Shape = (ctx, w, h, p) => {
  const short = Math.min(w, h);
  const cell = short / 22;
  const angle = 0.32;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const reach = Math.hypot(w, h) / 2 + cell;
  const count = Math.ceil(reach / (cell * ROW)) + 1;
  // The front is wide, so that small and large dots are seen side by side.
  const depth = 0.75 * reach;
  const front = -reach - depth + (2 * reach + depth) * p;
  for (let row = -count; row <= count; row++)
    for (let column = -count; column <= count; column++) {
      const x = (column + (row % 2 ? 0.5 : 0)) * cell;
      const y = row * cell * ROW;
      const size = clamp01((front + depth - x) / depth);
      // At 0.62 of a cell the dots of this pattern leave no gap.
      const r = cell * 0.62 * size;
      if (r < cell * 0.03) continue;
      const cx = w / 2 + x * cos - y * sin;
      const cy = h / 2 + x * sin + y * cos;
      if (cx < -r || cy < -r || cx > w + r || cy > h + r) continue;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, TURN);
    }
};

const DROPS = [
  [0.5, 0.52, 0],
  [0.2, 0.3, 0.12],
  [0.82, 0.26, 0.18],
  [0.76, 0.8, 0.1],
  [0.24, 0.82, 0.2],
  [0.03, 0.55, 0.32],
  [0.98, 0.56, 0.3],
  [0.5, 0.04, 0.28],
  [0.5, 0.98, 0.3],
] as const;

/** Drops of ink that fall one after another, spread with an uneven edge, and run together. */
const ink: Shape = (ctx, w, h, p) => {
  const long = Math.hypot(w, h);
  for (const [i, [x, y, late]] of DROPS.entries()) {
    const age = clamp01((p - late) / (1 - late));
    if (age <= 0) continue;
    // It lands with a splash and then creeps.
    const r = long * (0.09 * (1 - (1 - age) ** 5) + 0.3 * age ** 1.9);
    const steps = 120;
    for (let k = 0; k < steps; k++) {
      const angle = (k / steps) * TURN;
      const uneven =
        1 +
        0.11 * Math.sin(angle * 2 + i * 2.1) +
        0.08 * Math.sin(angle * 5 + i * 5.3 + age) +
        0.03 * Math.sin(angle * 9 + i * 3.7 - age * 2);
      const px = w * x + Math.cos(angle) * r * uneven;
      const py = h * y + Math.sin(angle) * r * uneven;
      if (k) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.closePath();
    for (let k = 0; k < 7; k++) {
      const angle = chance(i * 13 + k) * TURN;
      const away = r * (1.12 + 0.4 * chance(i * 7 + k * 3)) * Math.min(1, age * 6);
      const size = long * 0.013 * (0.4 + chance(i + k * 11)) * Math.min(1, age * 8);
      const [cx, cy] = [w * x + Math.cos(angle) * away, h * y + Math.sin(angle) * away];
      ctx.moveTo(cx + size, cy);
      ctx.arc(cx, cy, size, 0, TURN);
    }
  }
};

export const SHAPES = { iris, dots, ink };
