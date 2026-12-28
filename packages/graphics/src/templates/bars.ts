import { z } from "zod";
import { backdrop } from "../art.ts";
import { contrast, mix } from "../color.ts";
import { chartFrame, commonSize, sameSize, writer } from "../data.ts";
import { fillBox } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, figure, readingMs, template, words } from "../template.ts";
import { layout, type TextOptions, text } from "../text.ts";
import { isJoinedScript } from "../type.ts";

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
    const most = Math.max(...c.bars.map((bar) => bar.value)) || 1;
    if (s.variant === "rows") rows(s, c, room, most);
    else columns(s, c, room, most);
  },
});

/** For bars that step back: as pale as a figure inside can still be read on. */
function paleFill(s: Stage): string {
  const { muted, bg } = s.colors;
  const fills = [0.3, 0.2, 0.1].map((amount) => mix(muted, bg, amount));
  return fills.find((fill) => contrast(s.textOn(fill), fill) >= 4.5) ?? muted;
}

function look(s: Stage, c: Content, i: number) {
  const count = c.bars.length;
  // The name and an empty track hold the place, so the bar itself can wait for its word.
  const at = s.moment(i, count, 500);
  const chosen = c.bars.some((bar) => bar.highlight);
  const lead = chosen ? (c.bars[i]!.highlight ?? false) : true;
  const { colors } = s;
  // With one bar chosen the others step back, and the chosen one flares up once all are drawn.
  const flare = chosen && lead ? s.grow(s.moment(count - 1, count, 500) + 500, 400) : 0;
  return {
    started: s.t >= at,
    track: s.grow(80 + i * 90, 500),
    flare,
    // The bar and its figure grow as one, so neither ever says something else than the other.
    grown: s.count(at),
    fill: lead ? colors.accent : paleFill(s),
    name: mix(colors.muted, colors.ink, s.grow(at - 60, 300)),
    figure: flare ? mix(colors.ink, colors.accentText, flare) : colors.ink,
  };
}

const valuesOf = (c: Content) => c.bars.map((bar) => bar.value);

/** Two or three bars are drawn large, so that they fill the frame too. */
const isFew = (c: Content) => c.bars.length <= 3;
const FLARE = 0.12;
/** The smallest a figure over a column may be. */
const SMALLEST = 24;
/** Smaller values hardly get shorter, and would lose their decimals. */
const SHORT_FROM = 10_000;

function columns(s: Stage, c: Content, room: Box, most: number) {
  const { u, colors, ctx } = s;
  const count = c.bars.length;
  const few = isFew(c);
  const foot = (few ? 112 : 86) * u;
  const base = room.y + room.h - foot;
  const cells = split(
    room,
    "columns",
    c.bars.map(() => 1),
    (count > 5 ? 18 : 40) * u,
  );
  if (s.rtl) cells.reverse();
  const names: TextOptions = {
    role: "label",
    max: few ? 68 : count > 5 ? 42 : 54,
    min: 24,
    maxLines: 2,
    align: "center",
    valign: "middle",
    weight: 600,
  };
  const nameBox = (cell: Box) => ({
    x: cell.x - 8 * u,
    y: base + 16 * u,
    w: cell.w + 16 * u,
    h: foot - 16 * u,
  });
  const figures: TextOptions = {
    role: "heading",
    max: few ? s.pick(132, 112, 100) : count > 5 ? 50 : 74,
    min: SMALLEST,
    maxLines: 1,
    align: "center",
    valign: "bottom",
    on: colors.surface,
  };
  const labels = c.bars.map((bar, i): [string, Box] => [bar.label, nameBox(cells[i]!)]);
  const nameSize = commonSize(s, labels, names);
  const tallest = room.h - foot;
  const width = Math.min(cells[0]!.w, (few ? 620 : 300) * u);
  const figureBox = {
    ...room,
    w: (width * (count > 5 ? 1 : 0.94)) / (1 + FLARE),
    h: tallest * 0.36,
  };
  const sizeOf = (write: (value: number) => string) =>
    sameSize(
      s,
      c.bars.map((bar) => [write(bar.value), figureBox]),
      figures,
    );
  let write = writer(c, valuesOf(c));
  let size = sizeOf(write);
  // Many bars leave little room for a figure: 810K is read where 810,000 is too small.
  if (size < SMALLEST && most >= SHORT_FROM) {
    const short = writer(c, valuesOf(c), true);
    const shortSize = sizeOf(short);
    // A figure loses its last digits only when that makes it readable, or clearly larger.
    if (shortSize >= SMALLEST || shortSize >= size * 1.2) [write, size] = [short, shortSize];
  }
  // Lying down, many bars or long names keep a size that can be read in a narrow picture.
  if (
    s.fitted &&
    s.shape !== "wide" &&
    (count > 5 || sameSize(s, labels, names) < 38 || size < 36)
  ) {
    rows(s, c, room, most);
    return;
  }
  const top = size * 1.4 * u;
  const radius = Math.min(s.theme.shape.radius, 20) * u;
  const bar = (cell: Box, height: number, fill: string) => {
    ctx.fillStyle = fill;
    // Only the top corners are round: the bar stands on the line.
    ctx.beginPath();
    ctx.roundRect(cell.x + (cell.w - width) / 2, base - height, width, height, [
      radius,
      radius,
      0,
      0,
    ]);
    ctx.fill();
  };
  c.bars.forEach(({ label, value }, i) => {
    const cell = cells[i]!;
    const { started, track, grown, fill, flare, name, figure } = look(s, c, i);
    bar(cell, tallest * track, colors.surface);
    text(s, label, nameBox(cell), { ...names, max: nameSize, color: name });
    if (!started) return;
    const full = tallest * (value / most);
    const height = Math.max(4 * u, full * grown);
    bar(cell, height, fill);
    // Inside a bar that is tall enough for it, else on top.
    const inside = full >= top * 1.1;
    if (inside && height < top) return;
    text(
      s,
      write(value * grown),
      { x: cell.x - 8 * u, y: base - height - (inside ? 0 : top), w: cell.w + 16 * u, h: top },
      {
        ...figures,
        max: size * (1 + FLARE * flare),
        valign: "middle",
        ...(inside ? { color: s.textOn(fill), on: fill } : { color: figure }),
      },
    );
  });
  fillBox(ctx, { x: room.x, y: base, w: room.w * s.grow(0, 700), h: 6 * u }, colors.ink);
}

