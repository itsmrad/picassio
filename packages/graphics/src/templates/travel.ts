import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, contrast, mix, readable } from "../color.ts";
import { figureAt, writer } from "../data.ts";
import { clamp01, EASE, lerp, noise } from "../ease.ts";
import {
  distance,
  foreground,
  type Land,
  landOf,
  PLACES,
  type Place,
  prop,
  weather,
} from "../scenery.ts";
import { fillBox, line, type Point, panel, trace } from "../shapes.ts";
import { type Box, inset, type Stage } from "../stage.ts";
import { cue, figure, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";
import { THING_NAMES, THINGS } from "../things.ts";

const Content = z.strictObject({
  thing: z.enum(THING_NAMES),
  place: z.enum(PLACES).optional(),
  title: words(48).optional(),
  stops: z
    .array(z.strictObject({ label: words(18), value: figure.optional(), cue }))
    .min(2)
    .max(5)
    .describe("where it passes. A snowball, boulder, ball, or coin grows with the values"),
  prefix: z.string().max(4).optional(),
  suffix: z.string().max(8).optional(),
});
type Content = z.infer<typeof Content>;

export const travel = template({
  id: "travel",
  title: "Journey",
  useFor:
    "A drawn scene in which something moves past 2 to 5 moments: a snowball rolls downhill and grows with the amounts, a coin climbs, a ship or a train goes from place to place.",
  variants: {
    down: "down a slope: growth that feeds itself, or a fall",
    up: "up a slope: effort, progress",
    along: "across level land, water, or the sky",
  },
  content: Content,
  example: {
    thing: "snowball",
    title: "Small savings pick up *speed*",
    stops: [
      { label: "Year 1", value: 1200 },
      { label: "Year 10", value: 17300 },
      { label: "Year 30", value: 122000 },
    ],
    prefix: "$",
  },
  minMs: 4000,
  idealMs: (c) => Math.max(5500, 1800 * c.stops.length + readingMs(c) * 0.35),
  items: (c) => c.stops,
  suits: (c) => (THINGS[c.thing].rolls ? ["down"] : ["along"]),
  ground: "alt",
  draw,
});

const HOME: Partial<Record<Content["thing"], Place>> = { snowball: "snow", ship: "sea" };

/** When it gets to each stop. */
const arrivalsOf = (s: Stage, count: number) =>
  Array.from({ length: count }, (_, i) => s.beat(i, count, 700) + s.after(260));

/** The figure moves just before each stop, and rests with its name the remaining time. */
const COUNT_MS = 800;

/** How many stops it has passed, from below 0 as it comes in, to the last one and a little beyond. */
function pen(s: Stage, count: number, ms = s.realMs): number {
  const arrivals = arrivalsOf(s, count);
  let at = lerp(-0.75, 0, EASE.soft(clamp01(ms / arrivals[0]!)));
  for (let i = 1; i < count; i++) {
    const from = arrivals[i - 1]!;
    const p = clamp01((ms - from) / Math.max(1, arrivals[i]! - from));
    at += lerp(p, EASE.inOut(p), 0.75);
  }
  const rest = Math.max(0, ms - arrivals.at(-1)!);
  return at + 0.05 * (1 - Math.exp(-rest / 900));
}

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const thing = THINGS[c.thing];
  const place = thing.floats ? "sea" : (c.place ?? HOME[c.thing] ?? "meadow");
  const land = landOf(s, place);
  const { ctx, u, w, h, safe } = s;
  const count = c.stops.length;
  const at = pen(s, count);
  const last = count - 1;
  const done = clamp01(at / last);
  const way = thing.floats || s.variant === "along" ? 0 : s.variant === "up" ? -1 : 1;
  const steep = way * s.pick(0.23, 0.36, 0.28);

  // The camera draws back as the journey gets longer, so that every stop so far stays in view.
  const spacing = spacingOf(s);
  const ends = { first: w * s.pick(0.13, 0.17, 0.16), last: w * s.pick(0.74, 0.7, 0.72) };
  const bx = lerp(w * (way ? 0.3 : 0.34), ends.last, done);
  const firstX = lerp(bx, ends.first, clamp01(at));
  const zoom = at > 0 ? Math.min(1, (bx - firstX) / Math.max(1, at * spacing) || 1) : 1;
  const floor = safe.y + safe.h;
  const by =
    way > 0
      ? lerp(floor - h * s.pick(0.1, 0.09), floor - h * 0.012, done)
      : way < 0
        ? lerp(floor - h * 0.03, floor - h * s.pick(0.2, 0.16, 0.1), done)
        : floor - h * s.pick(0.13, 0.06, 0.07);
  const cx = at * spacing;
  const roll = (x: number) =>
    place === "sea"
      ? 0
      : (noise(x / (260 * u), s.seed) * 16 + noise(x / (90 * u), s.seed + 3) * 5) * u;
  const across = (x: number) => (x - cx) * zoom + bx;
  const height = (x: number) => (x - cx) * zoom * steep + by + roll(x) * zoom;
  const back = (screen: number) => (screen - bx) / zoom + cx;

  // How large it is on screen. An area stands for an amount, so the radius grows with its root.
  const values = c.stops.flatMap((stop) => (stop.value === undefined ? [] : [stop.value]));
  const counted = values.length === count;
  const most = Math.max(...values.map(Math.abs), 1e-9);
  const large = Math.min(w, h) * s.pick(0.15, 0.17, 0.135);
  const sizeAt = (i: number) => {
    if (!thing.rolls) return large * s.pick(0.86, 0.66, 0.7) * (thing.size ?? 1);
    const share = counted
      ? Math.sqrt(Math.abs(c.stops[i]!.value!) / most)
      : 0.45 + (0.55 * i) / last;
    return large * Math.max(0.28, share);
  };
  const along = (value: (i: number) => number, x = at) => {
    const i = Math.max(0, Math.min(last - 1, Math.floor(x)));
    return lerp(value(i), value(i + 1), clamp01(x - i));
  };
  const r = along(sizeAt);

  const horizon = by - way * h * 0.05 - h * s.pick(0.06, 0.04);
  // In narrow frames the words need the whole sky, so the sun stands low behind the hills.
  const sun = s.pick(
    { x: way > 0 ? w * 0.14 : w * 0.84, y: h * 0.2 },
    { x: w * 0.5, y: horizon - 230 * u },
    { x: w * 0.55, y: horizon - 190 * u },
  );
  distance(s, land, { along: cx * zoom, horizon, sun });

  // Trees and houses stand behind the way, at places that never change.
  const gap = 170 * u;
  const far = Math.floor(back(-200 * u) / gap);
  const near = Math.ceil(back(w + 200 * u) / gap);
  const stand = (k: number, salt: number) => (k + 0.35 * noise(k * 3.1, s.seed + salt)) * gap;
  for (let k = far; k <= near; k++) {
    const x = stand(k, 1);
    if (noise(k * 1.9, s.seed + 5) < -0.15) continue;
    const size = (place === "city" ? 230 : 190) * u * lerp(0.55, 1, zoom);
    prop(s, land, k, across(x), height(x) + 6 * u, size);
  }

  const edge: Point[] = [];
  for (let i = 0; i <= 60; i++) edge.push({ x: (w * i) / 60, y: height(back((w * i) / 60)) });
  if (place === "sea") water(s, land, by, cx * zoom);
  else {
    trace(ctx, [{ x: 0, y: h }, ...edge, { x: w, y: h }], true);
    ctx.fillStyle = land.ground;
    ctx.fill();
    const outline = s.theme.cartoon.outline * u;
    if (outline) line(s, edge, { color: land.dark, width: outline });
    for (const [k, color] of [land.deep, mix(land.deep, land.dark, 0.07)].entries()) {
      const drop = (i: number) =>
        96 + k * 230 + (34 + k * 26) * noise(i * 0.24 + (cx * zoom) / (300 * u), s.seed + 9 + k);
      const band = edge.map((p, i) => ({ x: p.x, y: p.y + drop(i) * u }));
      trace(ctx, [{ x: 0, y: h }, ...band, { x: w, y: h }], true);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  if (place === "city") {
    // The middle line of a road.
    ctx.fillStyle = mix(land.deep, land.light, 0.55);
    const dash = 150 * u;
    for (let k = Math.floor(back(-dash) / dash); across(k * dash) < w; k++) {
      const x = across(k * dash);
      const y = height(k * dash) + 60 * u;
      ctx.fillRect(x, y, 80 * u * zoom, 9 * u);
    }
  }

  const tail = bx - r * (thing.tail ?? 2);
  const rest = {
    from: ends.first,
    to: ends.last,
    tail: ends.last - sizeAt(last) * (thing.tail ?? 2),
  };
  signs(s, c, land, { tail, across, height, room: spacing * zoom, rest });

  // It turns by the ground it has covered, so it rolls and never slides.
  let turn = 0;
  const from = -0.75;
  const parts = 80;
  for (let i = 0; i < parts; i++) {
    const x = lerp(from, at, (i + 0.5) / parts);
    turn += (((at - from) / parts) * spacing * lerp(1, zoom, clamp01(x / at))) / along(sizeAt, x);
  }
  if (!thing.rolls) turn *= 2.6;
  const ground = height(cx);
  const lift = thing.flies ? r * thing.flies : r * (thing.rolls ? 0.95 : 0.97);
  const bob = thing.flies || thing.floats ? Math.sin(s.realMs / 620) * 7 * u : 0;
  const speed = clamp01((pen(s, count, s.realMs + 60) - at) * 26);
  if (!thing.floats) {
    ctx.fillStyle = alpha(land.dark, thing.flies ? 0.12 : 0.2);
    ctx.beginPath();
    ctx.ellipse(
      bx,
      ground + 5 * u,
      r * (thing.rolls ? 0.8 : 1.6),
      r * 0.14,
      Math.atan(steep),
      0,
      7,
    );
    ctx.fill();
  }
  if (thing.rolls) spray(s, land, { x: bx, y: ground, r, way: steep, speed });
  ctx.save();
  ctx.translate(bx, ground - lift + bob);
  if (!thing.rolls) ctx.rotate(Math.atan(steep) + Math.sin(s.realMs / 800) * 0.02);
  thing.draw(s, land, r, turn);
  ctx.restore();
  if (place === "sea") water(s, land, by + 34 * u, cx * zoom * 1.15, true);
  foreground(s, land, cx * zoom * 1.5, Math.min((h - floor) * 0.72, h * 0.17));
  weather(s, land, cx * zoom);
  story(s, c, land, { way, counted });
}

/** Bands of water that slide past each other. */
function water(s: Stage, land: Land, y: number, shift: number, front = false) {
  const { ctx, w, h, u } = s;
  const bands = front ? 1 : 2;
  for (let i = 0; i < bands; i++) {
    const row = front ? 2 : i;
    const top = y + (i - 1) * 26 * u;
    const long = (150 + row * 40) * u;
    const slide = shift * (0.7 + row * 0.2) + (s.realMs / 1000) * (18 + row * 14) * u;
    const crest: Point[] = [];
    for (let k = 0; k <= 80; k++) {
      const x = (w * k) / 80;
      crest.push({ x, y: top + Math.sin(((x + slide) / long) * Math.PI) * (9 + row * 3) * u });
    }
    trace(ctx, [{ x: 0, y: h }, ...crest, { x: w, y: h }], true);
    ctx.fillStyle = mix(land.ground, i || front ? land.dark : land.sky, front ? 0.16 : 0.12);
    ctx.fill();
  }
  if (!front) return;
  // Glints that drift, larger the closer they are.
  const next = s.random("glints");
  ctx.fillStyle = mix(land.ground, land.light, 0.35);
  for (let i = 0; i < 26; i++) {
    const near = next();
    const span = w * 1.3;
    const x = (((next() * span - shift * (0.6 + near)) % span) + span) % span;
    const long = (40 + near * 110) * u * (0.6 + 0.4 * Math.sin(s.realMs / 500 + i));
    fillBox(
      ctx,
      { x: x - w * 0.15, y: y + (50 * u + near * (h - y)), w: long, h: (4 + near * 6) * u },
      ctx.fillStyle,
      9 * u,
    );
  }
}

/** Bits of the ground thrown up behind something that rolls. */
function spray(
  s: Stage,
  land: Land,
  from: { x: number; y: number; r: number; way: number; speed: number },
) {
  const { ctx, u } = s;
  const next = s.random("spray");
  ctx.fillStyle = land.place === "snow" ? land.light : land.deep;
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const age = (s.realMs / 620 + next()) % 1;
    const push = (0.6 + next() * 0.9) * from.r * 1.5 * from.speed;
    const up = (0.4 + next() * 0.9) * from.r * 1.6 * from.speed;
    const size = (4 + next() * 9) * u * from.speed * (1 - age);
    const x = from.x - from.r * 0.35 - push * age;
    const y = from.y - push * age * from.way - up * age * (1.5 - age * 1.5) - size;
    if (size < 0.4) continue;
    ctx.moveTo(x + size, y);
    ctx.arc(x, y, size, 0, Math.PI * 2);
  }
  ctx.fill();
}

/** A signpost at each stop that has been passed, with what was reached there. */
function signs(
  s: Stage,
  c: Content,
  land: Land,
  way: {
    /** Where the thing ends on screen. A sign shows once it is past. */
    tail: number;
    across: (x: number) => number;
    height: (x: number) => number;
    /** The space from one sign to the next. */
    room: number;
    /** At the end of the journey: the first stop, the last one, and the end of the thing. */
    rest: { from: number; to: number; tail: number };
  },
) {
  const { u } = s;
  // Boards stand out from the sky, whatever its colour.
  const [board, letters] =
    contrast(land.light, land.sky) > contrast(land.dark, land.sky)
      ? [land.light, land.dark]
      : [land.dark, land.light];
  const last = c.stops.length - 1;
  const write = writer(
    c,
    c.stops.flatMap((stop) => (stop.value === undefined ? [] : [stop.value])),
  );
  // Signs that stand close take turns: every second one is taller.
  const crowded = way.room < 250 * u;
  // The far ones first, so that no pole crosses the board of a nearer stop.
  for (let i = last - 1; i >= 0; i--) {
    const stop = c.stops[i]!;
    const place = i * spacingOf(s);
    const foot = { x: way.across(place), y: way.height(place) };
    const raise = 110 * u;
    const p = EASE.back(clamp01((way.tail - foot.x) / raise));
    // One that would stay half hidden at the end never comes up.
    const hidden = way.rest.tail - lerp(way.rest.from, way.rest.to, i / last) < raise;
    if (p <= 0 || hidden) continue;
    const value = stop.value === undefined ? "" : write(stop.value);
    const room = {
      x: 0,
      y: 0,
      w: Math.min(way.room * (crowded ? 2 : 1) - 14 * u, 300 * u) - 32 * u,
      h: 52 * u,
    };
    const strong = {
      role: "label",
      max: 50,
      min: 24,
      maxLines: 1,
      align: "center",
      valign: "middle",
      weight: 700,
    } as const;
    const plain = { ...strong, max: 36, min: 22, weight: undefined } as const;
    const top = value ? layout(s, value, room, strong).box.w : 0;
    const below = layout(s, stop.label, room, plain).box.w;
    const box: Box = {
      x: 0,
      y: 0,
      w: Math.max(top, below) + 36 * u,
      h: (value ? 100 : 60) * u,
    };
    box.x = Math.max(s.safe.x, foot.x - box.w / 2);
    box.y = foot.y - (box.h + (crowded && i % 2 ? 180 : 64) * u) * p;
    line(
      s,
      [
        { x: foot.x, y: foot.y + 8 * u },
        { x: foot.x, y: box.y + box.h / 2 },
      ],
      {
        color: land.wood,
        width: 10 * u,
        cap: "butt",
        rough: 0,
      },
    );
    panel(s, box, board, s.theme.cartoon.outline ? land.dark : undefined);
    if (p < 0.6) continue;
    const rows = inset(box, 18 * u, 6 * u);
    const motion = { at: 0, enter: "none", prop: p < 1 } as const;
    if (value)
      text(s, value, { ...rows, h: 48 * u }, { ...strong, color: letters, on: board }, motion);
    text(
      s,
      stop.label,
      value ? { ...rows, y: rows.y + 48 * u, h: 40 * u } : rows,
      { ...plain, color: letters, on: board },
      motion,
    );
  }
}

/** The way from one stop to the next, before the camera draws back. */
const spacingOf = (s: Stage) => s.w * s.pick(0.46, 0.62, 0.56);

/** The words in the sky: what this is about, and what has been reached. */
function story(s: Stage, c: Content, land: Land, now: { way: number; counted: boolean }) {
  const { u, colors, safe } = s;
  const right = now.way > 0 && s.shape === "wide";
  const align = right ? "right" : "left";
  const ink = readable(colors.ink, [land.sky]);
  const width = safe.w * s.pick(0.6, 1, 0.9);
  const room = { x: right ? safe.x + safe.w - width : safe.x, y: safe.y, w: width, h: 0 };
  let y = safe.y;
  if (c.title) {
    const box = { ...room, h: s.pick(84, 160, 130) * u };
    const options = {
      role: "heading",
      max: 72,
      min: 34,
      maxLines: s.pick(1, 2, 2),
      align,
    } as const;
    const title = text(s, c.title, box, { ...options, color: ink, on: land.sky }, { at: 80 });
    y = title.box.y + title.box.h + 22 * u;
  }
  const i = Math.max(0, s.current(c.stops.length, 700));
  const stop = c.stops[i]!;
  const start = s.beat(i, c.stops.length, 700);
  // An accent that is hard to read on this sky gives way to ink, and is not muddied.
  const accent = contrast(colors.accent, land.sky) > 2.4 ? colors.accent : ink;
  const big = { ...room, y, h: s.pick(196, 230, 190) * u };
  const hero = {
    role: "hero",
    max: s.pick(230, 240, 210),
    min: 60,
    maxLines: 1,
    align,
    valign: "middle",
    color: accent,
    on: land.sky,
  } as const;
  if (!now.counted) {
    text(s, stop.label, big, { ...hero, max: s.pick(170, 160, 150) }, { at: start });
    return;
  }
  const write = writer(
    c,
    c.stops.map((each) => each.value!),
  );
  const arrivals = arrivalsOf(s, c.stops.length);
  const { value, stop: named } = figureAt(
    s.realMs,
    c.stops.map((each, k) => {
      const untilMs = k ? arrivals[k]! : 0;
      const free = k ? untilMs - arrivals[k - 1]! : 0;
      return { value: each.value!, fromMs: untilMs - Math.min(COUNT_MS, free * 0.5), untilMs };
    }),
  );
  const final = layout(s, write(Math.max(...c.stops.map((each) => each.value!))), big, hero);
  text(
    s,
    write(value),
    big,
    { ...hero, max: final.size / u },
    { at: 200, enter: "fade", prop: named === undefined },
  );
  if (named === undefined) return;
  text(
    s,
    c.stops[named]!.label,
    { ...room, y: y + big.h + 4 * u, h: 56 * u },
    { role: "label", max: 54, min: 28, maxLines: 1, align, color: ink, on: land.sky },
    { at: named ? arrivals[named]! : 200, enter: "fade" },
  );
}
