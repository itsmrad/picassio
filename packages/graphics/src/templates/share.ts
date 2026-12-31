import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { chartFrame, partColors, writer } from "../data.ts";
import { fillBox } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, figure, readingMs, template, words } from "../template.ts";
import { text } from "../text.ts";

const isPercent = (c: { suffix?: string }) => /^\s*(%|per ?cent|pct)/i.test(c.suffix ?? "");
/** Counted as a part, a total makes every real part look too small. */
const isTotal = (label: string) => /\b(total|sum|overall|altogether)\b/i.test(label);
const sumOf = (c: { parts: { value: number }[] }) =>
  c.parts.reduce((sum, part) => sum + part.value, 0);
/** Percentages are parts of 100, even when some of it is left over. */
const wholeOf = (c: Content) => Math.max(isPercent(c) ? 100 : 0, sumOf(c));

const Content = z
  .strictObject({
    title: words(60).describe("the finding, as a sentence"),
    parts: z
      .array(
        z.strictObject({
          label: words(24).refine((label) => !isTotal(label), {
            error:
              "is the total, not a part of it. Give only the parts, such as what was paid in and what it earned",
          }),
          value: figure.positive(),
          cue,
        }),
      )
      .min(2)
      .max(5)
      .describe("most important first, never the total"),
    prefix: z.string().max(4).optional(),
    suffix: z.string().max(8).optional(),
    source: words(60).optional(),
  })
  // Rounded shares may add up to a little more than 100.
  .refine((c) => !isPercent(c) || sumOf(c) <= 101, {
    path: ["parts"],
    error: "the values add up to more than 100 percent. Correct them, or use the bars template",
  });
type Content = z.infer<typeof Content>;

export const share = template({
  id: "share",
  title: "Parts of a whole",
  useFor: "How something is divided.",
  variants: {
    ring: "a thick ring that closes part by part",
    block: "one large block cut into parts",
  },
  content: Content,
  example: {
    title: "Most of a day is spent *indoors*",
    parts: [
      { label: "At home", value: 69 },
      { label: "Work and school", value: 18 },
      { label: "On the way", value: 6 },
      { label: "Outside", value: 7 },
    ],
    suffix: "%",
    source: "Time use diary, 2,000 adults",
  },
  minMs: 2600,
  idealMs: (c) => Math.max(4500, readingMs({ title: c.title, parts: c.parts }) + 1200),
  items: (c) => c.parts,
  draw(s, c) {
    backdrop(s, "plain");
    const room = chartFrame(s, c.title, c.source);
    const write = writer(
      c,
      c.parts.map((part) => part.value),
    );
    if (s.variant === "block") block(s, c, room, write);
    else ring(s, c, room, write);
  },
});

function ring(s: Stage, c: Content, room: Box, write: (n: number) => string) {
  const { ctx, u, colors } = s;
  const count = c.parts.length;
  const fills = partColors(s, count);
  const total = wholeOf(c);
  const wide = s.shape === "wide";
  const [chart, names] = wide
    ? split(room, "columns", [1, 1.15], 90 * u)
    : split(room, "rows", s.fitted ? (count > 3 ? [0.85, 1.2] : [1.1, 1]) : [1.25, 1], 40 * u);
  const size = Math.min(chart!.w, chart!.h);
  const cx = chart!.x + chart!.w / 2;
  const cy = chart!.y + chart!.h / 2;
  const thick = size * 0.17;
  const radius = size / 2 - thick * 0.62;
  const last = s.beat(count - 1, count, 500);
  // Once all parts are in place the ring comes back to the one that leads.
  const back = s.t > last + 1400;
  const now = back ? 0 : Math.max(0, s.current(count, 500));
  ctx.lineWidth = thick * 0.3;
  ctx.strokeStyle = s.pale;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2 * s.grow(0, 700));
  ctx.stroke();
  let from = -Math.PI / 2;
  c.parts.forEach((part, i) => {
    const sweep = (part.value / total) * Math.PI * 2;
    const p = s.count(s.beat(i, count, 500));
    const focus = s.attention(i, count, 500);
    if (p > 0) {
      ctx.lineWidth = thick * (0.82 + 0.3 * (i === now ? focus : 0));
      ctx.strokeStyle = fills[i]!;
      ctx.beginPath();
      // A hair of ground between the parts.
      ctx.arc(cx, cy, radius, from + 0.012, from + Math.max(0.02, sweep * p - 0.012));
      ctx.stroke();
    }
    from += sweep;
  });
  const inner = (radius - thick * 0.7) * 1.35;
  const start = back ? last + 1400 : s.beat(now, count, 500);
  // It counts once. When the ring comes back to a part, its figure is simply there.
  const counted = back ? 1 : s.count(start);
  if (s.t >= start)
    text(
      s,
      write(c.parts[now]!.value * counted),
      { x: cx - inner / 2, y: cy - inner / 2, w: inner, h: inner },
      { role: "hero", max: 170, min: 30, maxLines: 1, align: "center", valign: "middle" },
      { at: start, enter: "none", prop: counted < 1 },
    );
  const lanes = split(
    names!,
    "rows",
    c.parts.map(() => 1),
    12 * u,
  );
  const block = 116 * u;
  const extra = Math.max(0, lanes[0]!.h - block);
  c.parts.forEach((part, i) => {
    const at = s.beat(i, count, 500);
    const place = Math.min(at, s.place(i));
    if (s.t < place) return;
    const lane = { ...lanes[i]!, y: lanes[i]!.y + extra / 2, h: Math.min(block, lanes[i]!.h) };
    const focus = s.attention(i, count, 500) * s.grow(at, 300);
    const chip = 22 * u;
    fillBox(ctx, { x: lane.x, y: lane.y, w: chip, h: lane.h * s.grow(place, 420) }, s.pale);
    fillBox(ctx, { x: lane.x, y: lane.y, w: chip, h: lane.h * s.grow(at, 420) }, fills[i]!);
    const color = mix(colors.muted, colors.ink, focus);
    text(
      s,
      part.label,
      { x: lane.x + chip + 28 * u, y: lane.y, w: lane.w * 0.62 - chip, h: lane.h },
      { role: "body", max: 56, min: 28, weight: 600, maxLines: 2, valign: "middle", color },
      { at: place + 80 },
    );
    if (s.t < at) return;
    text(
      s,
      write(part.value),
      { x: lane.x + lane.w * 0.68, y: lane.y, w: lane.w * 0.32, h: lane.h },
      { role: "heading", max: 74, min: 28, maxLines: 1, align: "right", valign: "middle", color },
      { at: at + 160, enter: "fade" },
    );
  });
}

