import { z } from "zod";
import { asOne, backdrop } from "../art.ts";
import { alpha, contrast, isDark, mix, readable, watery } from "../color.ts";
import { figureAt, type Stop, writer } from "../data.ts";
import { clamp01, lerp } from "../ease.ts";
import { goldOf, type Land, landOf, shelf, wallOf } from "../scenery.ts";
import { circle, line, roundRect } from "../shapes.ts";
import { type Box, inset, type Stage } from "../stage.ts";
import { cue, figure, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z
  .strictObject({
    of: z.enum(["water", "coins"]).describe("what is in the jar"),
    title: words(48).optional(),
    levels: z
      .array(z.strictObject({ label: words(16), value: figure.min(0), cue }))
      .min(2)
      .max(5)
      .describe("how much is in it, one after another. A smaller value drains it"),
    full: figure.positive().optional().describe("the amount that fills it to the brim"),
    prefix: z.string().max(4).optional(),
    suffix: z.string().max(8).optional(),
  })
  .refine((c) => c.full === undefined || c.levels.every((l) => l.value <= c.full!), {
    error: "the full amount must be at least as large as every value",
    path: ["full"],
  })
  .refine((c) => c.levels.some((l) => l.value > 0), {
    error: "one value must be more than 0",
    path: ["levels"],
  });
type Content = z.infer<typeof Content>;

export const fill = template({
  id: "fill",
  title: "Jar",
  useFor:
    "A glass jar that fills or drains to 2 to 5 amounts: savings pile up as coins, a reservoir runs dry, a budget gets used. The amounts must be parts of the same thing.",
  variants: { jar: "a large glass jar on a table" },
  content: Content,
  example: {
    of: "coins",
    title: "Where the *savings* went",
    levels: [
      { label: "January", value: 8200 },
      { label: "After the roof", value: 3100 },
      { label: "After the car", value: 600 },
    ],
    full: 10000,
    prefix: "$",
  },
  minMs: 4000,
  // The last name shows late, so a long one needs time of its own.
  idealMs: (c) =>
    Math.max(
      5000,
      1900 * c.levels.length + readingMs(c) * 0.3,
      readingMs(c),
      1300 + 1000 * c.levels.at(-1)!.label.split(/\s+/).length,
    ),
  items: (c) => c.levels,
  ground: "alt",
  draw,
});

const MOVE_MS = 900;

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  asOne(s, (whole) => scene(whole, c));
}

