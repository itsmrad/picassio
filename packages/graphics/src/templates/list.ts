import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { fillBox, line } from "../shapes.ts";
import { type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { text } from "../text.ts";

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
    rows: "large numerals and ruled rows",
    focus: "one point at a time, very large",
    steps: "blocks that climb like a staircase",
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

function rows(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe } = s;
  const wide = s.shape === "wide";
  const [head, body] = wide
    ? split(safe, "columns", [0.72, 1.28], 90 * u)
    : split(safe, "rows", [0.26, 1], 34 * u);
  text(
    s,
    c.heading,
    wide ? { ...head!, y: head!.y + 26 * u } : head!,
    {
      role: "title",
      maxLines: wide ? 5 : 2,
      max: wide ? 104 : 96,
      valign: wide ? "top" : "bottom",
    },
    { at: 60 },
  );
  const count = c.items.length;
  const each = split(
    body!,
    "rows",
    c.items.map(() => 1),
  );
  const numeral = 118 * u;
  c.items.forEach((item, i) => {
    const row = each[i]!;
    const at = s.beat(i, count);
    if (s.t < at) return;
    const focus = s.attention(i, count);
    line(
      s,
      [
        { x: row.x, y: row.y + 4 * u },
        { x: row.x + row.w, y: row.y + 4 * u },
      ],
      {
        color: mix(colors.muted, colors.accent, focus),
        width: Math.max(2, 5 * u),
        progress: s.grow(at, 520),
        cap: "butt",
      },
    );
    const inside = { ...row, y: row.y + 16 * u, h: row.h - 26 * u };
    text(
      s,
      String(i + 1),
      { ...inside, w: numeral },
      {
        role: "title",
        maxLines: 1,
        max: 116,
        valign: "middle",
        color: mix(colors.muted, colors.accentText, focus),
      },
      { at: at + 40, enter: "mask" },
    );
    text(
      s,
      item.text,
      { ...inside, x: row.x + numeral, w: row.w - numeral },
      {
        role: "body",
        max: count > 3 && wide ? 58 : 64,
        maxLines: 3,
        valign: "middle",
        weight: 600,
        color: mix(colors.muted, colors.ink, focus),
      },
      { at: at + s.after(90) },
    );
  });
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
      { role: "title", max: 150, maxLines: 5, valign: s.pick("middle", "top") },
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
  const { u, colors, safe, ctx } = s;
  const count = c.items.length;
  const wide = s.shape === "wide";
  const [head, body] = split(safe, "rows", [wide ? 0.2 : 0.2, 1], 26 * u);
  text(s, c.heading, head!, { role: "title", maxLines: 2, max: 92, valign: "top" }, { at: 60 });
  if (wide) {
    const columns = split(
      body!,
      "columns",
      c.items.map(() => 1),
      14 * u,
    );
    columns.forEach((column, i) => {
      const at = s.beat(i, count);
      const p = s.arrive(at, 560);
      if (s.t < at) return;
      const on = s.attention(i, count);
      const height = body!.h * (0.46 + (0.54 * (i + 1)) / count);
      const block = { x: column.x, y: safe.y + safe.h - height * p, w: column.w, h: height * p };
      const fill = mix(colors.surface, colors.accent, on);
      fillBox(ctx, block, fill, Math.min(s.theme.shape.radius, 24) * u);
      const pad = 28 * u;
      const color = s.textOn(fill);
      const top = safe.y + safe.h - height + pad;
      text(
        s,
        String(i + 1),
        { x: block.x + pad, y: top, w: block.w - pad * 2, h: 100 * u },
        { role: "title", max: 96, maxLines: 1, color, on: fill },
        { at: at + s.after(120), enter: "mask" },
      );
      text(
        s,
        item(c, i),
        { x: block.x + pad, y: top + 112 * u, w: block.w - pad * 2, h: height - 112 * u - pad * 2 },
        { role: "body", max: 50, weight: 600, color, on: fill },
        { at: at + s.after(200) },
      );
    });
    return;
  }
  const bars = split(
    body!,
    "rows",
    c.items.map(() => 1),
    16 * u,
  );
  bars.forEach((bar, i) => {
    const at = s.beat(i, count);
    if (s.t < at) return;
    const on = s.attention(i, count);
    const width = bar.w * (0.7 + (0.3 * (i + 1)) / count);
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
    text(
      s,
      item(c, i),
      { x: bar.x + 116 * u, y: bar.y + 14 * u, w: width - 140 * u, h: bar.h - 28 * u },
      { role: "body", max: 54, weight: 600, valign: "middle", maxLines: 4, color, on: fill },
      { at: at + s.after(200) },
    );
  });
}

const item = (c: Content, i: number) => c.items[i]!.text;
