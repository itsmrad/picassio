import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix } from "../color.ts";
import { commonSize } from "../data.ts";
import { clamp01, EASE } from "../ease.ts";
import { badge, Icon } from "../icons.ts";
import { photoPrint } from "../photos.ts";
import { circle, line } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, photoId, readingMs, template, words } from "../template.ts";
import { text } from "../text.ts";

const Content = z.strictObject({
  heading: words(50).optional(),
  events: z
    .array(
      z.strictObject({
        when: words(12),
        text: words(60),
        icon: Icon.optional(),
        image: photoId.optional(),
        cue,
      }),
    )
    .min(2)
    .max(6),
});
type Content = z.infer<typeof Content>;

export const timeline = template({
  id: "timeline",
  title: "Timeline",
  useFor: "Events in order of time: history, a life, the story of a company.",
  variants: {
    journey: "the camera travels along the line and stops at each event",
    whole: "all events on one line, drawn as they are told",
  },
  content: Content,
  example: {
    heading: "How the bicycle grew up",
    events: [
      { when: "1817", text: "Two wheels, no pedals", icon: "footprints" },
      { when: "1861", text: "Pedals on the front wheel", icon: "wrench" },
      { when: "1885", text: "A chain makes it safe", icon: "link" },
      { when: "1979", text: "Fat tyres climb mountains", icon: "mountain" },
    ],
  },
  minMs: 3000,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  items: (c) => c.events,
  suits: (c) =>
    c.events.some((e) => e.image) || c.events.length > 4 ? ["journey"] : ["journey", "whole"],
  draw(s, c) {
    if (s.variant === "whole") whole(s, c);
    else journey(s, c);
  },
});

const FIRST = 300;

