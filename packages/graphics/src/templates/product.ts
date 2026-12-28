import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, isDark, mix } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { type Crop, circle, coverImage, cropOf, fillBox, roundRect, spotIn } from "../shapes.ts";
import type { Box, Picture, Stage } from "../stage.ts";
import { photoId, readingMs, Spot, template, words } from "../template.ts";
import { drawLayout, layout, type TextOptions } from "../text.ts";
import { button } from "./end.ts";

const part = z.number().min(0).max(1);
const Content = z
  .strictObject({
    image: photoId,
    product: z
      .strictObject({ x: part, y: part, w: part.min(0.02), h: part.min(0.02) })
      .default({ x: 0.5, y: 0.5, w: 0.6, h: 0.6 })
      .describe(
        "the thing for sale in the picture: its middle and its size, as parts of the picture",
      ),
    detail: Spot.optional().describe("a spot of it that is worth a close look"),
    alive: z
      .enum(["flame", "lighting", "steam", "tap"])
      .optional()
      .describe(
        "what goes on at the detail: a burning flame, a flame that lights up the dark, rising steam, a finger that taps",
      ),
    views: z
      .array(z.enum(["whole", "product", "detail"]))
      .min(1)
      .max(4)
      .default(["product"])
      .describe("what the camera shows, one after another"),
    closest: z.number().min(1).max(4).default(2.5).describe("most enlargement the picture bears"),
    title: words(40).optional(),
    price: words(14).optional().describe("as it is written in the shop, such as ₹499"),
    note: words(60).optional(),
    action: words(24).optional().describe("what to do next, on a button"),
  })
  .refine((c) => c.title || !c.note, { error: "a note needs a title above it", path: ["note"] });
type Content = z.infer<typeof Content>;

/** How long the camera takes to land after a cut. */
const LAND_MS = 420;

export const product = template({
  id: "product",
  title: "Product",
  useFor: "One picture of something for sale, large and moving, with a few words or its price.",
  variants: {
    poster: "the picture melts into the colour that carries the words",
    full: "the picture fills the frame, large words across its foot",
    window: "the picture in an arch, words above it",
    phone: "a picture of a screen, in a phone that floats",
  },
  content: Content,
  example: {
    image: "example",
    product: { x: 0.5, y: 0.5, w: 0.6, h: 0.6 },
    detail: { x: 0.35, y: 0.6 },
    views: ["detail", "product"],
    closest: 2.5,
    title: "Turned by hand",
    note: "One bowl at a time",
  },
  minMs: 900,
  stays: true,
  idealMs: (c) => Math.max(2600, readingMs(c)),
  items: (c) => c.views.map(() => ({})),
  draw(s, c) {
    if (s.variant === "full") full(s, c);
    else if (s.variant === "window") arch(s, c);
    else if (s.variant === "phone") phone(s, c);
    else poster(s, c);
  },
});

/** Where the camera is now. It lands on each view with a short rush, then keeps creeping in. */
function camera(s: Stage, c: Content) {
  const count = c.views.length;
  const now = Math.max(0, s.current(count, 0));
  const from = now ? s.beat(now, count, 0) : 0;
  const until = now < count - 1 ? s.beat(now + 1, count, 0) : s.durationMs;
  const gone = s.realMs - from;
  const p = clamp01(gone / Math.max(1, until - from));
  // The clip begins on a full picture that already moves.
  const rush = (1 - EASE.out(clamp01(gone / LAND_MS))) * (now ? 0.22 : 0.12);
  const side = (now + s.seed) % 2 ? 1 : -1;
  const turn = side * lerp(1.3, -0.5, p);
  return { see: c.views[now]!, push: 1.02 + rush + 0.09 * p, turn, side, p };
}

