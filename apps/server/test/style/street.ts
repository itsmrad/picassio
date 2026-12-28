import type { Colors } from "../../src/style/match.ts";

export type Rgb = [number, number, number];
export const SIDE = 60;

/** A small picture of a street: sky, wall, leaves, ground, and perhaps a face. */
export function street(change: (rgb: Rgb) => Rgb = (rgb) => rgb, face?: Rgb): Colors {
  const rgb = new Uint8Array(SIDE * SIDE * 3);
  const bands: Rgb[] = [
    [150, 180, 215],
    [190, 185, 180],
    [80, 120, 70],
    [60, 60, 65],
  ];
  for (let y = 0; y < SIDE; y++) {
    for (let x = 0; x < SIDE; x++) {
      const isFace = face && Math.hypot(x - 30, y - 25) < 14;
      const from = isFace ? face : bands[Math.floor(y / 15)]!;
      const light = 0.85 + (0.3 * x) / SIDE;
      rgb.set(change(from.map((c) => Math.min(255, c * light)) as Rgb), (y * SIDE + x) * 3);
    }
  }
  return rgb;
}
export const warm = ([r, g, b]: Rgb): Rgb => [Math.min(255, r * 1.05), g * 0.97, b * 0.75];
export const dark = ([r, g, b]: Rgb): Rgb => [r * 0.6, g * 0.6, b * 0.65];
