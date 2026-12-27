import { toHex } from "./color.ts";
import { clamp, mean, median, quantile } from "./numbers.ts";
import { luma } from "./scan.ts";
import type { Still } from "./stills.ts";
import { type Rgb, readText } from "./text.ts";

/** How a picture is made: flat or textured fills, drawn outlines, busy or plain backgrounds, grain. */

export interface Drawing {
  /** Part of the picture that is one even colour. */
  flat: number;
  /** How sure the fills look painted: high when even areas share a few colours. 0 to 1. */
  painted: number;
  /** Part of the picture covered by thin dark lines. */
  lines: number;
  /** Fraction of the height; null when there are too few lines to measure. */
  lineWeight: number | null;
  lineColor: string | null;
  gradient: number;
  /** Part of the outer area with visible detail. */
  busyEdges: number;
  grain: number;
}

export function readDrawing(still: Still): Drawing {
  const { width, height } = still.size;
  const { rgb } = still;
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = luma(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
  }
  const covered = letteringMask(still);
  return {
    ...fills(grey, width, height),
    painted: painted(rgb, grey, width, height),
    ...outlines(rgb, grey, covered, width, height),
    grain: grain(grey, width, height),
  };
}

/** Fine noise in one picture, 0 to 1. */
export function grainIn({ rgb, size: { width, height } }: Still): number {
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = luma(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
  }
  return grain(grey, width, height);
}

function letteringMask({ rgb, size }: Still): Uint8Array {
  const { width, height } = size;
  const mask = new Uint8Array(width * height);
  for (const b of readText(rgb, size)) {
    const half = b.letter * (0.9 + 0.8 * (b.lines - 1)) * height;
    const y0 = Math.max(0, Math.round(b.y * height - half));
    const y1 = Math.min(height - 1, Math.round(b.y * height + half));
    const x0 = Math.max(0, Math.round((b.x0 - 0.01) * width));
    const x1 = Math.min(width, Math.round((b.x1 + 0.01) * width));
    for (let y = y0; y <= y1; y++) mask.fill(1, y * width + x0, y * width + x1);
  }
  return mask;
}

function fills(grey: Float32Array, width: number, height: number) {
  const block = Math.max(4, Math.round(height / 90));
  let [flat, gentle, blocks, edgeBlocks, busy] = [0, 0, 0, 0, 0];
  for (let by = 0; by + block < height; by += block) {
    for (let bx = 0; bx + block < width; bx += block) {
      let [low, high] = [255, 0];
      for (let y = by; y < by + block; y++) {
        for (let x = bx; x < bx + block; x++) {
          const v = grey[y * width + x]!;
          if (v < low) low = v;
          if (v > high) high = v;
        }
      }
      const range = high - low;
      blocks++;
      if (range < 5) flat++;
      else if (range < 18) gentle++;
      const outer = bx < width * 0.2 || bx > width * 0.8 || by < height * 0.12;
      if (outer) {
        edgeBlocks++;
        if (range > 18) busy++;
      }
    }
  }
  return {
    flat: flat / blocks,
    gradient: gentle / blocks,
    busyEdges: edgeBlocks ? busy / edgeBlocks : 0,
  };
}

/**
 * Snow, night, and bars are even in filmed video too, so only the tones between them count. In a
 * picture without colour there are few colours to begin with, so few colours count for half.
 */
function painted(rgb: Buffer, grey: Float32Array, width: number, height: number): number {
  const colors = new Map<number, number>();
  let [tones, even, colored] = [0, 0, 0];
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x;
      const v = grey[i]!;
      if (v < 30 || v > 225) continue;
      tones++;
      const step = Math.max(
        Math.abs(v - grey[i - 1]!),
        Math.abs(v - grey[i + 1]!),
        Math.abs(v - grey[i - width]!),
        Math.abs(v - grey[i + width]!),
      );
      if (step < 1.5) even++;
      const [r, g, b] = [rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 12) colored++;
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      colors.set(key, (colors.get(key) ?? 0) + 1);
    }
  }
  if (tones < (width * height) / 400) return 0;
  const most = [...colors.values()].sort((a, b) => b - a).slice(0, 8);
  const few = most.reduce((a, b) => a + b, 0) / tones;
  return (even / tones) * few * (colored / tones < 0.1 ? 0.5 : 1);
}

