import { mix } from "./color.ts";
import { EASE, lerp } from "./ease.ts";
import type { Box, Stage } from "./stage.ts";
import { layout, type TextOptions, text } from "./text.ts";

/** How a value is written. */
export interface Unit {
  prefix?: string;
  suffix?: string;
  decimals?: number;
}

/** Decimals that show a value well: up to two, or more for a value under a tenth. */
export function decimalsIn(value: number): number {
  const size = Math.abs(value);
  // A small figure keeps two digits of its own: 0.014 is not 0.01, and never 0.00.
  if (size > 0 && size < 0.1) {
    const places = Math.min(12, 1 - Math.floor(Math.log10(size)));
    return size.toFixed(places).replace(/0+$/, "").length - 2;
  }
  return Math.min(2, (String(value).split(".")[1] ?? "").length);
}

const formats = new Map<string, Intl.NumberFormat>();

/** Writes with a number of decimals, or of digits in all when `short`, as in 1.44B. */
function format(value: number, digits: number, short = false, padded = !short): string {
  const key = `${digits} ${short} ${padded}`;
  let made = formats.get(key);
  if (!made) {
    const least = padded ? digits : undefined;
    made = new Intl.NumberFormat("en-US", {
      // No "-0" on the way up to zero.
      signDisplay: "negative",
      ...(short
        ? {
            notation: "compact",
            maximumSignificantDigits: digits,
            minimumSignificantDigits: least,
          }
        : { maximumFractionDigits: digits, minimumFractionDigits: least }),
    });
    formats.set(key, made);
  }
  return made.format(value);
}

/**
 * One way of writing for all the values that are seen together, so they line up and never flicker.
 * Values that differ never read the same. Ten million and more is always short, as in 1.44B.
 * A `steady` one keeps the zeros it counted with, as in $10.0B.
 */
export function writer(
  unit: Unit,
  values: number[],
  short = unit.decimals === undefined && Math.max(...values.map(Math.abs)) >= 1e7,
  steady = false,
): (value: number) => string {
  const exact = new Set(values);
  let digits = short ? 3 : (unit.decimals ?? Math.max(0, ...values.map(decimalsIn)));
  while (digits < 15 && new Set(values.map((v) => format(v, digits, short))).size < exact.size)
    digits++;
  return (value) => {
    // While a short figure counts, its zeros stay, or it would jump from side to side.
    const written = format(value, digits, short, steady || !short || !exact.has(value));
    const minus = written.startsWith("-") ? "-" : "";
    return `${minus}${unit.prefix ?? ""}${written.slice(minus.length)}${unit.suffix ?? ""}`;
  };
}

/** Round steps that cover a range with about `count` lines. */
export function ticks(low: number, high: number, count = 3): number[] {
  const span = high - low || Math.abs(high) || 1;
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((n) => n * power >= rough) ?? 10) * power;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: Math.max(2, last - first + 1) }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

/** The largest size at which every text fits its own box, so that texts of one kind look alike. */
export const sameSize = (s: Stage, texts: [string, Box][], options: TextOptions): number =>
  Math.min(...texts.map(([value, box]) => layout(s, value, box, options).size)) / s.u;

/** As `sameSize`, but fewer than half that are much longer get small alone: the others stay large. */
export function commonSize(s: Stage, texts: [string, Box][], options: TextOptions): number {
  const sizes = texts.map((text) => sameSize(s, [text], options)).sort((a, b) => a - b);
  for (let few = Math.ceil(sizes.length / 2) - 1; few > 0; few--)
    if (sizes[few - 1]! < sizes[few]! * 0.8) return sizes[few]!;
  return sizes[0]!;
}

/** Colours for the parts of a whole: the accent leads and the rest step back. */
export function partColors(s: Stage, count: number): string[] {
  const { accent, accent2, ink, bg, muted } = s.colors;
  return [accent, accent2, mix(ink, bg, 0.25), mix(muted, bg, 0.35), mix(muted, bg, 0.65)].slice(
    0,
    count,
  );
}

/**
 * Where the numbers come from, as it is written under them.
 * shortcut: other languages in Latin letters also get the English word, until a graphic knows its language.
 */
export const sourceWords = (source: string, beside: string): string =>
  /[^\p{Script=Latin}\p{Script=Common}\P{L}]/u.test(source + beside) ? source : `Source: ${source}`;

/** The sentence a chart proves, and where its numbers come from. Returns the space left for marks. */
export function chartFrame(s: Stage, title: string, source: string | undefined): Box {
  const { safe, u, colors } = s;
  const head = safe.h * s.pick(0.2, 0.19, 0.2);
  const foot = source ? 50 * u : 0;
  text(
    s,
    title,
    { ...safe, h: head },
    { role: "title", max: s.pick(84, 84, 70), min: 40, maxLines: s.pick(2, 3, 3), valign: "top" },
    { at: 60 },
  );
  if (source)
    text(
      s,
      sourceWords(source, title),
      { ...safe, y: safe.y + safe.h - 40 * u, h: 40 * u },
      {
        role: "caption",
        maxLines: 1,
        align: s.rtl ? "right" : "left",
        valign: "bottom",
        color: colors.muted,
      },
      { at: s.after(700), enter: "fade" },
    );
  const top = safe.y + head + 34 * u;
  return { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - foot - top };
}

/** The time in which a figure moves to the value of a named stop. */
export interface Stop {
  value: number;
  fromMs: number;
  untilMs: number;
}

/**
 * A figure that goes from stop to stop. `stop` is the one it stands at, and is missing on the way:
 * then no name may be shown, or anyone who pauses there reads something false.
 */
export function figureAt(ms: number, stops: Stop[]): { value: number; stop?: number } {
  const i = stops.findLastIndex((stop) => ms >= stop.fromMs);
  if (i < 0) return { value: 0 };
  const { value, fromMs, untilMs } = stops[i]!;
  if (ms >= untilMs) return { value, stop: i };
  const from = stops[i - 1]?.value ?? 0;
  const between = lerp(from, value, EASE.inOut((ms - fromMs) / (untilMs - fromMs)));
  // On the way from nothing the first steps are too small to write.
  const least = from === 0 ? Math.abs(value) / 1000 : 0;
  return { value: Math.abs(between) < least ? 0 : between };
}
