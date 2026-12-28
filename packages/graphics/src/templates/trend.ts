import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix, readable } from "../color.ts";
import { chartFrame, ticks, writer } from "../data.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { circle, fillBox, line, type Point, trace } from "../shapes.ts";
import type { Box, Stage } from "../stage.ts";
import { cue, figure, template, words } from "../template.ts";
import { layout, type TextOptions, text } from "../text.ts";

const Content = z
  .strictObject({
    title: words(60).describe("the finding, as a sentence"),
    points: z
      .array(
        z.strictObject({
          x: words(10),
          y: figure,
          y2: figure.optional().describe("a second line"),
          note: words(30).optional(),
          cue,
        }),
      )
      .min(2)
      .max(24),
    name: words(18).optional(),
    name2: words(18).optional(),
    prefix: z.string().max(4).optional(),
    suffix: z.string().max(8).optional(),
    source: words(60).optional(),
  })
  .refine((c) => numbersIn(c.points)?.every((x, i, all) => !i || x > all[i - 1]!) ?? true, {
    path: ["points"],
    error:
      'the numbers along the bottom must grow from point to point. Sort the points, or write them in words, like "Jan"',
  })
  .refine((c) => c.points.filter((point) => point.y2 !== undefined).length !== 1, {
    path: ["points"],
    error:
      "only one point has a second value, and a line needs two. Give more points a second value, or leave it out",
  });
type Content = z.infer<typeof Content>;

/** The times as numbers, when all of them are. */
function numbersIn(points: { x: string }[]): number[] | null {
  const all = points.map(({ x }) =>
    /^-?[\d.,]+$/.test(x.trim()) ? Number(x.replaceAll(",", "")) : Number.NaN,
  );
  return all.some(Number.isNaN) ? null : all;
}

/** Where each point sits along the time axis, from 0 to the last index: by value when x is a number. */
function placesOf({ points }: Content): number[] {
  const end = points.length - 1;
  const at = numbersIn(points);
  return points.map((_, i) => (at ? ((at[i]! - at[0]!) / (at[end]! - at[0]!)) * end : i));
}

const noted = (c: Content) => c.points.flatMap((point, i) => (point.note ? [{ ...point, i }] : []));

export const trend = template({
  id: "trend",
  title: "Line chart",
  useFor: "Change over time, with one or two lines and notes on the moments that matter.",
  variants: {
    line: "the whole chart, drawn from left to right",
    ride: "the camera rides on the tip of the line, then pulls back",
    area: "a line with the space under it filled",
  },
  content: Content,
  example: {
    title: "Bees came back when the *hedges* did",
    points: [
      { x: "2008", y: 71 },
      { x: "2010", y: 58 },
      { x: "2012", y: 40 },
      { x: "2014", y: 26, note: "Last hedge removed" },
      { x: "2016", y: 24 },
      { x: "2018", y: 37, note: "First replanting" },
      { x: "2020", y: 55 },
      { x: "2022", y: 78 },
      { x: "2024", y: 96 },
    ],
    name: "Colonies",
    source: "County beekeepers' register",
  },
  minMs: 3000,
  idealMs: (c) => Math.max(5500, 3000 + 1500 * noted(c).length + 280 * c.title.split(/\s+/).length),
  items: noted,
  draw,
});

/** How far along the line the pen is, in points. It reaches each noted point as it is mentioned. */
function pen(s: Stage, c: Content, places: number[]): number {
  const notes = noted(c);
  const end = c.points.length - 1;
  const stops = [
    { at: Math.min(s.after(400), s.durationMs * 0.1), i: 0 },
    ...notes.map((note, k) => ({ at: s.moment(k, notes.length, 1500), i: places[note.i]! })),
  ];
  const last = stops.at(-1)!;
  if (last.i < end)
    stops.push({
      at: notes.length
        ? Math.min(
            s.durationMs - 600,
            Math.max(last.at + 700, last.at + (s.durationMs - last.at) * 0.45),
          )
        : s.durationMs * 0.6,
      i: end,
    });
  let at = 0;
  for (let k = 1; k < stops.length; k++) {
    const [a, b] = [stops[k - 1]!, stops[k]!];
    const p = clamp01((s.realMs - a.at) / Math.max(1, b.at - a.at));
    if (p <= 0) break;
    // Slows down at every note without stopping dead.
    at = p < 1 ? lerp(a.i, b.i, lerp(p, EASE.inOut(p), 0.7)) : b.i;
  }
  return at;
}

