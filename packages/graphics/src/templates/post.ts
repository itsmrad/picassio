import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { icon } from "../icons.ts";
import { photo } from "../photos.ts";
import { circle, panel, roundRect } from "../shapes.ts";
import { inset, type Stage } from "../stage.ts";
import { initial, photoId, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z.strictObject({
  name: words(26),
  handle: words(26).optional(),
  text: words(200),
  image: photoId.optional(),
  likes: z.number().int().min(0).max(1e9).optional(),
  comments: z.number().int().min(0).max(1e9).optional(),
  date: words(24).optional(),
});
type Content = z.infer<typeof Content>;

export const post = template({
  id: "post",
  title: "Social post",
  useFor: "A post, review, or comment someone wrote online. Invented looks, no real site.",
  variants: { card: "a card that lands and collects likes" },
  content: Content,
  example: {
    name: "Tomas Vik",
    handle: "@tomasbakes",
    text: "Day 41 of the sourdough. It has a name now. It has *opinions*.",
    likes: 18400,
    comments: 962,
    date: "3 March",
  },
  minMs: 2400,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  overlay: true,
  draw,
});

const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function draw(s: Stage, c: Content) {
  const { u, safe, ctx } = s;
  backdrop(s);
  const { colors } = s;
  const pad = 54 * u;
  const width = Math.min(safe.w, s.pick(c.image ? 1500 : 1240, 1000, 940) * u);
  const wide = s.shape === "wide";
  const beside = c.image !== undefined && wide;
  const inner = width - pad * 2;
  const head = 130 * u;
  const counts = c.likes !== undefined || c.comments !== undefined || c.date !== undefined;
  const foot = counts ? 96 * u : 0;
  // Long words need the room more than the picture does.
  const long = s.fitted ? clamp01((c.text.length - 90) / 120) : 0;
  const pictureHeight =
    c.image && !wide
      ? inner * lerp(s.pick(0.6, s.phone ? 0.5 : 0.66, 0.4), s.pick(0.6, 0.3, 0.26), long)
      : 0;
  const pictureWidth = beside ? inner * 0.42 : 0;
  const wordsWidth = inner - (beside ? pictureWidth + 40 * u : 0);
  const spare =
    safe.h - pad * 2 - head - foot - (pictureHeight ? pictureHeight + 30 * u : 0) - 30 * u;
  const options = {
    role: "body",
    max: s.pick(76, 70, 60),
    min: 34,
    weight: 500,
    on: colors.surface,
  } as const;
  const measured = layout(s, c.text, { x: 0, y: 0, w: wordsWidth, h: spare }, options);
  const body = Math.max(measured.box.h, beside ? inner * 0.24 : 0);
  const height =
    pad * 2 + head + 30 * u + body + (pictureHeight ? pictureHeight + 30 * u : 0) + foot;
  const p = s.arrive(0, 620);
  const card = {
    x: safe.x + (safe.w - width) / 2,
    y: safe.y + (safe.h - height) / 2,
    w: width,
    h: height,
  };
  ctx.save();
  // It drops in turned, settles, and then leans back a touch for as long as it is read.
  const cx = card.x + card.w / 2;
  const cy = card.y + card.h / 2;
  ctx.translate(cx, cy + (1 - p) * -s.h * 0.6);
  ctx.rotate(((1 - p) * -9 - 1.2 + 1.2 * (s.realMs / s.durationMs)) * (Math.PI / 180));
  ctx.translate(-cx, -cy);
  panel(s, { ...card, x: card.x + 16 * u, y: card.y + 18 * u }, alpha(colors.ink, 0.2));
  panel(s, card, colors.surface, s.theme.cartoon.outline ? colors.ink : undefined);
  const { x, y } = inset(card, pad);
  const r = head * 0.42;
  ctx.fillStyle = colors.accent;
  circle(ctx, x + r, y + r, r);
  ctx.fill();
  const quiet = { at: 0, enter: "none" } as const;
  text(
    s,
    initial(c.name),
    { x, y, w: r * 2, h: r * 2 },
    {
      role: "heading",
      max: 60,
      min: 20,
      align: "center",
      valign: "middle",
      maxLines: 1,
      color: colors.onAccent,
      on: colors.accent,
    },
    { ...quiet, prop: true },
  );
  const names = { x: x + r * 2 + 30 * u, y, w: inner - r * 2 - 30 * u, h: r * 2 };
  text(
    s,
    c.name,
    { ...names, h: names.h * (c.handle ? 0.56 : 1) },
    {
      role: "heading",
      max: 54,
      min: 30,
      maxLines: 1,
      valign: c.handle ? "bottom" : "middle",
      on: colors.surface,
    },
    quiet,
  );
  if (c.handle)
    text(
      s,
      c.handle,
      { ...names, y: y + names.h * 0.58, h: names.h * 0.42 },
      { role: "label", max: 34, min: 22, maxLines: 1, color: colors.muted, on: colors.surface },
      { ...quiet, prop: true },
    );
  const top = y + head + 30 * u;
  text(
    s,
    c.text,
    { x, y: top, w: wordsWidth, h: Math.max(body, measured.box.h) + 2 * u },
    options,
    {
      at: s.after(380),
      enter: "fade",
      by: "word",
      stagger: 45,
    },
  );
  if (c.image) {
    const area = beside
      ? { x: x + wordsWidth + 40 * u, y: top, w: pictureWidth, h: body }
      : { x, y: top + body + 30 * u, w: inner, h: pictureHeight };
    ctx.save();
    roundRect(ctx, area, Math.min(s.theme.shape.radius, 28) * u);
    ctx.clip();
    photo(s, s.image(c.image), area);
    ctx.restore();
  }
  if (counts) footer(s, c, { x, y: card.y + card.h - pad - foot * 0.62, w: inner, h: foot * 0.62 });
  ctx.restore();
}

function footer(s: Stage, c: Content, row: { x: number; y: number; w: number; h: number }) {
  const { u, colors } = s;
  const from = s.after(900);
  const p = EASE.out(clamp01((s.realMs - from) / Math.max(900, s.durationMs * 0.5)));
  const options = {
    role: "label",
    max: 38,
    min: 22,
    maxLines: 1,
    valign: "middle",
    weight: 700,
    on: colors.surface,
  } as const;
  let { x } = row;
  const pop = Math.sin(Math.PI * s.progress(from, 420));
  for (const [name, count] of [
    ["heart", c.likes],
    ["message-circle", c.comments],
  ] as const) {
    if (count === undefined) continue;
    const loud = name === "heart";
    const size = row.h * (loud ? 1 + 0.35 * pop : 1);
    const color = loud ? mix(colors.muted, colors.accentText, s.grow(from, 300)) : colors.muted;
    icon(
      s,
      name,
      { x: x + (row.h - size) / 2, y: row.y + (row.h - size) / 2, w: size, h: size },
      { color },
    );
    const label = short.format(Math.round(count * p));
    text(
      s,
      label,
      { x: x + row.h + 16 * u, y: row.y, w: 190 * u, h: row.h },
      { ...options, color: colors.muted },
      { at: 0, enter: "none", prop: true },
    );
    x += row.h + 200 * u;
  }
  if (c.date)
    text(
      s,
      c.date,
      { x, y: row.y, w: Math.max(60 * u, row.x + row.w - x), h: row.h },
      { ...options, align: "right", weight: 500, color: colors.muted },
      { at: 0, enter: "none", prop: true },
    );
}
