import { z } from "zod";
import { backdrop } from "../art.ts";
import { follow } from "../camera.ts";
import { mix, readable } from "../color.ts";
import { commonSize } from "../data.ts";
import { lerp } from "../ease.ts";
import { fillBox } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { drawLayout, layout, type Motion, type TextLayout, text } from "../text.ts";
import type { Ground } from "../theme.ts";

const Content = z.strictObject({
  heading: words(50),
  items: z
    .array(z.strictObject({ text: words(60), cue }))
    .min(2)
    .max(5),
});
type Content = z.infer<typeof Content>;

export const list = template({
  id: "list",
  title: "List",
  useFor: "2 to 5 parallel points, each shown as it is said.",
  variants: {
    rows: "bands of colour that open one by one",
    focus: "one point at a time, very large",
    steps: "a staircase the camera climbs, for points that build up",
  },
  content: Content,
  example: {
    heading: "Three habits of good sleepers",
    items: [
      { text: "Same bedtime, even on Sunday" },
      { text: "No bright screens after ten" },
      { text: "A room cool enough for a blanket" },
    ],
  },
  minMs: 2400,
  idealMs: (c) => Math.max(3000, readingMs(c)),
  items: (c) => c.items,
  draw(s, c) {
    if (s.variant === "focus") focus(s, c);
    else if (s.variant === "steps") steps(s, c);
    else rows(s, c);
  },
});

/** Bands of colour from edge to edge. The newest opens wide and the others make room for it. */
function rows(s: Stage, c: Content) {
  backdrop(s);
  const { u, safe, ctx } = s;
  const count = c.items.length;
  const grounds: Ground[] =
    s.ground === "accent" ? ["alt", "base"] : ["accent", s.ground === "alt" ? "base" : "alt"];
  const starts = c.items.map((_, i) => s.beat(i, count, 1100));
  const arrived = starts.map((at) => s.grow(at, 520));

  // The heading fills the frame until the first point needs the room.
  const opened = arrived[0]!;
  const headBottom = safe.y + (s.fitted ? s.pick(180, 240, 200) : s.pick(150, 230, 160)) * u;
  const headRoom = { ...safe, h: headBottom - safe.y - 24 * u };
  const head = layout(s, c.heading, headRoom, {
    role: "title",
    maxLines: 2,
    max: s.fitted ? s.pick(130, 120, 110) : s.pick(104, 100, 84),
    valign: "middle",
  });
  grown(
    s,
    head,
    lerp(safe.y + safe.h * 0.46, headRoom.y + headRoom.h / 2, opened),
    lerp(1.7, 1, opened),
    { at: 60 },
  );

  const floor = safe.y + safe.h + (s.captions || s.shape === "tall" ? 0 : 20 * u);
  const height = floor - headBottom;
  const weights = arrived.map((p, i) => p * (1 + 0.9 * s.attention(i, count, 1100)));
  const total = Math.max(1, weights.reduce((sum, w) => sum + w, 0) + (1 - opened));
  const numeral = s.pick(150, 130, 120) * u;
  let bottom = floor;
  for (let i = count - 1; i >= 0; i--) {
    const tall = (height * weights[i]!) / total;
    const y = bottom - tall;
    bottom = y;
    if (tall < 1) continue;
    const band = s.on(grounds[i % 2]!);
    const end = i === count - 1 || !arrived[i + 1] ? s.h : y + tall;
    fillBox(ctx, { x: 0, y, w: s.w, h: end - y + 1 }, band.colors.bg);
    const each = height / count;
    // A band that is still rising uncovers its words instead of pushing them up.
    const middle = Math.min(y + tall / 2, floor - each / 2);
    const room = {
      x: safe.x + numeral,
      y: 0,
      w: safe.w - numeral,
      h: each - 24 * u,
    };
    const at = starts[i]! + s.after(160);
    const words = layout(band, c.items[i]!.text, room, {
      role: "heading",
      max: s.fitted ? s.pick(110, 96, 88) : s.pick(84, 74, 64),
      maxLines: count > 3 ? 2 : 3,
      valign: "middle",
    });
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y, s.w, end - y);
    ctx.clip();
    // A band that makes room for the newest keeps its words as large as it can.
    const zoom = s.fitted
      ? Math.min(Math.max(tall / each, 1), 1.6, Math.max(0, tall - 20 * u) / words.box.h)
      : Math.min(tall / each, 1.6);
    const mark = layout(
      band,
      String(i + 1),
      { ...room, x: safe.x, w: numeral },
      { role: "title", max: 130, maxLines: 1, valign: "middle", color: band.colors.accentText },
    );
    const markZoom = Math.min(zoom, (numeral * 0.66) / mark.box.w);
    grown(band, mark, middle, markZoom, { at: at - s.after(80), enter: "mask" });
    grown(band, words, middle, zoom, { at });
    ctx.restore();
  }
}

