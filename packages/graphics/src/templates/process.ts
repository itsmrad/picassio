import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { badge, Icon } from "../icons.ts";
import { arcPoints, circle, line, type Point, panel } from "../shapes.ts";
import { inset, type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { text } from "../text.ts";

const Content = z.strictObject({
  heading: words(50).optional(),
  steps: z
    .array(z.strictObject({ text: words(36), icon: Icon.optional(), cue }))
    .min(2)
    .max(6),
});
type Content = z.infer<typeof Content>;

export const process = template({
  id: "process",
  title: "Process",
  useFor: "How something works or is done, step after step, joined by arrows.",
  variants: {
    flow: "steps joined by arrows",
    cycle: "steps around a circle, for something that repeats",
  },
  content: Content,
  example: {
    heading: "Where rain comes from",
    steps: [
      { text: "The sun warms the sea", icon: "sun" },
      { text: "Water rises as vapour", icon: "waves" },
      { text: "It cools into cloud", icon: "cloud" },
      { text: "Rain runs back to the sea", icon: "cloud-rain" },
    ],
  },
  minMs: 2800,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  items: (c) => c.steps,
  suits: (c) => (c.steps.length > 2 ? ["flow", "cycle"] : ["flow"]),
  draw(s, c) {
    if (s.variant === "cycle") cycle(s, c);
    else flow(s, c);
  },
});

/** A step without an icon shows its number instead. */
function mark(
  s: Stage,
  c: Content,
  i: number,
  at: Point,
  radius: number,
  from: number,
  fill: string,
) {
  const step = c.steps[i]!;
  if (step.icon) return badge(s, step.icon, at, radius, { from, fill });
  const r = radius * s.arrive(from, 420);
  s.ctx.fillStyle = fill;
  circle(s.ctx, at.x, at.y, r);
  s.ctx.fill();
  text(
    s,
    String(i + 1),
    { x: at.x - radius, y: at.y - radius, w: radius * 2, h: radius * 2 },
    {
      role: "title",
      max: (radius * 1.15) / s.u,
      min: 20,
      maxLines: 1,
      align: "center",
      valign: "middle",
      color: s.textOn(fill),
      on: fill,
    },
    { at: from + s.after(120), enter: "fade" },
  );
}

function flow(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe } = s;
  const count = c.steps.length;
  const wide = s.shape === "wide";
  const [head, body] = split(
    safe,
    "rows",
    [c.heading ? s.pick(0.22, 0.16, 0.18) : 0.001, 1],
    30 * u,
  );
  if (c.heading)
    text(
      s,
      c.heading,
      head!,
      { role: "title", max: 92, maxLines: 2, valign: "middle" },
      { at: 60 },
    );
  // Wide frames read left to right, in two rows when there are many steps.
  const perRow = wide ? (count > 4 ? 3 : count) : 1;
  const rows = Math.ceil(count / perRow);
  const lanes = split(body!, "rows", Array(rows).fill(1), wide ? 40 * u : 26 * u);
  const cells = c.steps.map((_, i) => {
    const row = Math.floor(i / perRow);
    return split(lanes[row]!, "columns", Array(perRow).fill(1), 100 * u)[i % perRow]!;
  });
  c.steps.forEach((step, i) => {
    const at = s.beat(i, count);
    const cell = cells[i]!;
    const before = cells[i - 1];
    if (before) {
      const p = s.grow(at - s.after(260), 380);
      const sameRow = Math.abs(before.y - cell.y) < 1;
      const gap = 14 * u;
      const points = !wide
        ? [
            { x: cell.x + 90 * u, y: before.y + before.h - 4 * u },
            { x: cell.x + 90 * u, y: cell.y + 4 * u },
          ]
        : sameRow
          ? [
              { x: before.x + before.w + gap, y: before.y + before.h / 2 },
              { x: cell.x - gap, y: cell.y + cell.h / 2 },
            ]
          : [
              { x: before.x + before.w / 2, y: before.y + before.h },
              { x: before.x + before.w / 2, y: before.y + before.h + 20 * u },
              { x: cell.x + cell.w / 2, y: before.y + before.h + 20 * u },
              { x: cell.x + cell.w / 2, y: cell.y },
            ];
      line(s, points, { color: colors.accent, width: 9 * u, progress: p, arrow: true });
    }
    if (s.t < at) return;
    const focus = s.attention(i, count);
    const grown = s.arrive(at, 460);
    const card = inset(cell, (cell.w * (1 - grown)) / 2, (cell.h * (1 - grown)) / 2);
    panel(s, card, colors.surface, mix(colors.surface, colors.accent, focus));
    const fill = mix(colors.muted, colors.accent, focus);
    const color = mix(colors.muted, colors.ink, focus);
    if (wide) {
      const tall = cell.h > cell.w * 0.75;
      const radius = Math.min(cell.w * 0.24, cell.h * (tall ? 0.18 : 0.24));
      const pad = 30 * u;
      const top = tall ? cell.h * 0.12 : pad * 0.8;
      mark(s, c, i, { x: cell.x + cell.w / 2, y: cell.y + top + radius }, radius, at + 80, fill);
      const from = top + radius * 2 + 18 * u;
      text(
        s,
        step.text,
        { x: cell.x + pad, y: cell.y + from, w: cell.w - pad * 2, h: cell.h - from - pad * 0.8 },
        {
          role: "body",
          max: 56,
          weight: 600,
          align: "center",
          valign: "middle",
          color,
          on: colors.surface,
        },
        { at: at + s.after(200) },
      );
    } else {
      const radius = Math.min(cell.h * 0.34, 74 * u);
      mark(s, c, i, { x: cell.x + 32 * u + radius, y: cell.y + cell.h / 2 }, radius, at + 80, fill);
      const left = 32 * u + radius * 2 + 32 * u;
      text(
        s,
        step.text,
        { x: cell.x + left, y: cell.y + 10 * u, w: cell.w - left - 26 * u, h: cell.h - 20 * u },
        {
          role: "body",
          max: 60,
          weight: 600,
          valign: "middle",
          maxLines: 3,
          color,
          on: colors.surface,
        },
        { at: at + s.after(200) },
      );
    }
  });
}

