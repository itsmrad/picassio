import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, contrast, mix, readable } from "../color.ts";
import { figureAt, sameSize, writer } from "../data.ts";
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
import { layout, type TextOptions, text, under } from "../text.ts";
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

/** How far it rolls on after the last stop. */
const BEYOND = 0.05;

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
  return at + BEYOND * (1 - Math.exp(-rest / 900));
}

/** Over captions a tall frame has only as much room as a square one, so everything is sized as in one. */
const tight = (s: Stage) => s.shape === "tall" && s.captions;
const pick = (s: Stage, wide: number, tall: number, square = tall) =>
  s.pick(wide, tight(s) ? square : tall, square);

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const thing = THINGS[c.thing];
  const place = thing.floats ? "sea" : (c.place ?? HOME[c.thing] ?? "meadow");
  const land = landOf(s, place);
  const { ctx, u, w, h, safe } = s;
  const deep = tight(s) ? w : h;
  const count = c.stops.length;
  const at = pen(s, count);
  const last = count - 1;
  // Water is flat, whatever moves over it.
  const way = place === "sea" || s.variant === "along" ? 0 : s.variant === "up" ? -1 : 1;
  const steep = way * pick(s, 0.23, 0.36, 0.28);

  const spacing = s.w * pick(s, 0.46, 0.62, 0.56);
  const ends = { first: w * pick(s, 0.13, 0.12, 0.12), last: w * pick(s, 0.74, 0.76, 0.77) };
  const floor = safe.y + safe.h;
  const roll = (x: number) =>
    place === "sea"
      ? 0
      : (noise(x / (260 * u), s.seed) * 16 + noise(x / (90 * u), s.seed + 3) * 5) * u;
  /** The camera after so many stops. */
  const view = (at: number) => {
    const done = clamp01(at / last);
    const bx = lerp(w * (way ? 0.3 : 0.34), ends.last, done);
    const by =
      way > 0
        ? lerp(floor - deep * pick(s, 0.1, 0.09), floor - deep * 0.012, done)
        : way < 0
          ? lerp(
              floor - deep * 0.03,
              floor - deep * pick(s, s.captions ? 0.1 : 0.2, 0.11, 0.1),
              done,
            )
          : floor - deep * pick(s, s.captions ? 0.08 : 0.13, 0.06, 0.07);
    // It draws back so far that the first stop stays in view. This only ever falls, so the
    // land never jumps or comes closer again.
    const zoom = at > 0 ? (1 + ((at * spacing) / (bx - ends.first)) ** 4) ** -0.25 : 1;
    const cx = at * spacing;
    const across = (x: number) => (x - cx) * zoom + bx;
    const height = (x: number) => (x - cx) * zoom * steep + by + roll(x) * zoom;
    return { bx, by, zoom, cx, across, height };
  };
  const { bx, by, zoom, cx, across, height } = view(at);
  const back = (screen: number) => (screen - bx) / zoom + cx;

  // How large it is on screen. An area stands for an amount, so the radius grows with its root.
  const values = c.stops.flatMap((stop) => (stop.value === undefined ? [] : [stop.value]));
  const counted = values.length === count;
  const most = Math.max(...values.map(Math.abs), 1e-9);
  const large = Math.min(w, h) * pick(s, 0.15, 0.135, 0.125);
  const sizeAt = (i: number) => {
    // Captions leave less sky, and a sign has to fit above it.
    if (!thing.rolls)
      return large * pick(s, 0.86, 0.83, 0.66) * (thing.size ?? 1) * (s.captions ? 0.7 : 1);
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

  const horizon = by - way * deep * 0.05 - deep * pick(s, 0.06, 0.04);
  const told = wording(s, c, land, { way, counted });
  const low = told.block.y + told.block.h + 150 * u;
  // In narrow frames the words need the whole sky, so the sun stands low behind the hills.
  const sun = s.pick(
    { x: way > 0 ? w * 0.14 : w * 0.84, y: h * 0.2 },
    { x: w * 0.5, y: Math.max(horizon - 230 * u, low) },
    { x: w * (way > 0 ? 0.8 : 0.55), y: Math.max(horizon - 190 * u, low) },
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

  const reach = thing.tail ?? (thing.rolls ? 1.1 : 2);
  const rest = view(last + BEYOND);
  // The camera draws back on the way, so signs stand further apart at first than at the end.
  const moments = Array.from({ length: last * 8 }, (_, k) => {
    const then = (k + 1) / 8;
    const seen = view(then);
    return { ...seen, tail: seen.bx - along(sizeAt, then) * reach };
  });
  const size = sizeAt(last);
  const ground = height(cx);
  // Down a slope, the back end of something long stands above its middle.
  const end = thing.rolls ? 0 : 0.8 + Math.max(0, steep) * reach;
  const tallest = size * ((thing.flies ?? 1) + Math.max(thing.floats ? 1.8 : 1.1, end));
  signs(s, c, land, {
    places: c.stops.slice(0, last).map((_, i) => ({
      x: across(i * spacing),
      y: height(i * spacing),
      rest: { x: rest.across(i * spacing), y: rest.height(i * spacing) },
      before: moments.map(({ across, height, tail }) => ({
        x: across(i * spacing),
        y: height(i * spacing),
        tail,
      })),
    })),
    tail: bx - r * reach,
    thing: {
      x: rest.bx - size * reach,
      y: rest.height(rest.cx) - tallest,
      w: size * reach * 2,
      h: tallest - size * (thing.clear ?? 0),
    },
    steam: !thing.steams
      ? undefined
      : {
          x: rest.bx - size * 1.7,
          y: rest.height(rest.cx) - size * 3.2,
          w: size * 3.2,
          h: size * 3.2,
        },
    words: told.block,
  });

  // It turns by the ground it has covered, so it rolls and never slides.
  let turn = 0;
  const from = -0.75;
  const parts = 80;
  for (let i = 0; i < parts; i++) {
    const x = lerp(from, at, (i + 0.5) / parts);
    turn += (((at - from) / parts) * spacing * view(x).zoom) / along(sizeAt, x);
  }
  if (!thing.rolls) turn *= 2.6;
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
  story(s, c, told);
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

interface Signpost {
  x: number;
  y: number;
  /** Where it stands when the journey is over. */
  rest: Point;
  /** Where it stands at moments before that, and where the thing ends then. */
  before: (Point & { tail: number })[];
}

const VALUE = {
  role: "label",
  max: 50,
  min: 26,
  maxLines: 1,
  align: "center",
  valign: "middle",
  weight: 700,
} as const;
const LABEL = { ...VALUE, max: 36, min: 24, weight: undefined } as const;

/** How large the boards may be, and how far apart they then stand. */
const READABLE = [
  [1, 12],
  [0.85, 12],
  [0.7, 12],
] as const;
/** For a crowded journey only, since these are hard to read or stand close. */
const TIGHT = [
  [0.7, 6],
  [0.6, 6],
] as const;

const touch = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** A signpost at each stop that has been passed, with what was reached there. */
function signs(
  s: Stage,
  c: Content,
  land: Land,
  way: {
    places: Signpost[];
    /** Where the thing ends on screen. A sign comes up once it is past. */
    tail: number;
    /** Where the thing is when the journey is over, and the steam over it. */
    thing: Box;
    steam?: Box;
    /** Where the words of the story stand. */
    words: Box;
  },
) {
  const { u, ctx } = s;
  // Boards stand out from the sky, whatever its colour.
  const [board, letters] =
    contrast(land.light, land.sky) > contrast(land.dark, land.sky)
      ? [land.light, land.dark]
      : [land.dark, land.light];
  const write = writer(
    c,
    c.stops.flatMap((stop) => (stop.value === undefined ? [] : [stop.value])),
  );
  const { places } = way;
  const width = 330 * u;
  const raise = 110 * u;
  /** How far it has come up. One that the thing still covers at the end comes up earlier, above it. */
  const risen = ({ rest }: Signpost, x: number, tail: number) =>
    clamp01((tail - x - Math.min(0, way.thing.x - rest.x - raise - 8 * u)) / raise);
  // The nearest first, which gets the best place. Everything is settled once for the whole journey,
  // so no board ever moves to another height. One that finds no free place is left out.
  const settle = (scale: number, gap: number, roof: number) => {
    const taken = [way.thing, way.words, ...(way.steam ? [way.steam] : [])];
    const others: { place: Signpost; box: Box }[] = [];
    const at = (box: Box, { rest }: Signpost, now: Point) => ({
      ...box,
      x: box.x - rest.x + now.x,
      y: box.y - rest.y + now.y,
    });
    const meets = (place: Signpost, box: Box) =>
      others.some((other) =>
        place.before.some((now, k) => {
          const then = other.place.before[k]!;
          const both = risen(place, now.x, now.tail) && risen(other.place, then.x, then.tail);
          return both && touch(at(box, place, now), at(other.box, other.place, then), 0);
        }),
      );
    return places.toReversed().flatMap((place, k) => {
      const stop = c.stops[places.length - 1 - k]!;
      const value = stop.value === undefined ? "" : write(stop.value);
      const room = { x: 0, y: 0, w: width, h: 52 * u };
      const measure = (words: string, options: typeof VALUE | typeof LABEL) =>
        layout(s, words, room, { ...options, max: options.max * scale }).box.w;
      const w = Math.max(value ? measure(value, VALUE) : 0, measure(stop.label, LABEL)) + 36 * u;
      const h = (value ? 100 : 60) * u * scale;
      for (let lift = gap * 3.5; place.rest.y - lift - h > roof; lift += 6 * u)
        for (const side of [0.5, 0.97, 0.03]) {
          const x = Math.max(s.safe.x, place.rest.x - w * side);
          const box = { x, y: place.rest.y - lift - h, w, h };
          const low = box.y + h > s.safe.y + s.safe.h;
          if (low || taken.some((other) => touch(box, other, gap)) || meets(place, box)) continue;
          taken.push(box);
          others.push({ place, box });
          return { ...place, stop, value, box, scale };
        }
      return [];
    });
  };
  // Boards stay below the words. Where they do not all fit, they get a little smaller, then stand
  // beside the words, and only then get so small that they are hard to read.
  let posts: ReturnType<typeof settle> = [];
  for (const sizes of [READABLE, TIGHT])
    for (const roof of [way.words.y + way.words.h, s.safe.y])
      for (const [scale, gap] of sizes) {
        if (posts.length === places.length) break;
        const tried = settle(scale, gap * u, roof);
        if (tried.length > posts.length) posts = tried;
      }
  const standing = posts.toReversed().flatMap((post) => {
    const p = risen(post, post.x, way.tail);
    return p > 0 ? [{ ...post, p }] : [];
  });
  const grow = ({ x, y, p }: (typeof standing)[number], drawn: () => void) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(EASE.back(p), EASE.back(p));
    ctx.translate(-x, -y);
    drawn();
    ctx.restore();
  };
  // Every pole before every board, so that none runs through the words of another sign.
  for (const post of standing)
    grow(post, () => {
      const { x, y, rest, box } = post;
      const ends = [
        { x, y: y + 8 * u },
        { x, y: y + box.y - rest.y + box.h / 2 },
      ];
      line(s, ends, { color: land.wood, width: 10 * u, cap: "butt", rough: 0 });
    });
  for (const post of standing)
    grow(post, () => {
      const { x, y, rest, stop, value, box, scale, p } = post;
      // Lint reads the words of a board where they stand, once it is up.
      const up = { ...box, x: box.x - rest.x + x, y: box.y - rest.y + y };
      up.x = Math.max(up.x, Math.min(s.safe.x, x - 20 * u));
      panel(s, up, board, s.theme.cartoon.outline ? land.dark : undefined);
      const rows = inset(up, 18 * u, 6 * u * scale);
      const motion = { at: 0, enter: "none", prop: p < 1 } as const;
      const look = { color: letters, on: board };
      const top = 48 * u * scale;
      if (value)
        text(s, value, { ...rows, h: top }, { ...VALUE, ...look, max: VALUE.max * scale }, motion);
      text(
        s,
        stop.label,
        value ? { ...rows, y: rows.y + top, h: 40 * u * scale } : rows,
        { ...LABEL, ...look, max: LABEL.max * scale },
        motion,
      );
    });
}

/** How the words in the sky are set, and the space they take whichever stop is reached. */
function wording(s: Stage, c: Content, land: Land, now: { way: number; counted: boolean }) {
  const { u, colors, safe } = s;
  const wide = s.shape === "wide";
  const right = now.way > 0 && wide;
  const align = right || s.rtl ? "right" : "left";
  const ink = readable(colors.ink, [land.sky]);
  const width = safe.w * s.pick(0.6, 1, 0.9);
  const from = (w: number) => (right || (s.rtl && !wide) ? safe.x + safe.w - w : safe.x);
  let room = { x: from(width), y: safe.y, w: width, h: 0 };
  const heading: TextOptions = {
    role: "heading",
    max: 72,
    min: 34,
    maxLines: s.pick(1, 2, 2),
    align,
    color: ink,
    on: land.sky,
  };
  const title = c.title
    ? layout(s, c.title, { ...room, h: pick(s, 84, 160, 130) * u }, heading).box
    : undefined;
  const y = title ? title.y + title.h + 22 * u : safe.y;
  const tall = pick(s, 196, 230, 190) * u;
  // An accent that is hard to read on this sky gives way to ink, and is not muddied.
  const hero: TextOptions = {
    role: "hero",
    max: now.counted ? pick(s, 230, 240, 210) : pick(s, 170, 160, 150),
    min: 60,
    maxLines: 1,
    align,
    valign: "middle",
    color: contrast(colors.accent, land.sky) > 2.4 ? colors.accent : ink,
    on: land.sky,
  };
  const name: TextOptions = {
    role: "label",
    max: 54,
    min: 28,
    maxLines: 1,
    align,
    color: ink,
    on: land.sky,
  };
  const big = { ...room, y, h: tall };
  const names = c.stops.map((stop) => stop.label);
  let shown = names;
  let write = String as (value: number) => string;
  if (now.counted) {
    const values = c.stops.map((each) => each.value!);
    write = writer(c, values, undefined, true);
    const passed = values.flatMap((to, k) =>
      Array.from({ length: 9 }, (_, step) => write(lerp(values[k - 1] ?? 0, to, step / 8))),
    );
    shown = [...new Set(passed.flatMap((t) => [..."0123456789"].map((d) => t.replace(/\d/g, d))))];
    // One size for everything it counts through, or the figure would grow and shrink on its way.
    hero.max = sameSize(
      s,
      shown.map((each) => [each, big]),
      hero,
    );
  }
  const widest = Math.max(
    title?.w ?? 0,
    ...shown.map((each) => layout(s, each, big, hero).box.w),
    ...(now.counted ? names.map((each) => layout(s, each, { ...big, h: 56 * u }, name).box.w) : []),
  );
  // Words that read from the right keep together at the side away from the signs.
  if (s.rtl && wide) room = { ...room, x: from(widest * 1.04), w: widest * 1.04 };
  const block = {
    x: align === "right" ? room.x + room.w - widest : room.x,
    y: safe.y,
    w: widest,
    h: y - safe.y + tall + (now.counted ? 74 * u : 0),
  };
  return { room, heading, hero, name, y, tall, write, block, counted: now.counted };
}

/** The words in the sky: what this is about, and what has been reached. */
function story(s: Stage, c: Content, told: ReturnType<typeof wording>) {
  const { u } = s;
  const { room, y } = told;
  if (c.title)
    text(s, c.title, { ...room, h: pick(s, 84, 160, 130) * u }, told.heading, { at: 80 });
  const big = { ...room, y, h: told.tall };
  if (!told.counted) {
    const i = Math.max(0, s.current(c.stops.length, 700));
    text(s, c.stops[i]!.label, big, told.hero, { at: s.beat(i, c.stops.length, 700) });
    return;
  }
  const arrivals = arrivalsOf(s, c.stops.length);
  const { value, stop: named } = figureAt(
    s.realMs,
    c.stops.map((each, k) => {
      const untilMs = k ? arrivals[k]! : 0;
      const free = k ? untilMs - arrivals[k - 1]! : 0;
      return { value: each.value!, fromMs: untilMs - Math.min(COUNT_MS, free * 0.5), untilMs };
    }),
  );
  const drawn = text(s, told.write(value), big, told.hero, {
    at: 200,
    enter: "fade",
    prop: named === undefined,
  });
  if (named === undefined) return;
  text(
    s,
    c.stops[named]!.label,
    { ...room, y: Math.max(y + big.h + 4 * u, under(s, drawn) + 12 * u), h: 56 * u },
    told.name,
    { at: named ? arrivals[named]! : 200, enter: "fade" },
  );
}