function block(s: Stage, c: Content, room: Box, write: (n: number) => string) {
  const { ctx, u, colors } = s;
  const count = c.parts.length;
  const fills = partColors(s, count);
  const total = wholeOf(c);
  const wide = s.shape === "wide";
  const long = wide ? room.w : room.h;
  const gap = 8 * u;
  const origin = wide ? room.x : room.y;
  let at = origin;
  const size = wide ? room.h * 0.56 : room.w * 0.46;
  const parts = c.parts.map((part) => {
    const length = (long - gap * (count - 1)) * (part.value / total);
    const from = at;
    at += length + gap;
    return { from, length };
  });
  // The whole, which the parts fill one by one.
  {
    const shown = long * s.grow(0, 700);
    const all = wide
      ? { x: room.x, y: room.y, w: shown, h: size }
      : { x: room.x, y: room.y, w: size, h: shown };
    fillBox(ctx, all, s.pale, Math.min(s.theme.shape.radius, 18) * u);
  }
  // Labels keep their distance from each other even when the parts are thin.
  const need = wide ? room.w / count : room.h / count;
  const places = parts.map((part, i) => ({ i, at: part.from }));
  const least = Math.min(need, (wide ? 250 : s.fitted ? 146 : 122) * u);
  for (let k = 1; k < count; k++)
    places[k]!.at = Math.max(places[k]!.at, places[k - 1]!.at + least);
  let limit = origin + long;
  for (let k = count - 1; k >= 0; k--) {
    places[k]!.at = Math.max(origin, Math.min(places[k]!.at, limit - least));
    limit = places[k]!.at;
  }
  c.parts.forEach((part, i) => {
    const start = s.beat(i, count, 500);
    const p = s.count(start);
    const { from, length } = parts[i]!;
    const fill = fills[i]!;
    const area = wide
      ? { x: from, y: room.y, w: length * p, h: size }
      : { x: room.x, y: from, w: size, h: length * p };
    if (p > 0)
      fillBox(ctx, area, fill, Math.min(Math.min(s.theme.shape.radius, 18) * u, length / 3));
    const place = places[i]!.at;
    const width = (i < count - 1 ? places[i + 1]!.at : origin + long) - place - 20 * u;
    const words = wide
      ? { x: place, y: room.y + size + 26 * u, w: width, h: room.h - size - 26 * u }
      : { x: room.x + size + 36 * u, y: place, w: room.w - size - 36 * u, h: least - 8 * u };
    const focus = s.attention(i, count, 500) * s.grow(start, 300);
    const color = mix(colors.muted, colors.ink, focus);
    const [figure, label] = split(words, "rows", [1.15, 1], 4 * u);
    text(
      s,
      part.label,
      label!,
      { role: "label", max: s.fitted ? 56 : 40, min: 24, maxLines: 2, color },
      { at: Math.min(start + s.after(140), s.place(i)), enter: "fade" },
    );
    if (p <= 0) return;
    text(
      s,
      write(part.value * p),
      figure!,
      {
        role: "title",
        max: s.fitted && wide ? 120 : 92,
        min: 28,
        maxLines: 1,
        valign: "bottom",
        color: mix(color, colors.accentText, i ? 0 : 1),
      },
      { at: start, enter: "none" },
    );
  });
}