function rows(s: Stage, c: Content, room: Box, most: number) {
  const { u, colors, ctx } = s;
  const write = writer(c, valuesOf(c));
  const count = c.bars.length;
  const few = isFew(c);
  // Many names above their bars would leave no height for either.
  const wide = s.shape === "wide" || (s.fitted && count > 5);
  const lanes = split(
    room,
    "rows",
    c.bars.map(() => 1),
    (count > 5 ? 14 : 24) * u,
  );
  const lane = lanes[0]!.h;
  const names: TextOptions = {
    role: "label",
    max: few ? 76 : wide && count <= 5 ? 58 : 44,
    min: 24,
    maxLines: wide ? 2 : 1,
    valign: "middle",
    align: s.rtl ? "right" : "left",
    keepAlign: true,
    weight: 600,
  };
  // Beside the bar in a wide frame, above it in a narrow one.
  const above = wide ? 0 : Math.min((few ? 104 : 48) * u, lane * 0.42);
  // The bar below would cover the dots under some Arabic letters.
  const dots = c.bars.some((bar) => isJoinedScript(bar.label)) ? above * 0.12 : 0;
  const nameBox = (y: number) =>
    wide
      ? { ...room, y, w: room.w * (s.shape === "wide" ? 0.28 : 0.34), h: lane }
      : { ...room, y, h: above - dots };
  names.max = commonSize(
    s,
    c.bars.map((bar) => [bar.label, nameBox(0)]),
    names,
  );
  const beside = wide
    ? Math.max(...c.bars.map((bar) => layout(s, bar.label, nameBox(0), names).box.w)) + 40 * u
    : 0;
  const thick = Math.min(lane - above, Math.max(110 * u, lane * 0.64));
  const track = { x: room.x + beside, y: 0, w: room.w - beside, h: thick };
  const figures: TextOptions = {
    role: "heading",
    max: few ? 124 : 64,
    min: 24,
    maxLines: 1,
    valign: "middle",
    align: s.rtl ? "right" : "left",
    keepAlign: true,
    on: colors.surface,
  };
  const figureBox = { ...track, w: track.w * 0.5, h: thick * 0.8 };
  const written = c.bars.map((bar) => write(bar.value));
  const size = sameSize(
    s,
    written.map((value) => [value, figureBox]),
    figures,
  );
  figures.max = size;
  const widest = Math.max(...written.map((value) => layout(s, value, figureBox, figures).box.w));
  const gap = 28 * u;
  const needed = widest * (1 + FLARE) + gap * 2;
  const radius = Math.min(s.theme.shape.radius, 20) * u;
  const bar = (box: Box, fill: string) => {
    const { x, y, w, h } = s.along(box, room);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, s.rtl ? [radius, 0, 0, radius] : [0, radius, radius, 0]);
    ctx.fill();
  };
  c.bars.forEach(({ label, value }, i) => {
    const { started, track: shown, grown, fill, flare, name, figure } = look(s, c, i);
    const y = lanes[i]!.y + above + (lane - above - thick) / 2;
    bar({ ...track, y, w: track.w * shown }, colors.surface);
    text(s, label, s.along(nameBox(lanes[i]!.y), room), { ...names, color: name });
    if (!started) return;
    const full = track.w * (value / most);
    const width = Math.max(6 * u, full * grown);
    bar({ ...track, y, w: width }, fill);
    // Inside a bar that is long enough for it, else behind its end.
    const inside = full >= needed;
    if (inside && width < needed) return;
    text(
      s,
      write(value * grown),
      s.along(
        {
          x: track.x + width + (inside ? gap - needed : gap),
          y,
          w: needed - gap * 2,
          h: thick,
        },
        room,
      ),
      {
        ...figures,
        max: size * (1 + FLARE * flare),
        align: inside === s.rtl ? "left" : "right",
        ...(inside ? { color: s.textOn(fill), on: fill } : { color: figure }),
      },
    );
  });
}
