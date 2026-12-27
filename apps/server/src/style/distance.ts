import { describe, FIELD_KEYS, type FieldKey, type StyleValues } from "./fields.ts";
import { fromHex } from "./measure/color.ts";
import { clamp, mean, round } from "./measure/numbers.ts";
import { colorDistance } from "./measure/text.ts";

/** How far apart two styles are: 0 is the same, 1 is as different as it gets. */

export interface Distance {
  total: number;
  /** Fields both styles have, the ones that add most to the total first. */
  fields: Array<{ key: FieldKey; label: string; distance: number; weight: number }>;
}

/** Two colours this far apart in red, green, and blue look unrelated. */
const COLOR_FAR = 160;

/** `most` above 1 also tells values apart that are both as different as it gets. */
export function distance(a: StyleValues, b: StyleValues, keys = FIELD_KEYS, most = 1): Distance {
  const bothCaptioned = a["captions.on"] !== false && b["captions.on"] !== false;
  const bothMusic = a["music.on"] !== false && b["music.on"] !== false;
  const fields = keys.flatMap((key) => {
    const { label, weight } = describe(key);
    const skip =
      (key.startsWith("captions.") && key !== "captions.on" && !bothCaptioned) ||
      (key.startsWith("music.") && key !== "music.on" && !bothMusic);
    if (!weight || skip || a[key] === undefined || b[key] === undefined) return [];
    return [{ key, label, weight, distance: round(between(key, a[key], b[key], most)) }];
  });
  const weights = fields.reduce((t, f) => t + f.weight, 0);
  const total = fields.reduce((t, f) => t + f.weight * f.distance, 0) / (weights || 1);
  return {
    total: round(total),
    fields: fields.sort((x, y) => y.weight * y.distance - x.weight * x.distance),
  };
}

function between(key: FieldKey, a: unknown, b: unknown, most: number): number {
  const { combine, far = 1 } = describe(key);
  if (combine === "mix") {
    const [x, y] = [a, b] as Array<Record<string, number>>;
    const kinds = new Set([...Object.keys(x!), ...Object.keys(y!)]);
    return clamp([...kinds].reduce((t, k) => t + Math.abs((x![k] ?? 0) - (y![k] ?? 0)), 0) / 2);
  }
  if (combine === "curve") {
    const [x, y] = [a, b] as number[][];
    return clamp(mean(x!.map((v, i) => Math.abs(v - y![i]!))) / far);
  }
  if (combine === "palette") {
    const [x, y] = [a, b].map((v) => (Array.isArray(v) ? v : [v])) as Array<Array<string | null>>;
    const nearest = (from: typeof x, to: typeof y) =>
      mean(from!.map((c) => Math.min(...to!.map((d) => colorsApart(c, d)))));
    return (nearest(x, y) + nearest(y, x)) / 2;
  }
  if (typeof a === "number" && typeof b === "number") {
    // The same music can be counted at half or double speed.
    const options = key === "music.bpm" ? [b, b * 2, b / 2] : [b];
    return clamp(Math.min(...options.map((v) => Math.abs(a - v))) / far, 0, most);
  }
  return a === b ? 0 : 1;
}

function colorsApart(a: string | null, b: string | null): number {
  if (!a || !b) return a === b ? 0 : 1;
  return clamp(colorDistance(fromHex(a), fromHex(b)) / COLOR_FAR);
}
