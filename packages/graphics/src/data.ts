import { mix } from "./color.ts";
import type { Box, Stage } from "./stage.ts";
import { text } from "./text.ts";

/** How a value is written. */
export interface Unit {
  prefix?: string;
  suffix?: string;
  decimals?: number;
}

/** Decimals that show a value well: up to two, or more when it would round to zero. */
export function decimalsIn(value: number): number {
  const size = Math.abs(value);
  // A tiny figure keeps two digits of its own, because 0.00 would be wrong.
  if (size > 0 && size < 0.01) {
    const places = Math.min(12, 1 - Math.floor(Math.log10(size)));
    return size.toFixed(places).replace(/0+$/, "").length - 2;
  }
  return Math.min(2, (String(value).split(".")[1] ?? "").length);
}

/** One way of writing for all the values of a chart, so they line up and never flicker. */
export function writer(unit: Unit, values: number[]): (value: number) => string {
  const decimals = unit.decimals ?? Math.max(0, ...values.map(decimalsIn));
  const format = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    notation: Math.max(...values.map(Math.abs)) >= 1e7 ? "compact" : "standard",
  });
  return (value) => `${unit.prefix ?? ""}${format.format(value)}${unit.suffix ?? ""}`;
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

/** Colours for the parts of a whole: the accent leads and the rest step back. */
export function partColors(s: Stage, count: number): string[] {
  const { accent, accent2, ink, bg, muted } = s.colors;
  return [accent, accent2, mix(ink, bg, 0.25), mix(muted, bg, 0.35), mix(muted, bg, 0.65)].slice(
    0,
    count,
  );
}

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
      `Source: ${source}`,
      { ...safe, y: safe.y + safe.h - 40 * u, h: 40 * u },
      { role: "caption", maxLines: 1, valign: "bottom", color: colors.muted },
      { at: s.after(700), enter: "fade" },
    );
  const top = safe.y + head + 34 * u;
  return { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - foot - top };
}
