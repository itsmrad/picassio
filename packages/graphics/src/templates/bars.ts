import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { chartFrame, writer } from "../data.ts";
import { clamp01, EASE } from "../ease.ts";
import { fillBox } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, figure, readingMs, template, words } from "../template.ts";
import { text } from "../text.ts";

const Content = z.strictObject({
  title: words(60).describe("the finding, as a sentence"),
  bars: z
    .array(
      z.strictObject({
        label: words(20),
        value: figure.min(0),
        highlight: z.boolean().optional(),
        cue,
      }),
    )
    .min(2)
    .max(8),
  prefix: z.string().max(4).optional(),
  suffix: z.string().max(8).optional(),
  source: words(60).optional(),
});
type Content = z.infer<typeof Content>;

export const bars = template({
  id: "bars",
  title: "Bar chart",
  useFor: "Comparing amounts. One bar can be highlighted.",
  variants: {
    columns: "bars that grow upward",
    rows: "bars that grow to the right, best for long labels",
  },
  content: Content,
  example: {
    title: "One cup of coffee takes a *bathtub* of water",
    bars: [
      { label: "Tea", value: 27 },
      { label: "Beer", value: 74 },
      { label: "Wine", value: 109 },
      { label: "Coffee", value: 132, highlight: true },
    ],
    suffix: " l",
    source: "Water used to grow the crop, per serving",
  },
  minMs: 2600,
  idealMs: (c) => Math.max(4000, readingMs({ title: c.title, bars: c.bars }) + 600),
  items: (c) => c.bars,
  suits: (c) =>
    c.bars.length > 6 || c.bars.some((bar) => bar.label.length > 12)
      ? ["rows"]
      : ["columns", "rows"],
  draw(s, c) {
    backdrop(s, "plain");
    const room = chartFrame(s, c.title, c.source);
    const write = writer(
      c,
      c.bars.map((bar) => bar.value),
    );
    const most = Math.max(...c.bars.map((bar) => bar.value)) || 1;
    if (s.variant === "rows") rows(s, c, room, write, most);
    else columns(s, c, room, write, most);
  },
});

function look(s: Stage, c: Content, i: number) {
  const count = c.bars.length;
  const at = s.beat(i, count, 500);
  const chosen = c.bars.some((bar) => bar.highlight);
  const lead = chosen ? (c.bars[i]!.highlight ?? false) : true;
  const { colors } = s;
  // With one bar chosen the others step back, and the chosen one flares up once all are drawn.
  const flare = chosen && lead ? s.grow(s.beat(count - 1, count, 500) + 500, 400) : 0;
  return {
    at,
    lead,
    flare,
    grown: s.arrive(at, 760),
    counted: EASE.out(clamp01((s.realMs - at) / 900)),
    fill: lead ? colors.accent : mix(colors.muted, colors.bg, 0.3),
  };
}

function columns(s: Stage, c: Content, room: Box, write: (n: number) => string, most: number) {
  const { u, colors, ctx } = s;
  const count = c.bars.length;
  const foot = 86 * u;
  const top = 92 * u;
  const base = room.y + room.h - foot;
  const cells = split(
    room,
    "columns",
    c.bars.map(() => 1),
    (count > 5 ? 18 : 40) * u,
  );
  const radius = Math.min(s.theme.shape.radius, 20) * u;
  c.bars.forEach((bar, i) => {
    const cell = cells[i]!;
    const { at, grown, counted, fill, flare } = look(s, c, i);
    if (s.t < at) return;
    const width = Math.min(cell.w, 300 * u);
    const full = (room.h - foot - top) * (bar.value / most);
    const height = Math.max(4 * u, full * grown);
    const x = cell.x + (cell.w - width) / 2;
    ctx.save();
    // Only the top corners are round: the bar stands on the line.
    ctx.beginPath();
    ctx.roundRect(x, base - height, width, height, [radius, radius, 0, 0]);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
    text(
      s,
      write(bar.value * counted),
      { x: cell.x - 8 * u, y: base - height - top, w: cell.w + 16 * u, h: top - 10 * u },
      {
        role: "heading",
        max: (count > 5 ? 50 : 74) + 14 * flare,
        min: 24,
        maxLines: 1,
        align: "center",
        valign: "bottom",
        color: flare ? mix(colors.ink, colors.accentText, flare) : colors.ink,
      },
      { at },
    );
    text(
      s,
      bar.label,
      { x: cell.x - 8 * u, y: base + 16 * u, w: cell.w + 16 * u, h: foot - 16 * u },
      {
        role: "label",
        max: 42,
        min: 24,
        maxLines: 2,
        align: "center",
        valign: "middle",
        weight: 600,
      },
      { at: at - 60, enter: "fade" },
    );
  });
  fillBox(ctx, { x: room.x, y: base, w: room.w * s.grow(0, 700), h: 6 * u }, colors.ink);
}

function rows(s: Stage, c: Content, room: Box, write: (n: number) => string, most: number) {
  const { u, colors, ctx } = s;
  const count = c.bars.length;
  const wide = s.shape === "wide";
  const lanes = split(
    room,
    "rows",
    c.bars.map(() => 1),
    (count > 5 ? 14 : 24) * u,
  );
  const names = wide ? room.w * 0.22 : 0;
  const figures = (wide ? 230 : 210) * u;
  const radius = Math.min(s.theme.shape.radius, 20) * u;
  c.bars.forEach((bar, i) => {
    const lane = lanes[i]!;
    const { at, grown, counted, fill, flare } = look(s, c, i);
    if (s.t < at) return;
    const above = wide ? 0 : Math.min(48 * u, lane.h * 0.42);
    const thick = Math.min(lane.h - above, 110 * u);
    const y = lane.y + above + (lane.h - above - thick) / 2;
    const x = lane.x + names;
    const width = Math.max(6 * u, (room.w - names - figures) * (bar.value / most) * grown);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, width, thick, [0, radius, radius, 0]);
    ctx.fill();
    text(
      s,
      bar.label,
      wide
        ? { x: lane.x, y, w: names - 28 * u, h: thick }
        : { x: lane.x, y: lane.y, w: lane.w, h: above },
      {
        role: "label",
        max: wide ? 46 : 40,
        min: 24,
        maxLines: wide ? 2 : 1,
        align: wide ? "right" : "left",
        valign: "middle",
        weight: 600,
      },
      { at: at - 60, enter: "fade" },
    );
    text(
      s,
      write(bar.value * counted),
      {
        x: x + Math.min(width, room.w - names - figures) + 20 * u,
        y,
        w: figures - 20 * u,
        h: thick,
      },
      {
        role: "heading",
        max: 64 + 12 * flare,
        min: 24,
        maxLines: 1,
        valign: "middle",
        color: flare ? mix(colors.ink, colors.accentText, flare) : colors.ink,
      },
      { at },
    );
  });
}