/** Draws text around `middle`, enlarged from its left edge as far as the frame allows. */
function grown(s: Stage, l: TextLayout, middle: number, zoom: number, motion: Motion) {
  const { ctx } = s;
  const box = { ...l.box, y: middle - l.box.h / 2 };
  const size = Math.min(zoom, Math.max(1, (s.safe.x + s.safe.w - box.x) / Math.max(1, box.w)));
  ctx.save();
  ctx.translate(box.x, middle);
  ctx.scale(size, size);
  ctx.translate(-box.x, -middle);
  const seen = { x: box.x, y: middle - (box.h * size) / 2, w: box.w * size, h: box.h * size };
  drawLayout(s, { ...l, box }, { ...motion, seen });
  ctx.restore();
}

function focus(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe } = s;
  const count = c.items.length;
  const now = Math.max(0, s.current(count));
  const [head, body, foot] = split(safe, "rows", [0.14, 0.72, 0.06], 30 * u);
  text(
    s,
    c.heading,
    head!,
    { role: "heading", maxLines: 2, color: colors.muted, valign: "middle" },
    { at: 60 },
  );
  c.items.forEach((item, i) => {
    if (i !== now) return;
    const at = i ? s.beat(i, count) : Math.min(250, s.beat(0, count));
    const [mark, words] =
      s.shape === "wide"
        ? split(body!, "columns", [0.26, 1], 50 * u)
        : split(body!, "rows", [0.34, 1], 20 * u);
    text(
      s,
      String(i + 1),
      mark!,
      {
        role: "hero",
        max: 420,
        maxLines: 1,
        valign: s.pick("middle", "bottom"),
        color: colors.accentText,
      },
      { at, enter: "mask" },
    );
    text(
      s,
      item.text,
      words!,
      {
        role: "title",
        max: s.fitted ? s.pick(240, 210, 190) : 150,
        maxLines: 5,
        valign: s.pick("middle", "top"),
      },
      { at: at + s.after(80) },
    );
  });
  const marks = split(
    foot!,
    "columns",
    c.items.map(() => 1),
    14 * u,
  );
  marks.forEach((box, i) => {
    const bar = { ...box, y: box.y + box.h - 12 * u, h: 12 * u };
    fillBox(s.ctx, bar, mix(colors.bg, colors.muted, 0.35));
    const from = s.beat(i, count);
    const to = i < count - 1 ? s.beat(i + 1, count) : s.durationMs;
    const done = Math.max(0, Math.min(1, (s.realMs - from) / Math.max(1, to - from)));
    fillBox(s.ctx, { ...bar, w: bar.w * done }, colors.accent);
  });
}

function steps(s: Stage, c: Content) {
  backdrop(s);
  if (s.shape === "wide") {
    staircase(s, c);
    return;
  }
  const { u, colors, safe, ctx } = s;
  const count = c.items.length;
  const [head, body] = split(safe, "rows", [0.2, 1], 26 * u);
  text(
    s,
    c.heading,
    head!,
    { role: "title", maxLines: 2, max: s.fitted ? 120 : 92, valign: "top" },
    { at: 60 },
  );
  const bars = split(
    body!,
    "rows",
    c.items.map(() => 1),
    16 * u,
  );
  const widthOf = (i: number) => bars[i]!.w * lerp(s.phone ? 0.86 : 0.7, 1, (i + 1) / count);
  const words = { role: "body", max: 54, weight: 600, valign: "middle", maxLines: 4 } as const;
  const room = (i: number): Box => {
    const bar = bars[i]!;
    return { x: bar.x + 116 * u, y: bar.y + 14 * u, w: widthOf(i) - 140 * u, h: bar.h - 28 * u };
  };
  const max = s.fitted
    ? commonSize(
        s,
        c.items.map((_, i) => [item(c, i), room(i)]),
        { ...words, max: 96 },
      )
    : words.max;
  bars.forEach((bar, i) => {
    const at = s.beat(i, count);
    const width = widthOf(i);
    const wait = s.arrive(Math.min(at, s.place(i)), 560);
    fillBox(ctx, { x: 0, y: bar.y, w: (bar.x + width) * wait, h: bar.h }, s.pale);
    if (s.t < at) {
      waiting(s, i, { x: bar.x, y: bar.y, w: 100 * u, h: bar.h }, 104);
      return;
    }
    const on = s.attention(i, count);
    const p = s.arrive(at, 560);
    const box = { x: 0, y: bar.y, w: (bar.x + width) * p, h: bar.h };
    const fill = mix(colors.surface, colors.accent, on);
    fillBox(ctx, box, fill);
    const color = s.textOn(fill);
    text(
      s,
      String(i + 1),
      { x: bar.x, y: bar.y, w: 100 * u, h: bar.h },
      { role: "title", max: 104, maxLines: 1, valign: "middle", color, on: fill },
      { at: at + s.after(120), enter: "mask" },
    );
    text(s, item(c, i), room(i), { ...words, max, color, on: fill }, { at: at + s.after(200) });
  });
}

