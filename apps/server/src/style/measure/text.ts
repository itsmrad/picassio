import { clamp, median, quantile } from "./numbers.ts";
import type { Size } from "./scan.ts";

/**
 * Finds lettering in one picture without reading it. Titles and captions are drawn in flat white,
 * black, or strong colour, so letters show up as small same-coloured shapes standing in a row.
 */

export type Rgb = [number, number, number];

export interface Word {
  /** Left and right edge, as fractions of the width. */
  x0: number;
  x1: number;
  color: Rgb;
  /** Letter height as a fraction of the picture's height. */
  height: number;
  /** Colour right around the word when it sits in a box of its own. */
  box: Rgb | null;
}
export interface TextBlock {
  x0: number;
  x1: number;
  /** Middle of the block, as a fraction of the height. */
  y: number;
  /** Height of a capital letter, as a fraction of the picture's height. */
  letter: number;
  lines: number;
  words: Word[];
  color: Rgb;
  uppercase: boolean;
  outline: Rgb | null;
  box: Rgb | null;
}

interface Shape {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  edge: number;
  /** How different the picture is two pixels outside the shape. Lettering has hard edges. */
  contrast: number;
  color: Rgb;
  dark: boolean;
}
interface Line {
  shapes: Shape[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  letter: number;
}

const NONE = 0;
const WHITE = 1;
const DARK = 2;
const STRONG = 3;

const SMALLEST_LETTER = 0.014;
const LARGEST_LETTER = 0.2;

export function readText(rgb: Uint8Array, size: Size): TextBlock[] {
  const kinds = classify(rgb, size);
  const shapes = findShapes(rgb, kinds, size).filter((s) => looksLikeLetter(s, size));
  if (shapes.length < 2) return [];
  const lines = [
    ...findLines(shapes.filter((s) => !s.dark)),
    ...findLines(shapes.filter((s) => s.dark)),
  ];
  // The dark edge around light letters can itself look like dark letters. Keep the light ones.
  const light = lines.filter((l) => !l.shapes[0]!.dark);
  const kept = lines.filter((l) => !l.shapes[0]!.dark || !light.some((o) => overlap(l, o) > 0.3));
  return stack(kept).map((block) => describeBlock(block, rgb, size));
}

function classify(rgb: Uint8Array, { width, height }: Size): Uint8Array {
  const kinds = new Uint8Array(width * height);
  for (let i = 0, at = 0; i < kinds.length; i++, at += 3) {
    const r = rgb[at]!;
    const g = rgb[at + 1]!;
    const b = rgb[at + 2]!;
    const high = Math.max(r, g, b);
    const low = Math.min(r, g, b);
    if (low > 185) kinds[i] = WHITE;
    else if (high < 60) kinds[i] = DARK;
    else if (high - low > 100 && high > 130) kinds[i] = STRONG;
  }
  return kinds;
}

/** Groups touching pixels of the same kind and nearly the same colour. */
function findShapes(rgb: Uint8Array, kinds: Uint8Array, { width, height }: Size): Shape[] {
  const labels = new Int32Array(width * height);
  const parent: number[] = [0];
  const find = (x: number) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const same = (i: number, j: number) => {
    if (kinds[i] !== kinds[j]) return false;
    if (kinds[i] !== STRONG) return true;
    const [a, b] = [i * 3, j * 3];
    const change =
      Math.abs(rgb[a]! - rgb[b]!) +
      Math.abs(rgb[a + 1]! - rgb[b + 1]!) +
      Math.abs(rgb[a + 2]! - rgb[b + 2]!);
    return change < 70;
  };
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (kinds[i] === NONE) continue;
      const left = x > 0 && same(i, i - 1) ? find(labels[i - 1]!) : 0;
      const up = y > 0 && same(i, i - width) ? find(labels[i - width]!) : 0;
      if (left && up) {
        labels[i] = Math.min(left, up);
        parent[Math.max(left, up)] = Math.min(left, up);
      } else if (left || up) labels[i] = left || up;
      else {
        labels[i] = parent.length;
        parent.push(parent.length);
      }
    }
  }
  const shapes = new Map<number, Shape & { inner: number; sides: number; purest: number }>();
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (!labels[i]) continue;
      const root = find(labels[i]!);
      let s = shapes.get(root);
      if (!s) {
        const dark = kinds[i] === DARK;
        s = {
          ...{ x0: x, x1: x, y0: y, y1: y, area: 0, edge: 0, contrast: 0 },
          ...{ color: [0, 0, 0], dark, inner: 0, sides: 0, purest: i },
        };
        shapes.set(root, s);
      }
      if (x < s.x0) s.x0 = x;
      if (x > s.x1) s.x1 = x;
      s.y1 = y;
      s.area++;
      if (purity(rgb, kinds, i) > purity(rgb, kinds, s.purest)) s.purest = i;
      const inside =
        x > 0 &&
        y > 0 &&
        x < width - 1 &&
        y < height - 1 &&
        kinds[i - 1] === kinds[i] &&
        kinds[i + 1] === kinds[i] &&
        kinds[i - width] === kinds[i] &&
        kinds[i + width] === kinds[i];
      if (inside) {
        s.inner++;
        for (let c = 0; c < 3; c++) s.color[c]! += rgb[i * 3 + c]!;
        continue;
      }
      s.edge++;
      for (const side of [i - 2, i + 2]) {
        if (labels[side] && find(labels[side]!) === root) continue;
        s.sides++;
        for (let c = 0; c < 3; c++) {
          s.contrast += Math.abs((rgb[side * 3 + c] ?? 0) - rgb[i * 3 + c]!) / 3;
        }
      }
    }
  }
  return [...shapes.values()].map((s) => {
    // Pixels on the rim are mixed with the background, so the colour comes from the inside. Thin
    // letters have no inside, only one pixel that is mixed the least.
    const thin = rgb.subarray(s.purest * 3, s.purest * 3 + 3);
    const color = s.inner ? s.color.map((c) => c / s.inner) : [...thin];
    return { ...s, contrast: s.contrast / Math.max(1, s.sides), color: color as Rgb };
  });
}

