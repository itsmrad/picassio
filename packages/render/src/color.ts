/** Colour maths for `#rrggbb` and `#rrggbbaa`. Everything that computes a colour uses this file. */

const channels = (color: string) =>
  [1, 3, 5, 7].map((at) =>
    color.length > at ? Number.parseInt(color.slice(at, at + 2), 16) : 255,
  );

const toHex = (values: number[]) =>
  `#${values.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** How bright a colour looks, from 0 to 1. */
export function luminance(color: string): number {
  const [r, g, b] = channels(color).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** From 1 (the same) to 21 (black on white). Large text needs at least 3, small text 4.5. */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

/** Black or white, whichever reads better on this colour. */
export const textOn = (background: string) =>
  contrast("#000000", background) >= contrast("#ffffff", background) ? "#000000" : "#ffffff";

export function mixColors(from: string, to: string, amount: number): string {
  const end = channels(to);
  return toHex(channels(from).map((v, i) => v + (end[i]! - v) * amount));
}

/** The same colour with an opacity from 0 to 1. */
export const withAlpha = (color: string, alpha: number) =>
  toHex([...channels(color).slice(0, 3), 255 * alpha]);
