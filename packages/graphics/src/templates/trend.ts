import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix, readable } from "../color.ts";
import { chartFrame, ticks, writer } from "../data.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { circle, fillBox, line, type Point, trace } from "../shapes.ts";
import type { Box, Stage } from "../stage.ts";
import { cue, figure, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z.strictObject({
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
});
type Content = z.infer<typeof Content>;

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
function pen(s: Stage, c: Content): number {
  const notes = noted(c);
  const end = c.points.length - 1;
  const stops = [
    { at: Math.min(s.after(400), s.durationMs * 0.1), i: 0 },
    ...notes.map((note, k) => ({ at: s.beat(k, notes.length, 1500), i: note.i })),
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
    // Slows down at every note without stopping dead.
    at += (b.i - a.i) * lerp(p, EASE.inOut(p), 0.7);
  }
  return at;
}

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, ctx } = s;
  const room = chartFrame(s, c.title, c.source);
  const values = c.points.flatMap((p) => (p.y2 === undefined ? [p.y] : [p.y, p.y2]));
  const [least, most] = [Math.min(...values), Math.max(...values)];
  // From zero whenever that does not flatten the line, and always under a filled area.
  const zero = least > 0 && (s.variant === "area" || least < most * 0.6);
  const steps = ticks(zero ? 0 : least, most, s.pick(3, 4, 3));
  const [low, high] = [steps[0]!, steps.at(-1)!];
  const write = writer(c, values);
  const axis = writer({ ...c, decimals: undefined }, steps);
  const left = 130 * u;
  // Space on the right for the value that travels with the pen.
  const plot: Box = {
    x: room.x + left,
    y: room.y + 50 * u,
    w: room.w - left - 170 * u,
    h: room.h - 50 * u - 64 * u,
  };
  const end = c.points.length - 1;
  const at = pen(s, c);
  // Which part of the time axis fills the plot.
  const wide =
    s.variant === "ride"
      ? lerp(Math.min(1, 3.2 / end), 1, EASE.inOut(clamp01((at / end - 0.62) / 0.38)))
      : 1;
  const span = end * wide;
  const from = s.variant === "ride" ? Math.max(0, Math.min(end - span, at - span * 0.75)) : 0;
  const px = (i: number) => plot.x + ((i - from) / span) * plot.w;
  const py = (value: number) => plot.y + plot.h * (1 - (value - low) / (high - low || 1));

  steps.forEach((step, k) => {
    const y = py(step);
    line(
      s,
      [
        { x: plot.x, y },
        { x: plot.x + plot.w + 12 * u, y },
      ],
      {
        color: k ? alpha(colors.muted, 0.35) : colors.ink,
        width: (k ? 2.5 : 5) * u,
        progress: s.grow(k * 70, 700),
        cap: "butt",
        rough: 0,
      },
    );
    text(
      s,
      axis(step),
      { x: room.x, y: y - 24 * u, w: left - 22 * u, h: 48 * u },
      {
        role: "label",
        max: 34,
        min: 20,
        maxLines: 1,
        align: "right",
        valign: "middle",
        color: colors.muted,
      },
      { at: 200 + k * 70, enter: "fade", prop: true },
    );
  });
  // As many time labels as fit without touching.
  const every = Math.ceil((span + 1) / s.pick(7, 4, 4));
  c.points.forEach((point, i) => {
    const x = px(i);
    if ((end - i) % every || x < plot.x - 1 || x > plot.x + plot.w + 1) return;
    const w = 150 * u;
    text(
      s,
      point.x,
      { x: x - w / 2, y: plot.y + plot.h + 18 * u, w, h: 44 * u },
      {
        role: "label",
        max: 34,
        min: 20,
        maxLines: 1,
        align: "center",
        valign: "middle",
        color: colors.muted,
      },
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
    const known = c.points.flatMap((p, i) => (p[key] === undefined ? [] : [{ i, value: p[key]! }]));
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
      trace(ctx, [...path, { x: tip.x, y: py(low) }, { x: path[0]!.x, y: py(low) }], true);
      ctx.fillStyle = alpha(colors.accent, 0.24);
      ctx.fill();
    }
    line(s, path, { color, width: (key === "y" ? 14 : 9) * u, rough: 0.5 });
    ctx.fillStyle = color;
    circle(ctx, tip.x, tip.y, (key === "y" ? 20 : 14) * u);
    ctx.fill();
    tips.push({ ...tip, value, color, name, key });
  }
  const rest = (i: number) => plot.x + (i / end) * plot.w;
  notes(s, c, at, px, rest, py, plot);
  ctx.restore();

  // Values ride beside the tips and push each other apart when they meet.
  if (tips.length === 2) {
    const [a, b] = tips as [(typeof tips)[0], (typeof tips)[0]];
    const gap = 96 * u - Math.abs(a.y - b.y);
    if (gap > 0) {
      const way = a.y < b.y ? -1 : 1;
      a.y += (way * gap) / 2;
      b.y -= (way * gap) / 2;
    }
  }
  for (const tip of tips) {
    const main = tip.key === "y";
    const x = tip.x + 34 * u;
    const w = Math.max(60 * u, room.x + room.w - x);
    const y = Math.max(room.y, Math.min(plot.y + plot.h - 80 * u, tip.y - 50 * u));
    text(
      s,
      write(tip.value),
      { x, y, w, h: 58 * u },
      {
        role: "heading",
        max: main ? 58 : 46,
        min: 24,
        maxLines: 1,
        valign: "bottom",
        color: main ? readable(colors.accent, [colors.bg]) : colors.ink,
      },
      { at: 0, enter: "none", prop: true },
    );
    if (tip.name)
      text(
        s,
        tip.name,
        { x, y: y + 60 * u, w, h: 36 * u },
        { role: "label", max: 30, min: 18, maxLines: 1, color: colors.muted },
        { at: 0, enter: "none", prop: true },
      );
  }
}