/** How far a pixel is from being mixed with something else: brightest, darkest, or strongest. */
function purity(rgb: Uint8Array, kinds: Uint8Array, i: number): number {
  const [r, g, b] = [rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!];
  if (kinds[i] === STRONG) return Math.max(r, g, b) - Math.min(r, g, b);
  return kinds[i] === DARK ? -(r + g + b) : r + g + b;
}

const heightOf = (s: { y0: number; y1: number }) => s.y1 - s.y0 + 1;
const widthOf = (s: { x0: number; x1: number }) => s.x1 - s.x0 + 1;

function looksLikeLetter(s: Shape, { width, height }: Size): boolean {
  const [w, h] = [widthOf(s), heightOf(s)];
  if (h < Math.max(4, height * SMALLEST_LETTER) || h > height * LARGEST_LETTER) return false;
  if (w > h * 7 || w > width * 0.8 || w < h * 0.08) return false;
  if (s.contrast < 45) return false;
  const filled = s.area / (w * h);
  if (filled < 0.14 || (filled > 0.92 && w > h * 0.55)) return false;
  // Letters are made of strokes that are thin next to their height.
  return (2 * s.area) / s.edge < h * 0.5;
}

function findLines(shapes: Shape[]): Line[] {
  const sorted = [...shapes].sort((a, b) => a.x0 - b.x0);
  const lines: Line[] = [];
  for (const shape of sorted) {
    const h = heightOf(shape);
    const line = lines.find((l) => {
      const last = l.shapes.at(-1)!;
      const lh = heightOf(last);
      const shared = Math.min(last.y1, shape.y1) - Math.max(last.y0, shape.y0) + 1;
      const tall = Math.max(h, l.letter);
      const gap = shape.x0 - l.x1;
      return (
        shared > 0.5 * Math.min(h, lh) &&
        Math.max(h, lh) < 2.1 * Math.min(h, lh) &&
        h < l.letter * 1.7 &&
        gap < tall * 0.95 &&
        gap > -tall * 0.4
      );
    });
    if (line) {
      line.shapes.push(shape);
      line.x1 = Math.max(line.x1, shape.x1);
      line.y0 = Math.min(line.y0, shape.y0);
      line.y1 = Math.max(line.y1, shape.y1);
      line.letter = Math.max(line.letter, h);
    } else {
      const { x0, x1, y0, y1 } = shape;
      lines.push({ shapes: [shape], x0, x1, y0, y1, letter: h });
    }
  }
  return lines.filter(looksLikeLine);
}