function scene(s: Stage, c: Content) {
  const { ctx, w, h, u, safe, colors } = s;
  const land = landOf(s, "meadow");
  const count = c.levels.length;
  const values = c.levels.map((l) => l.value);
  const full = c.full ?? Math.max(...values) * 1.12;
  const start = (i: number) => s.beat(i, count, 300);
  const stops = values.map((value, i) => {
    const next = i < count - 1 ? start(i + 1) - start(i) : Number.POSITIVE_INFINITY;
    return { value, fromMs: start(i), untilMs: start(i) + Math.min(MOVE_MS, next * 0.6) };
  });
  const { value, stop: named } = figureAt(s.realMs, stops);
  const rate = (value - figureAt(s.realMs - 60, stops).value) / full;
  const now = Math.max(
    0,
    c.levels.findLastIndex((_, i) => s.t >= start(i)),
  );

  const wall = wallOf(s, land);
  const wide = s.shape === "wide";
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);
  if (wide) {
    const [x, y] = [w * (s.rtl ? 0.76 : 0.24), h * 0.8];
    ctx.fillStyle = mix(wall, land.dark, 0.4);
    ctx.fillRect(x - 330 * u, y, 660 * u, 22 * u);
    shelf(s, land, x, y);
  }
  const table = Math.min(h * 0.93, safe.y + safe.h + s.pick(30, 70, 40) * u);
  const top = mix(land.wood, land.ground, 0.35);
  ctx.fillStyle = top;
  ctx.fillRect(0, table - 26 * u, w, h);
  ctx.fillStyle = mix(top, land.dark, 0.3);
  ctx.fillRect(0, table + 26 * u, w, h);

  const jarH = Math.min(
    s.pick(760, 860, 560) * u,
    table - safe.y - s.pick(110, 520, s.fitted ? 290 : 210) * u,
  );
  const jarW = Math.min(jarH * 0.8, safe.w * s.pick(0.32, 0.58, 0.56));
  const jar = s.along({
    x: s.pick(w * 0.5, safe.x + 60 * u, safe.x + 60 * u),
    y: table - jarH,
    w: jarW,
    h: jarH,
  });
  // The shade that stands out from the wall.
  const blue = ["#2f86c1", "#8fd0f5", "#1b5f94"]
    .map((shade) => watery(colors.accent2, shade))
    .reduce((a, b) => (contrast(a, wall) >= 1.7 || contrast(a, wall) > contrast(b, wall) ? a : b));
  const arrive = s.arrive(0, 520);
  ctx.save();
  ctx.translate(0, (1 - arrive) * -60 * u);
  ctx.globalAlpha *= clamp01(arrive * 1.6);
  const glass = land.light;
  ctx.fillStyle = alpha(land.dark, 0.22);
  ctx.beginPath();
  ctx.ellipse(jar.x + jar.w / 2, table, jar.w * 0.56, 26 * u, 0, 0, Math.PI * 2);
  ctx.fill();
  if (c.of === "water")
    pipes(s, jar, rate, blue, mix(wall, isDark(wall) ? land.light : land.dark, 0.42));
  const body = { x: jar.x, y: jar.y + jar.h * 0.13, w: jar.w, h: jar.h * 0.87 };
  const radius = jar.w * 0.16;
  roundRect(ctx, body, radius);
  ctx.fillStyle = alpha(mix(glass, land.sky, 0.3), isDark(land.sky) ? 0.24 : 0.55);
  ctx.fill();
  const inner = inset(body, 16 * u);
  const level = (v: number) => inner.y + inner.h - (inner.h - 24 * u) * clamp01(v / full);
  ctx.save();
  roundRect(ctx, inner, radius * 0.86);
  ctx.clip();
  if (c.of === "water") water(s, inner, level(value), rate, blue);
  ctx.restore();
  if (c.of === "coins") coins(s, inner, jar, value / full, rate, land.dark);
  else if (rate > 1e-4) stream(s, jar, level(value), blue);

  // The glass: an edge, a shine, and the rim.
  roundRect(ctx, body, radius);
  ctx.strokeStyle = contrast(glass, land.sky) < 1.5 ? land.dark : glass;
  ctx.lineWidth = Math.max(8, s.theme.shape.line) * u;
  ctx.stroke();
  ctx.fillStyle = alpha("#ffffff", 0.3);
  roundRect(ctx, { x: body.x + 40 * u, y: body.y + 60 * u, w: 26 * u, h: body.h * 0.5 }, 13 * u);
  ctx.fill();
  // The neck is open: what falls in passes between its two sides.
  const rim = { x: jar.x + jar.w * 0.1, y: body.y - 44 * u, w: jar.w * 0.8, h: 44 * u };
  roundRect(ctx, rim, 12 * u);
  ctx.fillStyle = alpha(glass, 0.4);
  ctx.fill();
  ctx.stroke();

  marks(s, c, land, jar, level, start, now);
  ctx.restore();
  telling(
    s,
    c,
    land,
    value,
    named === undefined ? undefined : { ...stops[named]!, name: c.levels[named]!.label },
  );
}

function water(s: Stage, inner: Box, y: number, rate: number, color: string) {
  const { ctx, u } = s;
  // Shallow water has no waves, and an empty jar shows none at all.
  const calm = clamp01((inner.y + inner.h - y) / (50 * u));
  const high = (8 + Math.min(26, Math.abs(rate) * 900)) * u * calm;
  for (const [shade, shift, lift] of [
    [mix(color, "#ffffff", 0.35), 1.7, 10],
    [color, 0, 0],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y + inner.h);
    for (let i = 0; i <= 24; i++) {
      const wave = Math.sin(i * 0.55 + s.realMs / 260 + shift) * high;
      ctx.lineTo(inner.x + (inner.w * i) / 24, y - lift * u * calm + wave * 0.6);
    }
    ctx.lineTo(inner.x + inner.w, inner.y + inner.h);
    ctx.fillStyle = shade;
    ctx.fill();
  }
  const next = s.random("bubbles");
  ctx.fillStyle = alpha("#ffffff", 0.35);
  for (let i = 0; i < 12; i++) {
    const deep = inner.y + inner.h - y;
    const rise = (next() + s.realMs / (3000 + next() * 3000)) % 1;
    const x = inner.x + (0.08 + next() * 0.84) * inner.w;
    const r = (4 + next() * 7) * u;
    if (deep > 60 * u) {
      circle(ctx, x, inner.y + inner.h - rise * (deep - 30 * u), r);
      ctx.fill();
    }
  }
}