/** A flag on each moment that matters, on whichever side of the line has the most room. */
function notes(
  s: Stage,
  c: Content,
  at: number,
  px: (i: number) => number,
  rest: (i: number) => number,
  py: (value: number) => number,
  plot: Box,
) {
  const { u, colors, ctx } = s;
  const all = noted(c);
  // The lines as they lie once the whole chart is in view, as points to stay clear of.
  const marks: Point[] = [];
  for (const key of ["y", "y2"] as const)
    for (let i = 1; i < c.points.length; i++) {
      const [a, b] = [c.points[i - 1]![key], c.points[i]![key]];
      if (a === undefined || b === undefined) continue;
      for (let k = 0; k < 8; k++)
        marks.push({ x: lerp(rest(i - 1), rest(i), k / 8), y: py(lerp(a, b, k / 8)) });
    }
  // The rings on the line count for more than the line itself.
  for (const note of all)
    marks.push(...Array.from({ length: 8 }, () => ({ x: rest(note.i), y: py(note.y) })));
  const taken: Box[] = [];
  const stem = 32 * u;
  all.forEach((note, k) => {
    const options = {
      role: "label",
      max: 40,
      min: 26,
      maxLines: 2,
      align: "center",
      valign: "middle",
      weight: 700,
    } as const;
    const room = { x: 0, y: 0, w: Math.min(plot.w * 0.4, 330 * u), h: 100 * u };
    const size = layout(s, note.note!, room, options).box;
    const w = size.w + 16 * u;
    const { h } = size;
    const home = { x: rest(note.i), y: py(note.y) };
    const ways = [-1, 1].flatMap((up) =>
      [-0.5, -0.12, -0.88, 0.05, -1.05].map((side) => ({
        up,
        x: side * w,
        y: up < 0 ? -stem - h - 10 * u : stem + 10 * u,
      })),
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

    if (note.i > at + 0.02) return;
    const start = s.beat(k, all.length, 1500);
    const p = s.arrive(start, 420);
    const here = { x: px(note.i), y: home.y };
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
        { x: here.x, y: here.y + way.up * (stem + 8 * u) },
      ],
      { color: colors.ink, width: 4 * u, progress: s.grow(start + 80, 260), rough: 0 },
    );
    const box = { x: here.x + way.x, y: here.y + way.y, w, h };
    if (box.x < s.safe.x - 4 * u || box.x + w > s.safe.x + s.safe.w + 4 * u) return;
    fillBox(ctx, box, alpha(colors.bg, 0.8 * s.grow(start + s.after(160), 300)));
    text(s, note.note, box, options, { at: start + s.after(160), enter: "fade" });
  });
}