const AXIS = { role: "label", max: 34, min: 20, maxLines: 1, valign: "middle" } as const;
const VALUE = { role: "heading", max: 58, min: 24, maxLines: 1, valign: "bottom" } as const;
const NAME = { role: "label", max: 30, min: 18, maxLines: 1 } as const;

const fittedTo = (s: Stage) =>
  s.fitted
    ? {
        axis: { ...AXIS, max: 42, min: 24 },
        value: { ...VALUE, max: s.pick(92, 80, 80), min: 32 },
        name: { ...NAME, max: 42, min: 24 },
      }
    : { axis: AXIS, value: VALUE, name: NAME };

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, ctx } = s;
  const sizes = fittedTo(s);
  const room = chartFrame(s, c.title, c.source);
  const values = c.points.flatMap((p) => (p.y2 === undefined ? [p.y] : [p.y, p.y2]));
  const [least, most] = [Math.min(...values), Math.max(...values)];
  // From zero whenever that does not flatten the line, and always under a filled area.
  const zero = least > 0 && (s.variant === "area" || least < most * 0.6);
  const filled = s.variant === "area";
  const steps = ticks(
    zero ? 0 : filled ? Math.min(0, least) : least,
    filled ? Math.max(0, most) : most,
    s.pick(3, 4, 3),
  );
  const [low, high] = [steps[0]!, steps.at(-1)!];
  const write = writer(c, values);
  const axis = writer(c, steps);
  /** The width of the longest of some texts, up to a part of the chart. */
  const widest = (texts: string[], options: TextOptions, part: number) => {
    const longest = texts.reduce((a, b) => (b.length > a.length ? b : a), "");
    const space = { x: 0, y: 0, w: room.w * part, h: 100 * u };
    return longest ? layout(s, longest, space, options).box.w * 1.08 : 0;
  };
  const left = Math.max(70 * u, widest(steps.map(axis), sizes.axis, s.pick(0.16, 0.22)) + 22 * u);
  // Space on the right for the values and names that travel with the pen.
  const part = s.pick(0.24, 0.32);
  const right = Math.max(
    100 * u,
    widest(values.map(write), sizes.value, part),
    widest([c.name ?? "", c.name2 ?? ""], sizes.name, part),
  );
  const plot: Box = {
    x: room.x + left,
    y: room.y + 50 * u,
    w: room.w - left - right - 34 * u,
    h: room.h - 50 * u - 64 * u,
  };
  const end = c.points.length - 1;
  const places = placesOf(c);
  const at = pen(s, c, places);
  // Which part of the time axis fills the plot.
  const wide =
    s.variant === "ride"
      ? lerp(Math.min(1, 3.2 / end), 1, EASE.inOut(clamp01((at / end - 0.62) / 0.38)))
      : 1;
  const span = end * wide;
  const from = s.variant === "ride" ? Math.max(0, Math.min(end - span, at - span * 0.75)) : 0;
  const px = (place: number) => plot.x + ((place - from) / span) * plot.w;
  const py = (value: number) => plot.y + plot.h * (1 - (value - low) / (high - low || 1));

  const ground = steps.includes(0) ? 0 : low;
  steps.forEach((step, k) => {
    const y = py(step);
    const main = step === ground;
    line(
      s,
      [
        { x: plot.x, y },
        { x: plot.x + plot.w + 12 * u, y },
      ],
      {
        color: main ? colors.ink : alpha(colors.muted, 0.35),
        width: (main ? 5 : 2.5) * u,
        progress: s.grow(k * 70, 700),
        cap: "butt",
        rough: 0,
      },
    );
    text(
      s,
      axis(step),
      { x: room.x, y: y - 24 * u, w: left - 22 * u, h: 48 * u },
      { ...sizes.axis, align: "right", color: colors.muted },
      { at: 200 + k * 70, enter: "fade", prop: true },
    );
  });
  // As many time labels as fit without touching.
  let last = Number.POSITIVE_INFINITY;
  const labelled = new Set<number>();
  for (let i = end; i >= 0; i--)
    if (last - places[i]! >= span / (s.fitted ? s.pick(6, 2.9) : s.pick(6.5, 3.6))) {
      last = places[i]!;
      labelled.add(i);
    }
  c.points.forEach((point, i) => {
    const x = px(places[i]!);
    if (!labelled.has(i) || x < plot.x - 1 || x > plot.x + plot.w + 1) return;
    const w = (s.fitted ? 190 : 150) * u;
    text(
      s,
      point.x,
      { x: x - w / 2, y: plot.y + plot.h + 18 * u, w, h: 44 * u },
      { ...sizes.axis, align: "center", color: colors.muted },
      { at: 260, enter: "fade", prop: true },
    );
  });
  if (at <= 0) return;

  const series = [
    { key: "y2", color: mix(colors.accent2, colors.ink, 0.15), name: c.name2 },
    { key: "y", color: colors.accent, name: c.name },
  ] as const;
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.x - 14 * u, 0, s.w, s.h);
  ctx.clip();
  const tips: { y: number; x: number; value: number; color: string; name?: string; key: string }[] =
    [];
  for (const { key, color, name } of series) {
    const known = c.points.flatMap((p, i) =>
      p[key] === undefined ? [] : [{ i: places[i]!, value: p[key]! }],
    );
    if (known.length < 2) continue;
    const seen = known.filter((p) => p.i <= at);
    const next = known.find((p) => p.i > at);
    const before = seen.at(-1);
    if (!before) continue;
    const value = next
      ? lerp(before.value, next.value, (at - before.i) / (next.i - before.i))
      : before.value;
    const tip = { x: px(next ? at : before.i), y: py(value) };
    const path: Point[] = [...seen.map((p) => ({ x: px(p.i), y: py(p.value) })), tip];
    if (s.variant === "area" && key === "y") {
      trace(ctx, [...path, { x: tip.x, y: py(ground) }, { x: path[0]!.x, y: py(ground) }], true);
      ctx.fillStyle = alpha(colors.accent, 0.24);
      ctx.fill();
    }
    line(s, path, { color, width: (key === "y" ? 14 : 9) * u, rough: 0.5 });
    ctx.fillStyle = color;
    circle(ctx, tip.x, tip.y, (key === "y" ? 20 : 14) * u);
    ctx.fill();
    tips.push({ ...tip, value, color, name, key });
  }
  const now = places.map(px);
  const rest = places.map((place) => plot.x + (place / end) * plot.w);
  const reached = places.map((place) => place <= at + 0.02);
  const beside = { x: plot.x + plot.w + 20 * u, w: right + 14 * u, h: 110 * u };
  const taken = (["y", "y2"] as const).flatMap((key) => {
    const value = c.points[end]![key];
    return value === undefined ? [] : [{ ...beside, y: py(value) - 55 * u }];
  });
  notes(s, c, { now, rest, reached, taken, py, plot });
  ctx.restore();

  // Values ride beside the tips, one above the other when they meet.
  const height = (s.fitted ? 134 : 96) * u;
  tips.sort((a, b) => a.y - b.y);
  const highest = room.y;
  const lowest = plot.y + plot.h - 80 * u;
  const tops = tips.map((tip) => Math.max(highest, Math.min(lowest, tip.y - 50 * u)));
  if (tips.length === 2 && tops[1]! - tops[0]! < height) {
    const middle = (tops[0]! + tops[1]!) / 2;
    tops[0] = Math.max(highest, Math.min(lowest - height, middle - height / 2));
    tops[1] = tops[0] + height;
  }
  const tall = s.fitted ? 82 : 58;
  for (const [i, tip] of tips.entries()) {
    const main = tip.key === "y";
    const x = tip.x + 34 * u;
    const w = Math.max(60 * u, room.x + room.w - x);
    const y = tops[i]!;
    // Only the last value is there to be read. Until then it runs.
    const motion = { at: 0, enter: "none", prop: at < end } as const;
    text(
      s,
      write(tip.value),
      { x, y, w, h: tall * u },
      {
        ...sizes.value,
        max: main ? sizes.value.max : s.fitted ? 60 : 46,
        color: main ? readable(colors.accent, [colors.bg]) : colors.ink,
      },
      motion,
    );
    if (tip.name)
      text(
        s,
        tip.name,
        { x, y: y + (tall + 2) * u, w, h: (s.fitted ? 50 : 36) * u },
        { ...sizes.name, color: colors.muted },
        motion,
      );
  }
}