/** Measures thin dark strokes with brighter areas on both sides. */
function outlines(
  rgb: Buffer,
  grey: Float32Array,
  covered: Uint8Array,
  width: number,
  height: number,
) {
  const longest = Math.round(height * 0.035);
  const across = new Uint16Array(width * height);
  const down = new Uint16Array(width * height);
  const runs = (
    outer: number,
    inner: number,
    at: (o: number, i: number) => number,
    out: Uint16Array,
  ) => {
    for (let o = 0; o < outer; o++) {
      let start = -1;
      for (let i = 0; i <= inner; i++) {
        const dark = i < inner && grey[at(o, i)]! < 90;
        if (dark && start < 0) start = i;
        if (dark || start < 0) continue;
        const length = i - start;
        const before = start > 1 ? grey[at(o, start - 2)]! : 0;
        const after = i + 1 < inner ? grey[at(o, i + 1)]! : 0;
        if (length <= longest && Math.min(before, after) > 120) {
          for (let j = start; j < i; j++) out[at(o, j)] = length;
        }
        start = -1;
      }
    }
  };
  runs(height, width, (y, x) => y * width + x, across);
  runs(width, height, (x, y) => y * width + x, down);
  const weights: number[] = [];
  const colors: Rgb[] = [];
  for (let i = 0; i < across.length; i++) {
    if ((!across[i] && !down[i]) || covered[i]) continue;
    weights.push(Math.min(across[i] || 1e4, down[i] || 1e4));
    if (weights.length % 7 === 0 && grey[i]! < 80) {
      colors.push([rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!]);
    }
  }
  const share = weights.length / across.length;
  const enough = share > 0.003 && colors.length > 20;
  // The shorter of the two runs through a slanted stroke is on average 11% longer than its width.
  return {
    lines: share,
    lineWeight: enough ? median(weights) / 1.11 / height : null,
    lineColor: enough
      ? toHex(
          [0, 1, 2].map((c) =>
            quantile(
              colors.map((p) => p[c]!),
              0.35,
            ),
          ),
        )
      : null,
  };
}

/** Fine noise in the calmest parts of the picture. Perfectly even areas are drawn, not filmed. */
function grain(grey: Float32Array, width: number, height: number): number {
  const noise: number[] = [];
  for (let by = 1; by + 9 < height; by += 12) {
    for (let bx = 1; bx + 9 < width; bx += 12) {
      let total = 0;
      for (let y = by; y < by + 8; y++) {
        for (let x = bx; x < bx + 8; x++) {
          const i = y * width + x;
          total += Math.abs(
            4 * grey[i]! - grey[i - 1]! - grey[i + 1]! - grey[i - width]! - grey[i + width]!,
          );
        }
      }
      noise.push(total / 64 / 4);
    }
  }
  return clamp(quantile(noise, 0.2) / 8);
}

export function combineDrawings(all: Drawing[]) {
  const mid = (key: "flat" | "painted" | "lines" | "gradient" | "busyEdges" | "grain") =>
    median(all.map((d) => d[key]));
  const lined = all.filter((d) => d.lineWeight !== null);
  return {
    flat: mid("flat"),
    painted: mid("painted"),
    lines: mid("lines"),
    gradient: mid("gradient"),
    busyEdges: mid("busyEdges"),
    grain: mid("grain"),
    lineWeight: lined.length ? median(lined.map((d) => d.lineWeight!)) : null,
    lineColor: lined[Math.floor(lined.length / 2)]?.lineColor ?? null,
    linedShare: mean(all.map((d) => (d.lineWeight === null ? 0 : 1))),
  };
}
