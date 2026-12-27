import type { Size } from "./scan.ts";

/** How one picture has to be scaled and moved to land on another. */
export interface Shift {
  /** 1.2: the second picture shows the first one 20% bigger. */
  scale: number;
  /** Movement as fractions of the width. */
  dx: number;
  dy: number;
  /** How alike the pictures are after the move: 1 is the same picture. */
  match: number;
}

const STEPS = 12;

/** Finds the scale and movement that turn `a` into `b`, starting from a guessed scale. */
export function register(
  a: Uint8Array,
  b: Uint8Array,
  { width, height }: Size,
  guess = 1,
  ignore?: Uint8Array,
): Shift {
  // b(x, y) = a((x - tx) * k, (y - ty) * k), measured from the middle, with k = 1 / scale.
  let [k, tx, ty] = [1 / guess, 0, 0];
  const [cx, cy] = [(width - 1) / 2, (height - 1) / 2];
  for (let step = 0; step < STEPS; step++) {
    // Normal equations of the least squares problem in (k, tx, ty, brightness).
    const m = new Float64Array(16);
    const v = new Float64Array(4);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (ignore?.[i]) continue;
        const px = x - cx - tx;
        const py = y - cy - ty;
        const sx = px * k + cx;
        const sy = py * k + cy;
        if (sx < 1 || sy < 1 || sx >= width - 2 || sy >= height - 2) continue;
        const ix = sx | 0;
        const iy = sy | 0;
        const fx = sx - ix;
        const fy = sy - iy;
        const at = iy * width + ix;
        const p00 = a[at]!;
        const p10 = a[at + 1]!;
        const p01 = a[at + width]!;
        const p11 = a[at + width + 1]!;
        const gx = (p10 - p00) * (1 - fy) + (p11 - p01) * fy;
        const gy = (p01 - p00) * (1 - fx) + (p11 - p10) * fx;
        const value = (p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy;
        const error = b[i]! - value;
        // Moving things count less, so the camera decides.
        const w = 1 / (1 + (error * error) / 225);
        const j0 = gx * px + gy * py;
        const j1 = -k * gx;
        const j2 = -k * gy;
        m[0]! += w * j0 * j0;
        m[1]! += w * j0 * j1;
        m[2]! += w * j0 * j2;
        m[3]! += w * j0;
        m[5]! += w * j1 * j1;
        m[6]! += w * j1 * j2;
        m[7]! += w * j1;
        m[10]! += w * j2 * j2;
        m[11]! += w * j2;
        m[15]! += w;
        v[0]! += w * j0 * error;
        v[1]! += w * j1 * error;
        v[2]! += w * j2 * error;
        v[3]! += w * error;
      }
    }
    const change = solve(m, v);
    if (!change) break;
    k = Math.min(3, Math.max(0.33, k + change[0]!));
    tx += change[1]!;
    ty += change[2]!;
    if (Math.abs(change[0]!) < 2e-4 && Math.hypot(change[1]!, change[2]!) < 0.01) break;
    if (Math.abs(tx) > width / 2 || Math.abs(ty) > height / 2) break;
  }
  const match = likeness(a, b, { width, height }, k, tx, ty, ignore);
  return { scale: 1 / k, dx: tx / width, dy: ty / width, match };
}

/** Solves a symmetric 4 by 4 system given its upper half. A little damping keeps flat pictures calm. */
function solve(m: Float64Array, v: Float64Array): Float64Array | null {
  const a = Float64Array.from(m);
  const x = Float64Array.from(v);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < r; c++) a[r * 4 + c] = m[c * 4 + r]!;
    a[r * 4 + r]! += r === 0 ? 20 : 0.5;
  }
  for (let p = 0; p < 4; p++) {
    const pivot = a[p * 4 + p]!;
    if (Math.abs(pivot) < 1e-9) return null;
    for (let r = p + 1; r < 4; r++) {
      const f = a[r * 4 + p]! / pivot;
      for (let c = p; c < 4; c++) a[r * 4 + c]! -= f * a[p * 4 + c]!;
      x[r]! -= f * x[p]!;
    }
  }
  for (let p = 3; p >= 0; p--) {
    for (let c = p + 1; c < 4; c++) x[p]! -= a[p * 4 + c]! * x[c]!;
    x[p]! /= a[p * 4 + p]!;
  }
  return x;
}

/** Correlation of the pictures where they overlap; 0 when too little overlaps. */
function likeness(
  a: Uint8Array,
  b: Uint8Array,
  { width, height }: Size,
  k: number,
  tx: number,
  ty: number,
  ignore?: Uint8Array,
): number {
  const [cx, cy] = [(width - 1) / 2, (height - 1) / 2];
  let [n, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
  for (let y = 0; y < height; y++) {
    const sy = Math.round((y - cy - ty) * k + cy);
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const sx = Math.round((x - cx - tx) * k + cx);
      if (sx < 0 || sx >= width || ignore?.[i]) continue;
      const p = a[sy * width + sx]!;
      const q = b[i]!;
      n++;
      sa += p;
      sb += q;
      saa += p * p;
      sbb += q * q;
      sab += p * q;
    }
  }
  if (n < width * height * 0.2) return 0;
  const va = saa / n - (sa / n) ** 2;
  const vb = sbb / n - (sb / n) ** 2;
  if (va < 4 && vb < 4) return Math.abs(sa - sb) / n < 6 ? 1 : 0;
  return Math.max(0, (sab / n - (sa / n) * (sb / n)) / Math.sqrt(Math.max(va * vb, 1e-6)));
}