function stream(s: Stage, jar: Box, y: number, color: string) {
  const { ctx, u } = s;
  const wide = (24 + 3 * Math.sin(s.realMs / 60)) * u;
  const top = jar.y - 40 * u;
  ctx.fillStyle = color;
  ctx.fillRect(jar.x + jar.w / 2 - wide / 2, top, wide, Math.max(0, y + 6 * u - top));
}

/** A pipe over the jar that fills it, and a small tap at its foot that lets the water out. */
function pipes(s: Stage, jar: Box, rate: number, water: string, metal: string) {
  const { ctx, u, w, h } = s;
  const middle = jar.x + jar.w / 2;
  const y = jar.y - 100 * u;
  const right = !s.rtl;
  ctx.fillStyle = metal;
  ctx.fillRect(
    right ? middle - 26 * u : 0,
    y - 26 * u,
    right ? w - middle + 26 * u : middle + 26 * u,
    52 * u,
  );
  ctx.fillRect(middle - 26 * u, y, 52 * u, 54 * u);
  ctx.fillRect(middle - 36 * u, y + 44 * u, 72 * u, 18 * u);
  const side = s.rtl ? 1 : -1;
  const foot = { x: s.rtl ? jar.x + jar.w : jar.x, y: jar.y + jar.h - 96 * u };
  const out = foot.x + side * 34 * u;
  if (rate < -1e-4) {
    ctx.fillStyle = water;
    const wide = (15 + 2 * Math.sin(s.realMs / 60)) * u;
    ctx.fillRect(out - wide / 2, foot.y, wide, h - foot.y);
  }
  ctx.fillStyle = metal;
  ctx.fillRect(Math.min(foot.x, out) - 14 * u, foot.y - 14 * u, 34 * u + 28 * u, 28 * u);
  ctx.fillRect(out - 14 * u, foot.y, 28 * u, 34 * u);
  ctx.fillRect(out - 5 * u, foot.y - 34 * u, 10 * u, 24 * u);
  ctx.fillRect(out - 22 * u, foot.y - 40 * u, 44 * u, 12 * u);
}

/** Coins lie in uneven rows. New ones fall in, and those that are spent fly out again. */
function coins(s: Stage, inner: Box, jar: Box, share: number, rate: number, dark: string) {
  const { ctx, u } = s;
  const gold = goldOf(s);
  const across = 7;
  const wide = inner.w / across;
  const thick = wide * 0.36;
  const rows = Math.floor((inner.h - 24 * u) / thick);
  const total = rows * across;
  const lie = share * total;
  const next = s.random("coins");
  const [edge, face] = [mix(gold, dark, 0.35), mix(gold, "#ffffff", 0.22)];
  const coin = (x: number, y: number, tilt: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    for (const [color, lift, size] of [
      [edge, 0, 1],
      [gold, -thick * 0.42, 1],
      [face, -thick * 0.42, 0.66],
    ] as const) {
      ctx.beginPath();
      ctx.ellipse(0, lift, wide * 0.52 * size, wide * 0.2 * size, 0, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.restore();
  };
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / across);
    const jitter = [next(), next(), next()] as const;
    if (i >= lie) continue;
    // Rows shift by half a coin, and the outer ones stay inside the glass.
    const x =
      inner.x + ((i % across) + 0.5 + (row % 2 ? 0.16 : -0.16) + (jitter[0] - 0.5) * 0.3) * wide;
    const y = inner.y + inner.h - (row + 0.55) * thick + (jitter[1] - 0.5) * thick * 0.5;
    coin(
      Math.max(inner.x + wide * 0.5, Math.min(inner.x + inner.w - wide * 0.5, x)),
      Math.min(y, inner.y + inner.h - thick * 0.45),
      (jitter[2] - 0.5) * 0.36,
    );
  }
  if (Math.abs(rate) < 2e-3) return;
  const top = s.shape === "wide" ? -60 * u : jar.y - 90 * u;
  const surface = inner.y + inner.h - (lie / across) * thick;
  for (let i = 0; i < 5; i++) {
    const p = (s.realMs / 520 + i / 5) % 1;
    const x = jar.x + jar.w * (0.5 + (((i * 37) % 10) / 10 - 0.45) * 0.4);
    const y = rate > 0 ? lerp(top, surface, p * p) : lerp(surface, top, p);
    coin(x, y, s.realMs / 200 + i);
  }
}