/** How far to enlarge a picture that fills the box, and which spot of it to look at. */
function framing(c: Content, picture: Picture, box: Box, see: Content["views"][number]) {
  const scale = Math.max(box.w / picture.width, box.h / picture.height);
  const { product: thing, closest } = c;
  // The product as large as it goes without touching the edges.
  const fits = Math.min(
    (0.88 * box.w) / (thing.w * picture.width * scale),
    (0.82 * box.h) / (thing.h * picture.height * scale),
  );
  const near = Math.max(1, Math.min(closest, fits));
  // Words need room beside the detail.
  const nearer = near * (hasWords(c) ? 1.5 : 1.9);
  if (see === "detail")
    return { zoom: Math.max(near, Math.min(closest, nearer)), at: c.detail ?? thing };
  return { zoom: see === "whole" ? 1 : near, at: thing };
}

/**
 * The picture in a box, seen by a camera that is never quite still. `middle` is where the product
 * stands in the box, from 0 at its top to 1.
 */
function filmed(s: Stage, c: Content, box: Box, middle = 0.5) {
  const { ctx } = s;
  const picture = s.image(c.image);
  fillBox(ctx, box, mix(s.colors.surface, s.colors.muted, 0.25));
  if (!picture) return;
  const { see, push, turn, side, p } = camera(s, c);
  const { zoom: near, at } = framing(c, picture, box, see);
  const zoom = near * push;
  // Large enough that a turned picture still covers its corners.
  const more = 1.03 + Math.max(box.w / box.h, box.h / box.w) * 0.025;
  const w = box.w * more;
  const h = box.h * more;
  const tall = h / (Math.max(w / picture.width, h / picture.height) * zoom * picture.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.rotate((turn * Math.PI) / 180);
  const whole = { x: -w / 2, y: -h / 2, w, h };
  const crop = {
    ...{ zoom, focusX: at.x + side * (p - 0.5) * 0.05 },
    focusY: at.y + (0.5 - middle) * tall,
  };
  coverImage(ctx, picture, whole, crop);
  if (c.alive && c.detail) goOn(s, c.alive, picture, whole, crop, c.detail);
  ctx.restore();
  if (!c.alive) shine(s, box, p);
}

/** What goes on in the picture: a still photo in which something moves. */
function goOn(
  s: Stage,
  what: NonNullable<Content["alive"]>,
  picture: Picture,
  box: Box,
  crop: Crop,
  spot: { x: number; y: number },
) {
  const at = spotIn(picture, box, crop, spot);
  const { scale } = cropOf(picture, box, crop);
  if (what === "steam") steam(s, at, Math.min(picture.width, picture.height) * scale);
  else if (what === "tap") tap(s, at, picture.width * scale * 0.055);
  else flame(s, picture, box, crop, at, scale, what === "lighting");
}

/** The flame dances and its light breathes. If it is just lit, the dark around it gives way. */
function flame(
  s: Stage,
  picture: Picture,
  box: Box,
  crop: Crop,
  at: { x: number; y: number },
  scale: number,
  justLit: boolean,
) {
  const { ctx, realMs: ms } = s;
  const { x: left, y: top } = cropOf(picture, box, crop);
  const reach = Math.min(picture.width, picture.height) * 0.16 * scale;
  const step = Math.max(3, reach / 45);
  const across = (x: number) => left + (x - box.x) / scale;
  // Each row is pulled to one side and stays in place at both its ends, so nothing tears.
  for (let y = at.y - reach; y < at.y + reach; y += step) {
    const part = (y - at.y + reach) / (reach * 2);
    const sway = Math.sin(ms / 95 + part * 5) * 0.6 + Math.sin(ms / 61 + part * 9) * 0.4;
    const pull = sway * Math.sin(Math.PI * part) ** 2 * reach * 0.1;
    const from = top + (y - box.y) / scale;
    const rows = (step + 1) / scale;
    if (from < 0 || from + rows > picture.height) continue;
    const halves = [
      [at.x - reach, at.x, at.x - reach, at.x + pull],
      [at.x, at.x + reach, at.x + pull, at.x + reach],
    ] as const;
    if (across(at.x - reach) < 0 || across(at.x + reach) > picture.width) continue;
    for (const [a, b, toA, toB] of halves)
      ctx.drawImage(
        picture.source,
        ...([across(a), from, across(b) - across(a), rows] as const),
        ...([toA, y, toB - toA, step + 1] as const),
      );
  }
  const flicker = 0.75 + 0.15 * Math.sin(ms / 83) + 0.1 * Math.sin(ms / 37 + 1);
  const far = Math.hypot(box.w, box.h);
  const glow = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, reach * 3.2);
  glow.addColorStop(0, alpha("#ffb14a", 0.42 * flicker));
  glow.addColorStop(1, alpha("#ffb14a", 0));
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.fillStyle = glow;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
  const lit = justLit ? EASE.out(clamp01(ms / 1100)) : 1;
  if (lit === 1) return;
  const wide = reach * lerp(1.1, 7, lit);
  const dark = ctx.createRadialGradient(at.x, at.y, wide * 0.35, at.x, at.y, Math.max(wide, 1));
  dark.addColorStop(0, "rgba(10,5,0,0)");
  dark.addColorStop(1, `rgba(10,5,0,${0.9 * (1 - lit)})`);
  ctx.fillStyle = dark;
  ctx.fillRect(at.x - far * 2, at.y - far * 2, far * 4, far * 4);
}