/** Stairs across the whole frame. The camera climbs with the speaker and steps back at the end. */
function staircase(s: Stage, c: Content) {
  const { u, colors, safe, ctx } = s;
  const count = c.items.length;
  const wide = s.w / count;
  const lowest = safe.y + safe.h * (s.captions ? 0.86 : 0.8);
  const climb = (lowest - safe.y - safe.h * 0.36) / Math.max(1, count - 1);
  const tread = (i: number) => lowest - climb * i;

  text(
    s,
    c.heading,
    { ...safe, w: safe.w * 0.52, h: safe.h * 0.3 },
    { role: "title", maxLines: 3, max: s.fitted ? 130 : 104 },
    { at: 60 },
  );

  const starts = c.items.map((_, i) => s.beat(i, count));
  const stops = c.items.map((_, i) => ({ x: wide * (i + 0.5), y: tread(i) - 60 * u }));
  const away = follow(s, starts, stops, {
    zoom: 1.3,
    goal: { x: s.w / 2, y: safe.y + safe.h * 0.6 },
  });
  c.items.forEach((point, i) => {
    const from = starts[i]!;
    const top = tread(i);
    const wait = Math.min(1, s.arrive(Math.min(from, s.place(i)), 620));
    const rise = s.h - (s.h - top) * wait;
    fillBox(ctx, { x: wide * i, y: rise, w: wide + 1, h: s.h * 1.2 - rise }, s.pale);
    // A stair that overshoots would cover its own words.
    const p = Math.min(1, s.arrive(from, 620));
    const fill = mix(colors.bg, colors.accent, 0.3 + (0.7 * (i + 1)) / count);
    const y = s.h - (s.h - top) * p;
    fillBox(ctx, { x: wide * i, y, w: wide + 1, h: s.h * 1.2 - y }, fill);
    const left = i ? wide * i + 28 * u : safe.x;
    const right = i < count - 1 ? wide * (i + 1) - 16 * u : safe.x + safe.w;
    const base = safe.y + safe.h;
    if (s.t < from) {
      const spot = {
        x: left,
        y: top + 14 * u,
        w: right - left,
        h: Math.min(230 * u, base - top - 14 * u),
      };
      waiting(s, i, spot, 230);
      return;
    }
    text(
      s,
      String(i + 1),
      { x: left, y: top + 14 * u, w: right - left, h: Math.min(230 * u, base - top - 14 * u) },
      { role: "hero", max: 230, maxLines: 1, color: s.textOn(fill), on: fill },
      { at: from + s.after(160), enter: "mask" },
    );
    text(
      s,
      point.text,
      { x: left, y: top - 226 * u, w: right - left, h: 204 * u },
      {
        role: "heading",
        max: s.fitted ? 96 : 62,
        min: 34,
        maxLines: 4,
        valign: "bottom",
        color: mix(colors.muted, colors.ink, s.attention(i, count)),
      },
      // While the camera is close, only the current step has words. Others would be cut by the frame.
      { at: from + s.after(240), opacity: lerp(s.attention(i, count), 1, away) },
    );
  });
}

/** The number of a step that has not been told yet. */
function waiting(s: Stage, i: number, box: Box, max: number) {
  const color = readable(mix(s.pale, s.colors.muted, 0.55), [s.pale], 3.1);
  text(
    s,
    String(i + 1),
    box,
    {
      role: max > 200 ? "hero" : "title",
      max,
      maxLines: 1,
      valign: s.shape === "wide" ? "top" : "middle",
      color,
      on: s.pale,
    },
    { at: s.place(i) + s.after(160), enter: "fade", prop: true },
  );
}

const item = (c: Content, i: number) => c.items[i]!.text;