function looksLikeLine(line: Line): boolean {
  const { shapes } = line;
  if (shapes.length < 3 && widthOf(line) < line.letter * 1.6) return false;
  if (shapes.length < 2) return false;
  line.letter = quantile(shapes.map(heightOf), 0.85);
  const slack = Math.max(1.5, line.letter * 0.14);
  const bottom = median(shapes.map((s) => s.y1));
  const standing = shapes.filter((s) => Math.abs(s.y1 - bottom) <= slack).length;
  const similar = shapes.filter((s) => heightOf(s) > line.letter * 0.55).length;
  return standing / shapes.length >= 0.6 && similar / shapes.length >= 0.7;
}

function overlap(a: Line, b: Line): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0
    ? (w * h) / Math.min(widthOf(a) * heightOf(a), widthOf(b) * heightOf(b))
    : 0;
}

/** Joins lines that sit right under each other. */
function stack(lines: Line[]): Line[][] {
  const blocks: Line[][] = [];
  for (const line of [...lines].sort((a, b) => a.y0 - b.y0)) {
    const block = blocks.find((b) => {
      const last = b.at(-1)!;
      const alike = Math.max(last.letter, line.letter) < 1.35 * Math.min(last.letter, line.letter);
      const near = line.y0 - last.y1 < line.letter * 1.3 && line.y0 > last.y0 + last.letter * 0.5;
      return alike && near && Math.min(last.x1, line.x1) > Math.max(last.x0, line.x0);
    });
    if (block) block.push(line);
    else blocks.push([line]);
  }
  return blocks;
}

function describeBlock(lines: Line[], rgb: Uint8Array, size: Size): TextBlock {
  const { width, height } = size;
  const letter = median(lines.map((l) => l.letter));
  const shapes = lines.flatMap((l) => l.shapes);
  const x0 = Math.min(...lines.map((l) => l.x0));
  const x1 = Math.max(...lines.map((l) => l.x1));
  const y0 = lines[0]!.y0;
  const y1 = lines.at(-1)!.y1;
  const words = lines.flatMap((line) =>
    splitWords(line).map((group): Word => {
      const [wx0, wx1] = [group[0]!.x0, Math.max(...group.map((s) => s.x1))];
      const top = Math.min(...group.map((s) => s.y0));
      const bottom = Math.max(...group.map((s) => s.y1));
      const near = around(rgb, size, wx0, top, wx1, bottom, letter * 0.13);
      return {
        x0: wx0 / width,
        x1: wx1 / width,
        color: averageColor(group),
        height: quantile(group.map(heightOf), 0.85) / height,
        box: near.alike > 0.86 ? near.color : null,
      };
    }),
  );
  // Each line can have a box of its own. Boxes are often see-through, so they are not quite even.
  // One odd shape in a line must not stretch the rectangle past the edge of the box.
  const near = lines.map((l) => {
    const top = quantile(
      l.shapes.map((s) => s.y0),
      0.15,
    );
    const bottom = quantile(
      l.shapes.map((s) => s.y1),
      0.85,
    );
    return around(rgb, size, l.x0, top, l.x1, bottom, Math.max(1.5, letter * 0.13));
  });
  const box = near[0]!.color;
  const beyond = around(rgb, size, x0, y0, x1, y1, letter * 1.6);
  const boxed =
    near.every((n) => n.alike > 0.7 && colorDistance(n.color, box) < 45) &&
    (beyond.alike < 0.6 || colorDistance(box, beyond.color) > 45);
  // With an outline, the colour touching the letters is gone a little further out.
  const dark = darkness(rgb, size, shapes);
  const outlined = !boxed && dark.near > 0.5 && dark.far < dark.near * 0.7;
  return {
    x0: x0 / width,
    x1: x1 / width,
    y: (y0 + y1) / 2 / height,
    letter: letter / height,
    lines: lines.length,
    words,
    color: averageColor(shapes),
    uppercase:
      shapes.length >= 4 &&
      shapes.filter((s) => heightOf(s) > letter * 0.86).length / shapes.length > 0.85,
    outline: outlined ? [0, 0, 0] : null,
    box: boxed ? box : null,
  };
}