/** Soft puffs that rise, spread, and vanish. */
function steam(s: Stage, at: { x: number; y: number }, size: number) {
  const { ctx } = s;
  const puffs = 9;
  for (let i = 0; i < puffs; i++) {
    const age = (s.realMs / 2600 + i / puffs) % 1;
    const x = at.x + Math.sin(age * 5 + i * 2.1) * size * 0.05 + (i % 3) * size * 0.03;
    const y = at.y - age * size * 0.5;
    const r = size * (0.05 + 0.12 * age);
    const cloud = ctx.createRadialGradient(x, y, 0, x, y, r);
    cloud.addColorStop(0, `rgba(255,255,255,${0.34 * Math.sin(Math.PI * age)})`);
    cloud.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = cloud;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

/** A fingertip comes in, presses, and a ring runs out from it, again and again. */
function tap(s: Stage, at: { x: number; y: number }, finger: number) {
  const { ctx, colors } = s;
  const ms = s.realMs % 1500;
  const down = ms < 350 ? EASE.out(ms / 350) : 1 - EASE.out(clamp01((ms - 520) / 500));
  const ring = clamp01((ms - 330) / 700);
  if (ring > 0 && ring < 1) {
    ctx.strokeStyle = alpha(colors.accent, 1 - ring);
    ctx.lineWidth = finger * 0.14 * (1 - ring * 0.6);
    circle(ctx, at.x, at.y, finger * (0.9 + 2 * EASE.out(ring)));
    ctx.stroke();
  }
  if (down <= 0) return;
  ctx.fillStyle = `rgba(20,20,24,${0.42 * down})`;
  circle(ctx, at.x, at.y, finger * lerp(1.5, 1, down));
  ctx.fill();
  ctx.strokeStyle = `rgba(255,255,255,${0.9 * down})`;
  ctx.lineWidth = finger * 0.06;
  ctx.stroke();
}

/** A soft band of light that passes over once. */
function shine(s: Stage, box: Box, p: number) {
  if (p <= 0 || p >= 1) return;
  const { ctx } = s;
  const x = box.x + box.w * lerp(-0.6, 1.6, EASE.inOut(p));
  const band = ctx.createLinearGradient(
    x - box.w * 0.35,
    box.y,
    x + box.w * 0.35,
    box.y + box.h * 0.3,
  );
  band.addColorStop(0, "rgba(255,255,255,0)");
  band.addColorStop(0.5, "rgba(255,255,255,0.1)");
  band.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = band;
  ctx.fillRect(box.x, box.y, box.w, box.h);
}

/** Colour that grows from nothing at `from` to solid at `to`, along one axis. */
function melt(s: Stage, box: Box, way: "x" | "y", from: number, to: number) {
  const { ctx, colors } = s;
  const fade =
    way === "y"
      ? ctx.createLinearGradient(0, from, 0, to)
      : ctx.createLinearGradient(from, 0, to, 0);
  for (const at of [0, 0.25, 0.5, 0.75, 1]) fade.addColorStop(at, alpha(colors.bg, EASE.inOut(at)));
  ctx.fillStyle = fade;
  ctx.fillRect(box.x, box.y, box.w, box.h);
}

/** Title, price, note, and button, as large as their room allows, one under the other. */
function stack(
  s: Stage,
  c: Content,
  room: Box,
  align: "left" | "center",
  valign: "middle" | "bottom",
  onCard = false,
) {
  const { u, colors, ctx } = s;
  const gap = 26 * u;
  const press = 150 * u;
  const actionH = c.action ? press + gap : 0;
  const noteH = c.note ? Math.min(150 * u, room.h * 0.24) : 0;
  const left = Math.max(80 * u, room.h - actionH - noteH);
  const priceH = c.price ? left * (c.title ? 0.56 : 1) : 0;
  const base = { align, on: colors.bg } as const;
  const fit = (value: string, h: number, options: Partial<TextOptions>) =>
    layout(s, value, { ...room, h: Math.max(40 * u, h) }, { role: "title", ...base, ...options });
  const title = c.title
    ? fit(c.title, left - priceH - (c.price ? gap : 0), {
        role: "hero",
        max: c.price ? 120 : s.pick(190, 184, 150),
        min: 60,
        maxLines: 3,
      })
    : null;
  const price = c.price
    ? layout(
        s,
        c.price,
        {
          ...room,
          x: room.x + room.w * 0.08,
          w: room.w * 0.84,
          h: Math.max(60 * u, priceH - 50 * u),
        },
        {
          role: "hero",
          max: 330,
          min: 90,
          maxLines: 1,
          align,
          color: colors.onAccent,
          on: colors.accent,
        },
      )
    : null;
  const note = c.note
    ? fit(c.note, noteH - gap, { role: "body", max: 60, min: 40, maxLines: 2, color: colors.ink })
    : null;
  const heights = [
    title?.box.h,
    price && price.box.h + 50 * u,
    note?.box.h,
    c.action && press,
  ].filter((h): h is number => !!h);
  const total = heights.reduce((sum, h) => sum + h, 0) + gap * (heights.length - 1);
  let y = room.y + Math.max(0, room.h - total) / (valign === "middle" ? 2 : 1);
  const at = <L extends NonNullable<typeof title>>(l: L, top: number): L => ({
    ...l,
    box: { ...l.box, y: top },
  });
  if (onCard) {
    const wide = Math.max(...[title, price, note].map((l) => l?.box.w ?? 0));
    const pad = 44 * u;
    ctx.save();
    ctx.translate(room.x + wide / 2, y + total / 2);
    ctx.rotate((-2 * Math.PI) / 180);
    const size = s.arrive(0, 300);
    ctx.scale(size, size);
    const card = {
      ...{ x: -wide / 2 - pad, y: -total / 2 - pad },
      ...{ w: wide + pad * 2, h: total + pad * 2 },
    };
    const radius = Math.min(s.theme.shape.radius, 40) * u;
    fillBox(
      ctx,
      { ...card, x: card.x + 14 * u, y: card.y + 18 * u },
      alpha("#000000", 0.2),
      radius,
    );
    fillBox(ctx, card, colors.bg, radius);
    ctx.restore();
  }
  if (title) {
    drawLayout(s, at(title, y), { at: 0, by: "word", enter: "mask", stagger: 90, length: 420 });
    y += title.box.h + gap;
  }
  if (price) {
    const h = price.box.h + 50 * u;
    const p = s.arrive(s.after(title ? 380 : 60), 420);
    if (p > 0) {
      const tag = { x: price.box.x - 56 * u, y, w: price.box.w + 112 * u, h };
      ctx.save();
      ctx.translate(tag.x + tag.w / 2, tag.y + tag.h / 2);
      ctx.rotate((-3 * Math.PI) / 180);
      const breath = 1 + 0.012 * Math.sin(s.realMs / 260);
      ctx.scale((1.5 - 0.5 * p) * breath, (1.5 - 0.5 * p) * breath);
      ctx.translate(-tag.x - tag.w / 2, -tag.y - tag.h / 2);
      ctx.globalAlpha *= clamp01(p * 3);
      fillBox(ctx, tag, colors.accent, Math.min(s.theme.shape.radius, 40) * u);
      drawLayout(s, at(price, y + 25 * u), { enter: "none" });
      ctx.restore();
    }
    y += h + gap;
  }
  if (note) {
    drawLayout(s, at(note, y), { at: s.after(c.price ? 900 : 520), enter: "fade" });
    y += note.box.h + gap;
  }
  if (c.action) {
    const label = { role: "label", max: 64, weight: 700, maxLines: 1 } as const;
    const width = layout(s, c.action, { ...room, h: press }, label).box.w + 84 * u;
    const w = Math.min(room.w, width);
    const x = align === "center" ? room.x + (room.w - w) / 2 : room.x;
    button(s, c.action, undefined, { x, y, w, h: press }, s.after(500), label.max);
  }
}

const hasWords = (c: Content) => !!(c.title || c.price || c.action);

function poster(s: Stage, c: Content) {
  const { safe, w, h, u } = s;
  if (!hasWords(c)) return filmed(s, c, { x: 0, y: 0, w, h });
  backdrop(s, "plain");
  if (s.shape === "tall") {
    // The words stand on top, because phone apps cover the foot of the picture.
    const top = h * (c.price ? 0.36 : 0.3);
    const box = { x: 0, y: top, w, h: h - top };
    filmed(s, c, box, 0.54);
    melt(s, { ...box, y: top - 2, h: h * 0.2 }, "y", top + h * 0.2, top + 4 * u);
    stack(s, c, { ...safe, h: top + h * 0.06 - safe.y }, "center", "middle");
    return;
  }
  const x = w * 0.42;
  const box = { x, y: 0, w: w - x, h };
  filmed(s, c, box);
  melt(s, { ...box, x: x - 2, w: w * 0.2 }, "x", x + w * 0.2, x + 4 * u);
  stack(s, c, { ...safe, w: x + w * 0.04 - safe.x }, "left", "middle");
}

function full(s: Stage, c: Content) {
  const { safe, w, h } = s;
  filmed(s, c, { x: 0, y: 0, w, h }, c.price ? 0.18 : hasWords(c) ? 0.25 : 0.5);
  if (!hasWords(c)) return;
  // Left of the buttons and above the texts that phone apps lay over the foot of a tall video.
  const room =
    s.shape === "tall"
      ? {
          x: safe.x,
          y: h * (c.price ? 0.3 : 0.4),
          w: w * 0.822 - safe.x,
          h: h * (c.price ? 0.38 : 0.28),
        }
      : { ...safe, y: safe.y + safe.h * 0.55, h: safe.h * 0.45 };
  // The small words of a screen would show through a shade.
  const isScreen = c.alive === "tap";
  if (!isScreen) shade(s, room);
  stack(s, c, room, "left", "bottom", isScreen);
}

/** The ground colour behind words in the middle of a picture, which shows again under them. */
function shade(s: Stage, room: Box) {
  const { ctx, colors, w, h } = s;
  const band = ctx.createLinearGradient(0, 0, 0, h);
  const top = room.y / h;
  const foot = (room.y + room.h) / h;
  const stops = [
    [0, 0],
    [top - 0.06, 0],
    [top + (foot - top) * 0.3, 0.72],
    [foot, 0.8],
    [Math.min(1, foot + 0.14), 0.5],
  ] as const;
  for (const [at, part] of stops) band.addColorStop(at, alpha(colors.bg, part));
  ctx.save();
  // A dark ground darkens the photo and keeps its colours. A plain layer would turn them muddy.
  if (isDark(colors.bg)) ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** A large soft shape that stands behind the product and drifts. */
function halo(s: Stage, x: number, y: number, r: number) {
  const { ctx, colors } = s;
  ctx.fillStyle = mix(colors.bg, colors.accent2, 0.55);
  circle(ctx, x + Math.sin(s.realMs / 1400) * 18 * s.u, y, r * (0.82 + 0.18 * s.grow(0, 900)));
  ctx.fill();
}

function arch(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { ctx, safe, w, h, u } = s;
  const tall = s.shape !== "wide";
  const worded = hasWords(c);
  // It stands on the foot of the frame, and the words are above it.
  const top = h * (worded ? 0.43 : 0.12);
  const area = tall
    ? { x: w * 0.12, y: top, w: w * 0.76, h: h * 1.03 - top }
    : { x: w * 0.53, y: h * 0.1, w: w * 0.38, h: h * 0.93 };
  halo(s, area.x + area.w * 0.5, area.y + area.w * 0.5, area.w * 0.62);
  const rise = (1 - s.arrive(0, 620)) * 90 * u;
  ctx.save();
  const box = { ...area, y: area.y + rise };
  const round = Math.min(box.w, box.h) * 0.46;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, [round, round, 0, 0]);
  ctx.clip();
  filmed(s, c, box);
  ctx.restore();
  const room = tall ? { ...safe, h: area.y - safe.y - 24 * u } : { ...safe, w: w * 0.46 - safe.x };
  stack(s, c, room, tall ? "center" : "left", "middle");
}

function phone(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { ctx, safe, w, h, u } = s;
  const picture = s.image(c.image);
  const tall = s.shape !== "wide";
  const worded = hasWords(c);
  const area = tall
    ? { x: 0, y: h * (worded ? 0.38 : 0.1), w, h: h * (worded ? 0.6 : 0.8) }
    : { x: w * 0.5, y: h * 0.06, w: w * 0.44, h: h * 0.88 };
  halo(s, area.x + area.w / 2, area.y + area.h * 0.5, Math.min(area.w, area.h) * 0.46);
  const long = Math.max(1.5, Math.min(2.3, picture ? picture.height / picture.width : 2));
  // Under words it stands so large that its foot runs off the frame.
  const deep = s.shape === "tall" && worded;
  const bodyW = Math.min(area.w * s.pick(0.9, 0.72, 0.6), (area.h / long) * (deep ? 1.5 : 1));
  const body = { x: -bodyW / 2, y: (-bodyW * long) / 2, w: bodyW, h: bodyW * long };
  const { see, push, turn } = camera(s, c);
  // A close view brings its part of the screen to the middle.
  const near = see === "detail" ? 1 : 0;
  const spot = c.detail ?? c.product;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  const middle = deep ? area.y + body.h / 2 + 20 * u : area.y + area.h / 2;
  const lift = (1 - s.arrive(0, 700)) * h * 0.25;
  ctx.translate(area.x + area.w / 2, middle + lift + Math.sin(s.realMs / 700) * 9 * u);
  ctx.rotate(((turn * 2.4 - 1) * Math.PI) / 180);
  const scale = push * (near ? 1.75 : 0.92);
  ctx.scale(scale, scale);
  ctx.translate(-(spot.x - 0.5) * body.w * near, -(spot.y - 0.5) * body.h * near);
  const rim = bodyW * 0.032;
  const corner = bodyW * 0.13;
  const shadow = { ...body, x: body.x + 26 * u, y: body.y + 34 * u };
  fillBox(ctx, shadow, alpha("#000000", 0.22), corner);
  fillBox(ctx, body, "#121315", corner);
  const screen = { x: body.x + rim, y: body.y + rim, w: body.w - rim * 2, h: body.h - rim * 2 };
  roundRect(ctx, screen, corner - rim);
  ctx.clip();
  if (picture) {
    coverImage(ctx, picture, screen);
    if (c.alive && c.detail) goOn(s, c.alive, picture, screen, {}, c.detail);
  } else fillBox(ctx, screen, s.colors.surface);
  ctx.restore();
  if (!worded) return;
  const room = tall ? { ...safe, h: area.y - safe.y - 10 * u } : { ...safe, w: w * 0.48 - safe.x };
  if (tall) {
    // A phone that comes close must not run into the words.
    fillBox(ctx, { x: 0, y: 0, w, h: area.y - 60 * u }, s.colors.bg);
    melt(s, { x: 0, y: area.y - 61 * u, w, h: 90 * u }, "y", area.y + 29 * u, area.y - 60 * u);
  }
  stack(s, c, room, tall ? "center" : "left", "middle");
}