function journey(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe, ctx } = s;
  const start = s.rtl ? "right" : "left";
  const count = c.events.length;
  const now = Math.max(0, s.current(count, FIRST));
  // Where the camera is, in events. It leaves a little before the next one is named.
  let camera = 0;
  for (let i = 1; i < count; i++)
    camera += EASE.inOut(clamp01((s.realMs - s.beat(i, count, FIRST) + 420) / 900));
  const wide = s.shape === "wide";
  const [body, road] = split(safe, "rows", [1, s.pick(0.2, 0.13, 0.18)], 20 * u);
  const y = road!.y + road!.h * 0.35;
  const spacing = s.w * s.pick(0.42, 0.62, 0.55);
  const home = wide ? safe.x + 60 * u : s.w / 2;
  const along = (x: number) => s.along({ x, y: 0, w: 0, h: 0 }).x;
  const at = (i: number) => home + (i - camera) * spacing;

  // Small marks rush past, which is what makes the trip feel like distance.
  ctx.fillStyle = alpha(colors.muted, 0.55);
  const ticks = 10;
  const gap = spacing / ticks;
  const first = Math.floor((camera * spacing - home) / gap);
  for (let k = first; k <= first + s.w / gap + 1; k++) {
    const x = home + k * gap - camera * spacing;
    if (k % ticks) ctx.fillRect(along(x), y - 12 * u, 3 * u, 24 * u);
  }
  line(
    s,
    [
      { x: 0, y },
      { x: s.w, y },
    ],
    {
      color: mix(colors.bg, colors.muted, 0.7),
      width: 5 * u,
      progress: s.grow(0, 700),
      cap: "butt",
      rough: 0,
    },
  );
  line(
    s,
    [
      { x: along(0), y },
      { x: along(home), y },
    ],
    {
      color: colors.accent,
      width: 14 * u,
      progress: s.grow(100, 600),
      cap: "butt",
      rough: 0,
    },
  );
  c.events.forEach((event, i) => {
    const x = at(i);
    if (x < -80 * u || x > s.w + 80 * u) return;
    const near = clamp01(1 - Math.abs(i - camera) * 1.6);
    ctx.fillStyle = i <= camera + 0.05 ? colors.accent : colors.muted;
    circle(ctx, along(x), y, (15 + 15 * near) * u);
    ctx.fill();
    ctx.fillStyle = colors.bg;
    circle(ctx, along(x), y, (6 + 6 * near) * u);
    ctx.fill();
    const w = 260 * u;
    const from = x - (wide ? 30 * u : w / 2);
    if (from < 0 || from + w > s.w || near > 0.6) return;
    text(
      s,
      event.when,
      s.along({ x: from, y: y + 38 * u, w, h: 50 * u }),
      { role: "label", maxLines: 1, align: wide ? start : "center", color: colors.muted },
      { opacity: clamp01(1.2 - near * 2) * s.grow(300, 500), prop: true },
    );
  });

  const event = c.events[now]!;
  // The old words leave as the camera does, just before the new ones come.
  const next = now + 1 < count ? s.beat(now + 1, count, FIRST) : Number.POSITIVE_INFINITY;
  const leaving = clamp01((s.realMs - next + 220) / 220);
  const since = now ? s.beat(now, count, FIRST) : 120;
  const picture = event.image ? s.image(event.image) : null;
  const visual = picture || event.icon;
  const [heading, rest] = split(
    body!,
    "rows",
    [c.heading ? (s.fitted ? s.pick(0.14, 0.2, 0.2) : 0.12) : 0.001, 1],
    c.heading ? 30 * u : 0,
  );
  if (c.heading)
    text(
      s,
      c.heading,
      heading!,
      s.fitted
        ? { role: "heading", max: 76, maxLines: s.pick(1, 2, 2), color: colors.muted }
        : { role: "heading", max: 50, min: 36, maxLines: 1, color: colors.muted },
      { at: 60, enter: "fade" },
    );
  ctx.save();
  ctx.globalAlpha *= 1 - EASE.inOut(leaving);
  ctx.translate((s.rtl ? 60 : -60) * u * leaving, 0);
  const [words, side] = !visual
    ? [rest!, null]
    : wide
      ? split(rest!, "columns", [1.25, 1], 80 * u).map((box) => s.along(box))
      : (split(rest!, "rows", [1, 0.82], 30 * u).reverse() as [typeof safe, typeof safe]).reverse();
  if (side && picture) photoPrint(s, picture, side, { at: since, tilt: now % 2 ? 2 : -2 });
  else if (side && event.icon) {
    const radius = Math.min(side.w, side.h) * (wide ? 0.4 : 0.42);
    badge(
      s,
      event.icon,
      { x: wide ? side.x + side.w / 2 : along(side.x + radius), y: side.y + side.h / 2 },
      radius,
      { from: since },
    );
  }
  const [when, what] = split(words!, "rows", [1, 0.72], 10 * u);
  text(
    s,
    event.when,
    when!,
    {
      role: "hero",
      align: start,
      max: s.pick(330, 300, 240),
      maxLines: 1,
      valign: "bottom",
      color: colors.accentText,
    },
    { at: since, enter: "mask", length: 480 },
  );
  text(
    s,
    event.text,
    what!,
    {
      role: "title",
      max: s.fitted ? s.pick(130, 110, 100) : s.pick(84, 84, 70),
      min: 44,
      maxLines: 3,
    },
    { at: since + s.after(180) },
  );
  ctx.restore();
}

