import { clamp, mean, median, quantile } from "./numbers.ts";
import { luma, type Scan, type Size } from "./scan.ts";
import { colorDistance, type Rgb } from "./text.ts";

/** Colour, contrast, and texture of a video. */

export const toHex = (rgb: ArrayLike<number>) =>
  `#${[0, 1, 2]
    .map((c) =>
      Math.round(clamp(rgb[c]!, 0, 255))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
export const fromHex = (hex: string): Rgb =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;

export interface ColorStats {
  palette: string[];
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  vignette: number;
  /** How little these vary from sample to sample: 1 is the same all through. */
  steadiness: number;
}

export function readColor(samples: Scan["colors"], size: Size): ColorStats {
  const per = samples.map(({ rgb }) => {
    const light: number[] = [];
    let [strength, warmth, n] = [0, 0, 0];
    for (let i = 0; i < rgb.length; i += 9) {
      const [r, g, b] = [rgb[i]!, rgb[i + 1]!, rgb[i + 2]!];
      light.push(luma(r, g, b));
      strength += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      warmth += (r - b) / 255;
      n++;
    }
    return {
      brightness: mean(light) / 255,
      contrast: (quantile(light, 0.95) - quantile(light, 0.05)) / 255,
      saturation: strength / n,
      warmth: warmth / n,
      vignette: vignette(rgb, size),
    };
  });
  const all = (key: keyof (typeof per)[number]) => median(per.map((p) => p[key]));
  const brightness = per.map((p) => p.brightness);
  return {
    palette: palette(samples.map((s) => s.rgb)),
    brightness: all("brightness"),
    contrast: all("contrast"),
    saturation: all("saturation"),
    warmth: all("warmth"),
    vignette: all("vignette"),
    steadiness: clamp(1 - 2 * (quantile(brightness, 0.8) - quantile(brightness, 0.2))),
  };
}

/** How much darker the corners are than the middle. */
function vignette(rgb: Uint8Array, { width, height }: Size): number {
  const [corners, middle]: [number[], number[]] = [[], []];
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x < width; x += 3) {
      const d = Math.hypot((x / width - 0.5) * 2, (y / height - 0.5) * 2);
      const list = d > 1.2 ? corners : d < 0.5 ? middle : null;
      const i = (y * width + x) * 3;
      list?.push(luma(rgb[i]!, rgb[i + 1]!, rgb[i + 2]!));
    }
  }
  const inside = mean(middle);
  return inside < 12 ? 0 : clamp(1 - mean(corners) / inside);
}

/** Up to five colours, most used first. Strong colours count more than their area. */
export function palette(pictures: Uint8Array[], most = 5): string[] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const step =
    3 * Math.max(1, Math.round((pictures.length * (pictures[0]?.length ?? 0)) / 3 / 200_000));
  for (const rgb of pictures) {
    for (let i = 0; i + 2 < rgb.length; i += step) {
      const [r, g, b] = [rgb[i]!, rgb[i + 1]!, rgb[i + 2]!];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const weight = 1 + (Math.max(r, g, b) - Math.min(r, g, b)) / 128;
      const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      bin.n += weight;
      bin.r += r * weight;
      bin.g += g * weight;
      bin.b += b * weight;
      bins.set(key, bin);
    }
  }
  const total = [...bins.values()].reduce((t, b) => t + b.n, 0);
  const groups: Array<{ n: number; color: Rgb }> = [];
  for (const bin of [...bins.values()].sort((a, b) => b.n - a.n)) {
    const color: Rgb = [bin.r / bin.n, bin.g / bin.n, bin.b / bin.n];
    const near = groups.find((g) => colorDistance(g.color, color) < 48);
    if (near) near.n += bin.n;
    else groups.push({ n: bin.n, color });
  }
  return groups
    .sort((a, b) => b.n - a.n)
    .filter((g, i) => i === 0 || g.n / total > 0.015)
    .slice(0, most)
    .map((g) => toHex(g.color));
}
