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

/** Part of the way to the style. All the way would also copy what the reference happens to show. */
const STRENGTH = 0.8;
/** Measured change for a full step of the renderer's own effect. */
const TINT = 0.4;
/** More than this turns skin and white walls green or orange. */
const MOST_TINT = 0.35;
const VIGNETTE = 0.68;
const GRAIN = 0.9;

export function gradeFor(look: PictureLook, style: StyleValues): Grade {
  const toward = (have: number, want: number | undefined) =>
    want === undefined ? have : have + (want - have) * STRENGTH;
  const brightness = toward(look.brightness, style["color.brightness"]);
  const contrast = toward(look.contrast, style["color.contrast"]);
  const saturation = toward(look.saturation, style["color.saturation"]);
  const warmth = toward(look.warmth, style["color.warmth"]);

  // The renderer multiplies by 1 + brightness, then stretches around the middle by 1 + contrast.
  const range = clamp(contrast / Math.max(0.05, look.contrast), 0.5, 2);
  const stretch = clamp(2 * (look.brightness * range + 0.5 - brightness), 0.7, 1.5);
  const gain = clamp(range / stretch, 0.65, 1.5);
  const strength = clamp(
    saturation / Math.max(0.02, look.saturation * gain * stretch),
    look.saturation < 0.03 ? 1 : 0.15,
    1.8,
  );
  const tint = (warmth - look.warmth * gain * stretch * strength) / (TINT * brightness || 1);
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
