import { clamp01 } from "@picassio/render/animate";
import { contrast, luminance, mixColors, withAlpha } from "@picassio/render/color";

export { contrast, luminance, mixColors as mix, textOn } from "@picassio/render/color";

export const alpha = (color: string, opacity: number) => withAlpha(color, clamp01(opacity));

/** Water is blue in every theme, with a touch of the theme's own second colour. */
export const watery = (accent2: string, blue = "#2f86c1") => mixColors(blue, accent2, 0.12);

export const isDark = (hex: string) => luminance(hex) < 0.18;

/** Moves `color` toward black or white until it can be read on every background given. */
export function readable(color: string, backgrounds: string[], ratio = 4.6): string {
  const worst = (c: string) => Math.min(...backgrounds.map((bg) => contrast(c, bg)));
  const target = worst("#000000") > worst("#ffffff") ? "#000000" : "#ffffff";
  for (let step = 0; step <= 1; step += 0.05) {
    const moved = mixColors(color, target, step);
    if (worst(moved) >= ratio) return moved;
  }
  return target;
}