function whole(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe, ctx } = s;
  const count = c.events.length;
  const wide = s.shape === "wide";
  const [head, body] = split(safe, "rows", [c.heading ? s.pick(0.2, 0.17, 0.2) : 0.001, 1], 24 * u);
  if (c.heading)
    text(
      s,
      c.heading,
      head!,
      { role: "title", max: s.fitted ? 110 : 88, maxLines: 2, valign: "middle" },
      { at: 60 },
    );
  const reach = (() => {
    let to = 0;
    for (let i = 0; i < count; i++) to += s.grow(s.beat(i, count) - 300, 700);
    return clamp01((to - 0.5) / count);
  })();
  const straight = split(
    body!,
    wide ? "columns" : "rows",
    c.events.map(() => 1),
    wide ? 26 * u : 0,
  );
  const cells = straight.map((cell) => s.along(cell));
  const y = body!.y + body!.h * 0.5;
  const x = s.along({ ...body!, x: body!.x + 34 * u, w: 0 }).x;
  const rail = wide
    ? [
        { x: s.rtl ? body!.x + body!.w : body!.x, y },
        { x: s.rtl ? body!.x : body!.x + body!.w, y },
      ]
    : [
        { x, y: body!.y },
        { x, y: body!.y + body!.h },
      ];
  line(s, rail, {
    color: mix(colors.bg, colors.muted, 0.45),
    width: 6 * u,
    progress: s.grow(0, 800),
  });
  line(s, rail, { color: colors.accent, width: 13 * u, progress: reach });
  const radiusOf = (event: Content["events"][number]) => (event.icon ? s.pick(62, 44, 44) : 20) * u;
  /** Wide: the year above the line and the words below it, so neighbours never touch. */
  const boxesOf = (i: number): [when: Box, what: Box] => {
    const cell = cells[i]!;
    const radius = radiusOf(c.events[i]!);
    if (wide)
      return [
        { x: cell.x + 22 * u, y: body!.y, w: cell.w - 44 * u, h: y - body!.y - radius - 24 * u },
        {
          x: cell.x,
          y: y + radius + 26 * u,
          w: cell.w,
          h: body!.y + body!.h - y - radius - 26 * u,
        },
      ];
    const when = s.along({
      x: body!.x + 114 * u,
      y: cell.y,
      w: cell.w - 114 * u,
      h: cell.h * 0.46,
    });
    return [when, { ...when, y: cell.y + cell.h * 0.48, h: cell.h * 0.48 }];
  };
  const whenOptions = {
    role: "title",
    max: s.fitted ? s.pick(150, 130, 110) : s.pick(120, 88, 72),
    min: 44,
    maxLines: 1,
    valign: "bottom",
  } as const;
  const whatOptions = {
    role: "body",
    max: s.fitted ? s.pick(68, 68, 60) : s.pick(56, 48, 48),
    min: 30,
    maxLines: wide ? 5 : 2,
  } as const;
  // Dates of one line look alike, and so do the words beside them.
  const [whenSize, whatSize] = s.fitted
    ? [
        commonSize(
          s,
          c.events.map((event, i) => [event.when, boxesOf(i)[0]]),
          whenOptions,
        ),
        commonSize(
          s,
          c.events.map((event, i) => [event.text, boxesOf(i)[1]]),
          whatOptions,
        ),
      ]
    : [whenOptions.max, whatOptions.max];
  c.events.forEach((event, i) => {
    const cell = cells[i]!;
    const at = s.beat(i, count);
    const place = Math.min(at, s.place(i));
    if (s.t < place) return;
    const told = s.grow(at, 300);
    const focus = s.attention(i, count) * told;
    const dot = wide ? { x: cell.x + cell.w * 0.5, y } : { x, y: cell.y + cell.h / 2 };
    const radius = radiusOf(event);
    const fill = mix(colors.muted, colors.accent, focus);
    for (const [from, color] of [
      [place, s.pale],
      [at, fill],
    ] as const) {
      if (s.t < from) continue;
      if (event.icon)
        badge(s, event.icon, dot, radius, {
          from,
          fill: color,
          color: from === place && place < at ? colors.muted : undefined,
        });
      else {
        ctx.fillStyle = color;
        circle(ctx, dot.x, dot.y, radius * s.arrive(from, 420));
        ctx.fill();
      }
    }
    const [when, what] = boxesOf(i);
    const align = wide ? "center" : s.rtl ? "right" : "left";
    text(
      s,
      event.when,
      when,
      {
        ...whenOptions,
        max: whenSize,
        align,
        color: mix(colors.muted, colors.accentText, focus),
      },
      { at: place + 80, enter: "mask" },
    );
    if (s.t < at) return;
    text(
      s,
      event.text,
      what,
      {
        ...whatOptions,
        max: whatSize,
        align,
        color: mix(colors.muted, colors.ink, focus),
      },
      { at: at + s.after(200) },
    );
  });
}