/** A flag on each moment that matters, on whichever side of the line has the most room. */
function notes(
  s: Stage,
  c: Content,
  chart: {
    /** Where each point is across the frame, now and once the whole chart is in view. */
    now: number[];
    rest: number[];
    /** Whether the pen has been there. */
    reached: boolean[];
    /** Space that other words need. */
    taken: Box[];
    py: (value: number) => number;
    plot: Box;
  },
) {
  const { now, rest, taken, py, plot } = chart;
  const { u, colors, ctx } = s;
  const all = noted(c);
  // The lines as they lie once the whole chart is in view, as points to stay clear of.
  const marks: Point[] = [];
  for (const key of ["y", "y2"] as const)
    for (let i = 1; i < c.points.length; i++) {
      const [a, b] = [c.points[i - 1]![key], c.points[i]![key]];
      if (a === undefined || b === undefined) continue;
      for (let k = 0; k < 8; k++)
        marks.push({ x: lerp(rest[i - 1]!, rest[i]!, k / 8), y: py(lerp(a, b, k / 8)) });
    }
  // The rings on the line count for more than the line itself.
  for (const note of all)
    marks.push(...Array.from({ length: 8 }, () => ({ x: rest[note.i]!, y: py(note.y) })));
  const stem = 32 * u;
  all.forEach((note, k) => {
    const options = {
      role: "label",
      max: s.fitted ? s.pick(48, 44, 44) : 40,
      min: 26,
      maxLines: 2,
      align: "center",
      valign: "middle",
      weight: 700,
    } as const;
    // One long word may be as wide as it needs to be. Other notes wrap into two lines.
    const longest = Math.max(...note.note!.split(/\s+/).map((word) => word.length));
    const room = s.fitted
      ? { x: 0, y: 0, w: Math.min(plot.w * (longest > 14 ? 0.7 : 0.46), 420 * u), h: 124 * u }
      : { x: 0, y: 0, w: Math.min(plot.w * 0.4, 330 * u), h: 100 * u };
    const size = layout(s, note.note!, room, options).box;
    const w = size.w + 16 * u;
    const { h } = size;
    const home = { x: rest[note.i]!, y: py(note.y) };
    // Where the line is steep, a flag stands clear of it on a longer pole.
    const stems = s.fitted ? [stem, stem * 2.4, stem * 4] : [stem];
    const ways = stems.flatMap((stem) =>
      [-1, 1].flatMap((up) =>
        [-0.5, -0.12, -0.88, 0.05, -1.05].map((side) => ({
          up,
          stem,
          x: side * w,
          y: up < 0 ? -stem - h - 10 * u : stem + 10 * u,
        })),
      ),
    );
    const cost = (way: (typeof ways)[0]) => {
      const box = { x: home.x + way.x, y: home.y + way.y, w, h };
      const inPlot =
        box.x >= plot.x - 20 * u &&
        box.x + w <= plot.x + plot.w + 150 * u &&
        box.y >= plot.y - 60 * u &&
        box.y + h <= plot.y + plot.h;
      const near = 16 * u;
      const hit = (p: Point) =>
        p.x > box.x - near &&
        p.x < box.x + w + near &&
        p.y > box.y - near &&
        p.y < box.y + h + near;
      const crowded = taken.some(
        (b) => box.x < b.x + b.w && b.x < box.x + w && box.y < b.y + b.h && b.y < box.y + h,
      );
      return marks.filter(hit).length + (inPlot ? 0 : 60) + (crowded ? 30 : 0);
    };
    const way = ways.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    taken.push({ x: home.x + way.x, y: home.y + way.y, w, h });

    if (!chart.reached[note.i]) return;
    const start = s.moment(k, all.length, 1500);
    const p = s.arrive(start, 420);
    const here = { x: now[note.i]!, y: home.y };
    if (p <= 0 || here.x < plot.x - 10 * u) return;
    ctx.fillStyle = colors.bg;
    circle(ctx, here.x, here.y, 17 * u * p);
    ctx.fill();
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 6 * u;
    ctx.stroke();
    line(
      s,
      [
        { x: here.x, y: here.y + way.up * 20 * u },
        { x: here.x, y: here.y + way.up * (way.stem + 8 * u) },
      ],
      { color: colors.ink, width: 4 * u, progress: s.grow(start + 80, 260), rough: 0 },
    );
    const box = { x: here.x + way.x, y: here.y + way.y, w, h };
    if (box.x < s.safe.x - 4 * u || box.x + w > s.safe.x + s.safe.w + 4 * u) return;
    fillBox(ctx, box, alpha(colors.bg, 0.8 * s.grow(start + s.after(160), 300)));
    text(s, note.note, box, options, { at: start + s.after(160), enter: "fade" });
  });
}
