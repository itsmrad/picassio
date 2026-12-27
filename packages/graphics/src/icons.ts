import { z } from "zod";
import { EASE } from "./ease.ts";
import ICONS from "./icons.json" with { type: "json" };
import { circle, line, type Point, panel } from "./shapes.ts";
import type { Box, Stage } from "./stage.ts";
import { cut } from "./template.ts";

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as [IconName, ...IconName[]];

/** How many edits turn one word into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(
        Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    row = next;
  }
  return row[b.length]!;
}

/** The names most like a wrong one, for a message that can be acted on. */
export function nearest(wrong: string, names: readonly string[], count = 5): string[] {
  const asked = cut(wrong).toLowerCase();
  const score = (name: string) => {
    const known = name.toLowerCase();
    const inside = known.includes(asked) || asked.includes(known);
    return distance(asked, known) - (inside ? 100 : 0);
  };
  return [...names].sort((a, b) => score(a) - score(b)).slice(0, count);
}

export const Icon = z.enum(ICON_NAMES, {
  error: (issue) =>
    `there is no icon called "${cut(String(issue.input))}". Close to it: ${nearest(String(issue.input), ICON_NAMES).join(", ")}`,
});

const points = new Map<IconName, Point[][]>();

/** Strokes of an icon on a square from 0 to 1. */
function strokesOf(name: IconName): Point[][] {
  let strokes = points.get(name);
  if (!strokes) {
    strokes = ICONS[name].split("|").map((stroke) =>
      stroke.split(" ").map((pair) => {
        const [x, y] = pair.split(",").map(Number);
        return { x: x! / 1200, y: y! / 1200 };
      }),
    );
    points.set(name, strokes);
  }
  return strokes;
}

/** Draws an icon as if by pen, as far as `progress`. */
export function icon(
  s: Stage,
  name: IconName,
  box: Box,
  { color = s.colors.ink, progress = 1, weight = 1 } = {},
) {
  const size = Math.min(box.w, box.h);
  const x = box.x + (box.w - size) / 2;
  const y = box.y + (box.h - size) / 2;
  const width = (size / 12) * weight * (s.theme.shape.line > 6 ? 1.2 : 1);
  for (const stroke of strokesOf(name))
    line(
      s,
      stroke.map((p) => ({ x: x + p.x * size, y: y + p.y * size })),
      { color, width, progress, rough: size < 120 * s.u ? 0.25 : 0.5 },
    );
}

/** An icon on a filled shape that pops in: a disc, or a plate in square-cornered looks. */
export function badge(
  s: Stage,
  name: IconName,
  at: Point,
  radius: number,
  { fill = s.colors.accent, color = s.textOn(fill), from = -Infinity } = {},
) {
  const grown = from === -Infinity ? 1 : s.arrive(from, 420);
  if (grown <= 0) return;
  const r = radius * grown;
  const { ctx } = s;
  if (s.theme.shape.radius < 4) panel(s, { x: at.x - r, y: at.y - r, w: r * 2, h: r * 2 }, fill);
  else {
    ctx.fillStyle = fill;
    circle(ctx, at.x, at.y, r);
    ctx.fill();
  }
  const size = r * 1.14;
  icon(
    s,
    name,
    { x: at.x - size / 2, y: at.y - size / 2, w: size, h: size },
    { color, progress: from === -Infinity ? 1 : EASE.soft(s.progress(from + s.after(140), 520)) },
  );
}