function splitWords({ shapes, letter }: Line): Shape[][] {
  const words: Shape[][] = [];
  const gaps = shapes.slice(1).map((s, i) => Math.max(0, s.x0 - shapes[i]!.x1));
  // Fonts differ in how far letters stand apart; a space is clearly wider than that.
  const space = Math.min(quantile(gaps, 0.4), letter * 0.35) + letter * 0.26;
  let end = Number.NEGATIVE_INFINITY;
  for (const shape of shapes) {
    if (shape.x0 - end > space) words.push([]);
    words.at(-1)!.push(shape);
    end = Math.max(end, shape.x1);
  }
  return words;
}

function averageColor(shapes: Shape[]): Rgb {
  const total: Rgb = [0, 0, 0];
  let area = 0;
  for (const s of shapes) {
    area += s.area;
    for (let c = 0; c < 3; c++) total[c]! += s.color[c]! * s.area;
  }
  return total.map((t) => t / area) as Rgb;
}

export const colorDistance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Colour along a rectangle `gap` pixels outside the given one, and how much of it is that colour. */
function around(
  rgb: Uint8Array,
  { width, height }: Size,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  gap: number,
): { color: Rgb; alike: number } {
  const [left, right] = [x0 - gap, x1 + gap].map((x) => Math.round(clamp(x, 0, width - 1)));
  const [top, bottom] = [y0 - gap, y1 + gap].map((y) => Math.round(clamp(y, 0, height - 1)));
  const samples: Rgb[] = [];
  const take = (x: number, y: number) => {
    const at = (Math.round(y) * width + Math.round(x)) * 3;
    samples.push([rgb[at]!, rgb[at + 1]!, rgb[at + 2]!]);
  };
  for (let i = 1; i < 12; i++) {
    const x = left! + ((right! - left!) * i) / 12;
    take(x, top!);
    take(x, bottom!);
  }
  for (let i = 1; i < 5; i++) {
    const y = top! + ((bottom! - top!) * i) / 5;
    take(left!, y);
    take(right!, y);
  }
  const color = [0, 1, 2].map((c) => median(samples.map((s) => s[c]!))) as Rgb;
  const alike = samples.filter((s) => colorDistance(s, color) < 36).length;
  return { color, alike: alike / samples.length };
}

/** How often there is a dark pixel right next to the letters, and some way out. */
function darkness(rgb: Uint8Array, { width, height }: Size, shapes: Shape[]) {
  let [columns, near, far] = [0, 0, 0];
  const isDark = (x: number, y: number) => {
    const at = (y * width + x) * 3;
    return y >= 0 && y < height && Math.max(rgb[at]!, rgb[at + 1]!, rgb[at + 2]!) < 95;
  };
  for (const s of shapes) {
    if (s.dark) return { near: 0, far: 0 };
    const reach = Math.max(2, Math.round(heightOf(s) * 0.12));
    const out = Math.round(heightOf(s) * 0.55) + 1;
    for (let x = s.x0; x <= s.x1; x += 2) {
      for (const [edge, away] of [
        [s.y0, -1],
        [s.y1, 1],
      ] as const) {
        columns++;
        for (let d = 1; d <= reach; d++) {
          if (!isDark(x, edge + d * away)) continue;
          near++;
          break;
        }
        if (isDark(x, edge + out * away)) far++;
      }
    }
  }
  return { near: near / columns, far: far / columns };
}
