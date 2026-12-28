import { regrade, type Tones } from "./grade.ts";
import { clamp, mean, quantile } from "./measure/numbers.ts";
import { luma } from "./measure/scan.ts";

/** Brings shots of different origin to one look, with the colour settings that every clip has. */

/** Colours from a few small pictures of one shot, three bytes each, without any colour settings. */
export type Colors = Uint8Array;
type Rgb = [number, number, number];

export interface Seen {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
}

export const PLAIN: Tones = { brightness: 0, contrast: 0, saturation: 0, temperature: 0 };
/** Shots nearer than this look like one film already. */
export const NEAR = 0.05;
/** Part of the way, and never far: a night stays dark, and snow stays bright. */
const STRENGTH = 0.85;
export const FURTHEST: Seen = { brightness: 0.1, contrast: 0.15, saturation: 0.12, warmth: 0.12 };
/** The most that a setting is moved. */
const MOST: Tones = { brightness: 0.35, contrast: 0.25, saturation: 0.4, temperature: 0.45 };
/** Below and above, a shot is a black or white card, and its light is what it says. */
const DARK = 0.08;
const BRIGHT = 0.92;
/** Red over blue that a warm light alone gives to a gray wall. */
const A_LITTLE = 0.25;

export function lookOf(colors: Colors, tones = PLAIN): Seen {
  const [light, strength, warmth]: number[][] = [[], [], []];
  for (let i = 0; i < colors.length; i += 3) {
    const [r, g, b] = regrade(colors.subarray(i, i + 3), tones);
    light!.push(luma(r, g, b) / 255);
    strength!.push((Math.max(r, g, b) - Math.min(r, g, b)) / 255);
    // The light colours all things a little. A blue sky or a red car counts no more than that.
    warmth!.push(clamp((r - b) / 255, -A_LITTLE, A_LITTLE));
  }
  return {
    brightness: mean(light!),
    contrast: quantile(light!, 0.95) - quantile(light!, 0.05),
    saturation: mean(strength!),
    warmth: mean(warmth!),
  };
}

/** How different two shots look. A wrong warmth is seen first. */
export const apart = (a: Seen, b: Seen) =>
  Math.abs(a.brightness - b.brightness) +
  0.5 * Math.abs(a.contrast - b.contrast) +
  Math.abs(a.saturation - b.saturation) +
  2 * Math.abs(a.warmth - b.warmth);

/** The shot that is nearest to all others: with it as the example, the least has to change. */
export function mostTypical<T extends { look: Seen; ms: number }>(shots: T[]): T | undefined {
  const far = (shot: T) => shots.reduce((sum, s) => sum + s.ms * apart(shot.look, s.look), 0);
  return shots
    .map((shot) => ({ shot, far: far(shot) }))
    .sort((a, b) => a.far - b.far || b.shot.ms - a.shot.ms)[0]?.shot;
}

/**
 * The settings that bring a shot nearer to `like`, or null when it is near already or none helps. Skin
 * in the shot stays natural. A drawing keeps its light and contrast: its paper is white because
 * somebody chose that, and there are words on it.
 */
export function matchTo(colors: Colors, like: Seen, { isDrawn = false } = {}): Tones | null {
  const look = lookOf(colors);
  const before = apart(look, like);
  if (before < NEAR) return null;
  const goal = { ...look };
  for (const key of ["brightness", "contrast", "saturation", "warmth"] as const) {
    const most = FURTHEST[key];
    goal[key] += clamp((like[key] - look[key]) * STRENGTH, -most, most);
  }
  const keepsLight = isDrawn || look.brightness < DARK || look.brightness > BRIGHT;
  const settings = (
    keepsLight
      ? ["temperature", "saturation"]
      : ["temperature", "brightness", "contrast", "saturation"]
  ) as (keyof Tones)[];
  const skin = skinIn(colors);
  // Of two that do the same, the smaller change is better.
  const miss = (tones: Tones) =>
    apart(lookOf(colors, tones), goal) +
    0.02 * settings.reduce((sum, key) => sum + Math.abs(tones[key]), 0);

  let best = { tones: PLAIN, miss: miss(PLAIN) };
  for (const step of [0.16, 0.08, 0.04, 0.02, 0.01]) {
    for (let moved = true; moved; ) {
      moved = false;
      for (const key of settings) {
        for (const by of [step, -step]) {
          const value = Math.round((best.tones[key] + by) * 100) / 100;
          const tones = { ...best.tones, [key]: value };
          if (Math.abs(value) > MOST[key]) continue;
          if (skin && !staysNatural(skin, regrade(skin, tones))) continue;
          const now = miss(tones);
          if (now >= best.miss - 1e-6) continue;
          best = { tones, miss: now };
          moved = true;
        }
      }
    }
  }
  return apart(lookOf(colors, best.tones), like) < before * 0.9 ? best.tones : null;
}

/** A shot with less skin than this has no person who matters in it. */
const LEAST_SKIN = 0.02;
/** In degrees, for a colour with more red than blue. */
const hue = ([r, g, b]: Rgb) => (60 * (g - b)) / Math.max(1, r - b);

/**
 * The usual colour of the skin in a shot, or null. Skin of every tone has nearly the same hue, and only
 * its light differs.
 * shortcut: wood and sand can count as skin, which only makes the change gentler. Look for faces instead
 * when that holds back too many shots.
 */
export function skinIn(colors: Colors): Rgb | null {
  const skin: Rgb[] = [];
  for (let i = 0; i < colors.length; i += 3) {
    const [r, g, b] = [colors[i]!, colors[i + 1]!, colors[i + 2]!];
    // A nearly gray wall in warm light has the hue of skin, but not its colour.
    if (!(r > g && g > b && r > 40 && r - b > 0.15 * r && hue([r, g, b]) < 36)) continue;
    const blue = 128 - 0.169 * r - 0.331 * g + 0.5 * b;
    const red = 128 + 0.5 * r - 0.419 * g - 0.081 * b;
    if (blue > 77 && blue < 127 && red > 133 && red < 173) skin.push([r, g, b]);
  }
  if ((3 * skin.length) / colors.length < LEAST_SKIN) return null;
  return [0, 1, 2].map((c) => mean(skin.map((rgb) => rgb[c]!))) as Rgb;
}

/** Skin lies between these hues. */
const SKIN_HUES = [12, 32] as const;
const offHue = (rgb: Rgb) => Math.max(SKIN_HUES[0] - hue(rgb), hue(rgb) - SKIN_HUES[1], 0);

/** Whether a face keeps its hue, its light, and its colour well enough to look like the same person. */
export function staysNatural(before: Rgb, after: Rgb): boolean {
  const kept = (from: number, to: number, most: number) => to < from * most && to > from / most;
  const [r, , b] = after;
  if (r <= b || r > 250) return false;
  // Of a face that was yellow or red from its lamp, a hue nearer to skin is a better one.
  const hueIsKept = Math.abs(hue(after) - hue(before)) <= 5 || offHue(after) < offHue(before);
  return (
    hueIsKept &&
    kept(luma(...before), luma(...after), 1.3) &&
    kept(before[0] - before[2], r - b, 1.35)
  );
}