function cycle(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, safe } = s;
  const count = c.steps.length;
  const wide = s.shape === "wide";
  const [words, ringBox] = wide
    ? split(safe, "columns", [1, 1.05], 70 * u)
    : (split(safe, "rows", [1.5, 1], 40 * u).reverse() as [typeof safe, typeof safe]);
  const size = Math.min(ringBox!.w, ringBox!.h);
  const cx = ringBox!.x + ringBox!.w / 2;
  const cy = ringBox!.y + ringBox!.h / 2;
  const radius = Math.min(size * 0.15, 96 * u);
  const ring = size / 2 - radius * 1.12;
  const angle = (i: number) => -Math.PI / 2 + (i / count) * Math.PI * 2;
  const now = Math.max(0, s.current(count));
  const gap = (radius * 1.35) / ring;
  for (let i = 0; i < count; i++) {
    const next = i + 1 < count ? s.beat(i + 1, count) : s.beat(count - 1, count) + 700;
    line(s, arcPoints(cx, cy, ring, angle(i) + gap, angle(i + 1) - gap), {
      color: colors.accent,
      width: 11 * u,
      progress: s.grow(next - s.after(420), 520),
      arrow: true,
    });
  }
  c.steps.forEach((_, i) => {
    const at = s.beat(i, count);
    if (s.t < at) return;
    const focus = s.attention(i, count);
    const here = { x: cx + Math.cos(angle(i)) * ring, y: cy + Math.sin(angle(i)) * ring };
    mark(
      s,
      c,
      i,
      here,
      radius * (0.86 + 0.18 * focus),
      at,
      mix(colors.muted, colors.accent, focus),
    );
  });
  const [head, body] = split(words!, "rows", [c.heading ? 0.34 : 0.001, 1], 26 * u);
  if (c.heading)
    text(
      s,
      c.heading,
      head!,
      { role: "heading", maxLines: 2, valign: "bottom", color: colors.muted },
      { at: 60 },
    );
  const start = now ? s.beat(now, count) : Math.min(200, s.beat(0, count));
  text(
    s,
    c.steps[now]!.text,
    body!,
    { role: "title", max: s.pick(132, 108, 84), maxLines: 4, valign: "top" },
    { at: start + s.after(100) },
  );
}
