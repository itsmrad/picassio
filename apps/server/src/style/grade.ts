import type { ColorAdjust } from "@picassio/core";
import type { StyleValues } from "./fields.ts";
import { clamp, round } from "./measure/numbers.ts";

/** Colour changes that bring footage closer to a style, and what they do to a picture. */

/** What `readColor` finds in a picture. */
export interface PictureLook {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  vignette: number;
  grain: number;
}
type Grade = Omit<ColorAdjust, "blur">;
export type Tones = Pick<Grade, "brightness" | "contrast" | "saturation" | "temperature">;

/**
 * Part of the way to the style, and never far: snow is bright and a wall is orange because of what
 * they are, not because of the edit.
 */
const STRENGTH = 0.7;
const FURTHEST = { brightness: 0.12, contrast: 0.15, saturation: 0.15, warmth: 0.06 };
/** Less colour than this is a choice: black and white. */
const COLORLESS = 0.03;
/** Measured change for a full step of the renderer's own effect. */
const TINT = 0.4;
/** More than this turns skin and white walls green or orange. */
const MOST_TINT = 0.25;
const VIGNETTE = 0.68;
const GRAIN = 0.9;

export function gradeFor(look: PictureLook, style: StyleValues): Grade {
  const toward = (key: keyof typeof FURTHEST) => {
    const [have, want] = [look[key], style[`color.${key}`]];
    const most = FURTHEST[key];
    return want === undefined ? have : have + clamp((want - have) * STRENGTH, -most, most);
  };
  const brightness = toward("brightness");
  const { gain, stretch } = tones(look, brightness, toward("contrast"));
  const colorless = (style["color.saturation"] ?? 1) < COLORLESS;
  const strength = colorless
    ? 0
    : clamp(
        toward("saturation") / Math.max(0.02, look.saturation * gain * stretch),
        look.saturation < COLORLESS ? 1 : 0.4,
        1.6,
      );
  const kept = look.warmth * gain * stretch * strength;
  const tint = colorless ? 0 : (toward("warmth") - kept) / (TINT * brightness || 1);
  const missing = (key: "vignette" | "grain") =>
    Math.max(0, (style[`color.${key}`] ?? 0) - look[key]);
  return {
    brightness: round(gain - 1),
    contrast: round(stretch - 1),
    saturation: round(strength - 1),
    temperature: round(clamp(tint, -MOST_TINT, MOST_TINT)),
    // Corners are often dark because of what is in them, so only a clear difference counts.
    vignette: missing("vignette") > 0.15 ? round(clamp(missing("vignette") / VIGNETTE, 0, 0.7)) : 0,
    grain: missing("grain") > 0.1 ? round(clamp(missing("grain") / GRAIN, 0, 0.6)) : 0,
  };
}

/**
 * The renderer multiplies by 1 + brightness, then stretches around the middle by 1 + contrast. The
 * two cannot always be met, and a wrong brightness is seen first.
 */
function tones(look: PictureLook, brightness: number, contrast: number) {
  let best = { gain: 1, stretch: 1, miss: Number.POSITIVE_INFINITY };
  for (let gain = 0.7; gain <= 1.4; gain += 0.02) {
    for (let stretch = 0.8; stretch <= 1.4; stretch += 0.02) {
      const light = (look.brightness * gain - 0.5) * stretch + 0.5;
      const range = look.contrast * gain * stretch;
      const changed = Math.abs(gain - 1) + Math.abs(stretch - 1);
      const miss = 2 * Math.abs(light - brightness) + Math.abs(range - contrast) + 0.02 * changed;
      if (miss < best.miss) best = { gain, stretch, miss };
    }
  }
  return best;
}

/** What footage with this look measures as after a grade. */
export function graded(look: PictureLook, grade: Grade): PictureLook {
  const stretch = 1 + grade.contrast;
  const total = (1 + grade.brightness) * stretch;
  const brightness = clamp((look.brightness * (1 + grade.brightness) - 0.5) * stretch + 0.5);
  const strength = total * (1 + grade.saturation);
  return {
    brightness,
    contrast: clamp(look.contrast * total),
    saturation: clamp(look.saturation * strength),
    warmth: clamp(look.warmth * strength + grade.temperature * TINT * brightness, -1, 1),
    vignette: clamp(look.vignette + grade.vignette * VIGNETTE),
    grain: clamp(look.grain + grade.grain * GRAIN),
  };
}

/** One colour as the renderer draws it with these settings. */
export function regrade(rgb: ArrayLike<number>, tones: Tones): [number, number, number] {
  const { brightness, contrast, saturation, temperature } = tones;
  const byte = (x: number) => clamp(x, 0, 255);
  const lit = (x: number) => byte((byte(x * (1 + brightness)) - 127.5) * (1 + contrast) + 127.5);
  const [r, g, b] = [lit(rgb[0]!), lit(rgb[1]!), lit(rgb[2]!)];
  const gray = 0.213 * r + 0.715 * g + 0.072 * b;
  const vivid = (x: number) => byte(gray + (x - gray) * (1 + saturation));
  const t = Math.abs(temperature);
  const [red, blue] = temperature > 0 ? [1, 1 - 0.4 * t] : [1 - 0.4 * t, 1];
  return [vivid(r) * red, vivid(g) * (1 - 0.1 * t), vivid(b) * blue];
}
