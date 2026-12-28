import type { Way } from "../pose.ts";
import { clamp, ease, seeded, spring } from "../sums.ts";
import type { PlannedEffect } from "./times.ts";

/** One small thing that flies, at one moment. */
export interface Bit {
  at: Way;
  size: Way;
  turn: Way;
}
/** Effects that stand in the place itself. The others are drawn on the picture. */
export const IN_PLACE = ["earth", "splash", "smoke", "sparks", "tears", "sweat"] as const;
export type InPlace = (typeof IN_PLACE)[number];
export const isInPlace = (show: PlannedEffect["show"]): show is InPlace =>
  (IN_PLACE as readonly string[]).includes(show);

export const COUNT: Record<InPlace, number> = {
  ...{ earth: 26, splash: 30, smoke: 16, sparks: 22, tears: 10, sweat: 7 },
};
const GRAVITY = 9;
const GONE: Bit = { at: [0, -50, 0], size: [0.001, 0.001, 0.001], turn: [0, 0, 0] };

/** Where the pieces are `l` seconds after an effect began, seen from its spot. The same every time. */
export function bitsOf(
  { show, for: long }: { show: InPlace; for: number },
  l: number,
  name: string,
) {
  const random = seeded(name);
  const bit = (i: number): Bit => {
    const [a, b, c, d] = [random(), random(), random(), random()];
    const around = a * Math.PI * 2;
    /** To both sides and a little back, so that it never flies before a face. */
    const aside = (i % 2 ? 0 : Math.PI) + (i % 2 ? 1 : -1) * (0.9 * a - 0.1);
    /** Thrown up and out, and gone where it lands. */
    const thrown = (from: number, up: number, out: number, size: number, way = around): Bit => {
      const s = l - from;
      if (s < 0) return GONE;
      const y = up * s - (GRAVITY / 2) * s * s;
      if (y < 0 && s > 0.1) return GONE;
      const k = size * clamp(s / 0.05) * clamp((long + 0.35 - l) / 0.25);
      return {
        at: [Math.cos(way) * out * s, y, Math.sin(way) * out * s],
        size: [k, k, k],
        turn: [s * 7 * (b - 0.5), s * 9 * (c - 0.5), s * 5],
      };
    };
    switch (show) {
      case "earth":
        // In heaps, as from a paw or a shovel, and not like a fountain.
        return thrown(
          Math.floor((i / COUNT.earth) * 3) * (long / 3.2),
          ...([2.8 + b * 1.8, 0.8 + c * 1.1, 0.07 + d * 0.12, -aside] as const),
        );
      case "splash": {
        if (i >= 8) return thrown(c * 0.08, 3 + b * 2.6, 0.7 + c * 1.1, 0.07 + d * 0.1);
        // The ring that runs outwards over the water.
        const k = clamp(l / 0.7);
        const [turn, far] = [(i / 8) * Math.PI * 2, 0.2 + ease(k) * 1.5];
        const high = 0.12 * (1 - k);
        if (k >= 1) return GONE;
        return {
          at: [Math.cos(turn) * far, high / 2, Math.sin(turn) * far],
          size: [far * 0.3, high, far * 0.3],
          turn: [0, 0, 0],
        };
      }
      case "smoke": {
        const life = 1.3;
        const s = l - (i / COUNT.smoke) * Math.max(0.2, long - life * 0.6);
        if (s < 0 || s > life) return GONE;
        const k = s / life;
        const size = (0.28 + b * 0.35) * spring(clamp(k * 3)) * (1 - ease((k - 0.55) / 0.45));
        return {
          at: [Math.cos(around) * (0.15 + k * 0.5), k * 1.9, Math.sin(around) * (0.15 + k * 0.5)],
          size: [size, size, size],
          turn: [a * 6, b * 6, k],
        };
      }
      case "sparks": {
        const s = l - (i % 5) * (long / 5);
        const life = 0.22 + b * 0.2;
        if (s < 0 || s > life) return GONE;
        const [up, out] = [2 + c * 4 - GRAVITY * s, 3 + d * 3.5];
        const left = 1 - s / life;
        return {
          at: [
            Math.cos(around) * out * s,
            (2 + c * 4) * s - (GRAVITY / 2) * s * s,
            Math.sin(around) * out * s,
          ],
          // A streak along its own way.
          size: [0.5 * left, 0.08 * left, 0.08 * left],
          turn: [0, -around, Math.atan2(up, out)],
        };
      }
      case "tears": {
        // Out of both eyes in turn, down the cheek, and off. Seen from the face: x to its side, z forward.
        const life = 1.1;
        const s = (l + (i / COUNT.tears) * life * 1.01) % life;
        if (l > long || l < ((i % 5) / 5) * 0.8) return GONE;
        const k = s / life;
        const size = 0.085 * spring(clamp(k * 5)) * clamp((1 - k) * 6);
        const falls = Math.max(0, k - 0.55);
        return {
          at: [
            (i % 2 ? 1 : -1) * (0.19 + k * 0.05),
            -0.08 - k * 0.42 - falls ** 2 * 3,
            0.02 + falls * 0.2,
          ],
          size: [size, size * 1.45, size],
          turn: [0, 0, 0],
        };
      }
      case "sweat": {
        // Drops jump off the temples, a few at a time.
        const life = 0.55;
        const s = (l + (i % 3) * (life / 3)) % life;
        if (l > long || l < 0) return GONE;
        const side = i % 2 ? 1 : -1;
        const k = s / life;
        const size = 0.1 * Math.sin(Math.PI * clamp(k * 1.05));
        return {
          at: [side * (0.5 + k * (0.35 + a * 0.3)), 0.25 + b * 0.35 + k * 0.4 - k * k * 0.55, 0.1],
          size: [size * 0.8, size * 1.5, size * 0.8],
          turn: [0, 0, side * -0.8],
        };
      }
    }
  };
  return Array.from({ length: COUNT[show] }, (_, i) => bit(i));
}