function marks(
  s: Stage,
  c: Content,
  land: Land,
  jar: Box,
  level: (v: number) => number,
  start: (i: number) => number,
  now: number,
) {
  const { u, colors } = s;
  const side = s.rtl ? -1 : 1;
  const x = s.rtl ? jar.x : jar.x + jar.w;
  const end = s.rtl ? s.safe.x : s.safe.x + s.safe.w;
  const write = writer(
    c,
    c.levels.map((l) => l.value),
  );
  const roomy = s.fitted && c.levels.length < 5;
  const gap = (roomy ? 124 : 104) * u;
  // Labels of close levels move apart.
  const order = c.levels.map((l, i) => ({ i, y: level(l.value) })).sort((a, b) => a.y - b.y);
  order.forEach((mark, k) => {
    if (k) mark.y = Math.max(mark.y, order[k - 1]!.y + gap);
  });
  const low = Math.min(
    jar.y + jar.h - (roomy ? 104 : 84) * u,
    s.safe.y + s.safe.h - (roomy ? 74 : 56) * u,
  );
  for (let k = order.length - 1; k >= 0; k--)
    order[k]!.y = Math.min(order[k]!.y, low - (order.length - 1 - k) * gap);
  for (const { i, y } of order) {
    const item = c.levels[i]!;
    const at = start(i) + (i ? MOVE_MS * 0.55 : 150);
    const p = s.grow(at, 360);
    if (p <= 0) continue;
    const ink = readable(colors.ink, [wallOf(s, land)]);
    line(
      s,
      [
        { x: x - side * 26 * u, y: level(item.value) },
        { x: x + side * 22 * u, y: level(item.value) },
        { x: x + side * 52 * u, y },
      ],
      { color: i === now ? colors.accent : ink, width: 7 * u, progress: p, rough: 0.2 },
    );
    const from = x + side * 68 * u;
    const area = {
      x: Math.min(from, end),
      y: y - 50 * u,
      w: Math.abs(end - from),
      h: 56 * u,
    };
    const motion = { at: at + 120, enter: "fade" } as const;
    const common = {
      maxLines: 1,
      align: s.rtl ? "right" : "left",
      color: ink,
      on: wallOf(s, land),
    } as const;
    text(
      s,
      write(item.value),
      area,
      { role: "label", max: roomy ? 66 : s.pick(54, 54, 66), min: 30, weight: 700, ...common },
      motion,
    );
    text(
      s,
      item.label,
      { ...area, y: y + (roomy ? 16 : 8) * u, h: (roomy ? 54 : 44) * u },
      { role: "label", max: roomy ? 46 : 40, min: 24, ...common },
      motion,
    );
  }
}

function telling(s: Stage, c: Content, land: Land, value: number, named?: Stop & { name: string }) {
  const { u, safe, colors } = s;
  const width = s.pick(safe.w * 0.48, safe.w, safe.w);
  const wall = wallOf(s, land);
  const ink = readable(colors.ink, [wall]);
  let y = safe.y + s.pick(safe.h * 0.12, 0, 0);
  if (c.title) {
    const area = s.along({
      x: safe.x,
      y,
      w: width,
      h: s.pick(190, s.fitted ? 160 : 120, s.fitted ? 170 : 80) * u,
    });
    const options = { role: "heading", max: 76, min: 40, maxLines: 2 } as const;
    const { box } = layout(s, c.title, area, options);
    text(s, c.title, area, { ...options, color: ink, on: wall }, { at: 60 });
    y = box.y + box.h + 26 * u;
  }
  // A square frame has no room for it. There the marks beside the jar are larger.
  if (s.shape === "square") return;
  const write = writer(
    c,
    c.levels.map((l) => l.value),
  );
  const area = s.along({ x: safe.x, y, w: width, h: s.pick(210, 190, 140) * u });
  // A number has no direction of its own, so it is told to stand on the side of the words.
  const align = s.rtl ? "right" : "left";
  const big = { role: "hero", max: s.pick(200, 190, 140), min: 70, maxLines: 1, align } as const;
  const longest = c.levels
    .map((l) => write(l.value))
    .reduce((a, b) => (b.length > a.length ? b : a));
  const { size, box } = layout(s, longest, area, big);
  const color = readable(colors.accentText, [wall]);
  text(
    s,
    write(value),
    area,
    { ...big, max: size / u, color, on: wall },
    { at: 160, enter: "fade", prop: !named },
  );
  if (!named) return;
  text(
    s,
    named.name,
    { ...area, y: box.y + box.h + 14 * u, h: (s.fitted ? 74 : 60) * u },
    { role: "body", max: s.fitted ? 60 : 48, min: 30, maxLines: 1, color: ink, on: wall },
    { at: named.untilMs, enter: "fade" },
  );
}
