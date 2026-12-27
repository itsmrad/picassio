import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { circle, curvePoints, fillBox, line, type Point, panel, trim } from "../shapes.ts";
import { type Box, inset, type Stage } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";
import {
  around,
  COUNTRY_NAMES,
  type Country,
  corners,
  countryCalled,
  noSuchCountry,
  project,
  worldAt,
} from "../world.ts";

const Place = z
  .strictObject({
    label: words(24),
    at: z
      .strictObject({ lat: z.number().min(-60).max(80), lon: z.number().min(-180).max(180) })
      .optional()
      .describe("a pin"),
    country: z
      .enum(COUNTRY_NAMES, { error: (issue) => noSuchCountry(String(issue.input)) })
      .optional(),
    cue,
  })
  .refine((place) => place.at || place.country, "give `at` for a town or `country` for a country");
const Content = z
  .strictObject({
    heading: words(44).optional(),
    places: z.array(Place).min(1).max(6),
    route: z.boolean().optional().describe("join the places in order"),
    borders: z
      .enum(["international", "india"])
      .optional()
      .describe("whose view of disputed borders, else international"),
  })
  .refine((c) => c.places.every(({ country }) => !country || countryCalled(country, c.borders)), {
    path: ["places"],
    error: "one of these countries is not drawn on its own with these borders. Give `at` instead",
  });
type Content = z.infer<typeof Content>;

export const map = template({
  id: "map",
  title: "Map",
  useFor:
    "Where it happened: countries filled in, towns with pins, a route between them. Some borders are disputed: `borders` picks whose view is drawn.",
  variants: {
    region: "zooms from the world to the whole area",
    follow: "the camera flies from place to place",
  },
  content: Content,
  example: {
    heading: "The road that carried paper west",
    places: [
      { label: "Xi'an", at: { lat: 34.3, lon: 108.9 } },
      { label: "Kashgar", at: { lat: 39.5, lon: 76 } },
      { label: "Samarkand", at: { lat: 39.7, lon: 67 } },
      { label: "Baghdad", at: { lat: 33.3, lon: 44.4 } },
    ],
    route: true,
  },
  minMs: 3000,
  idealMs: (c) => Math.max(4500, 1500 + readingMs({ ...c, places: c.places.map((p) => p.label) })),
  items: (c) => c.places,
  suits: (c) => (c.places.length > 1 ? ["region", "follow"] : ["follow"]),
  draw,
});

/** The middle of the view on the flat map, and pixels per unit. */
interface View {
  x: number;
  y: number;
  scale: number;
}

const FIRST = 1100;
/** Once around the world. */
const TURN = Math.PI * 2;
const WORLD: Box = around([project(-170, 75), project(180, -56)]);

function fit(area: Box, room: Box, frame: { w: number; h: number }, closest: number): View {
  const scale = Math.min(closest, room.w / Math.max(area.w, 0.02), room.h / Math.max(area.h, 0.02));
  return {
    x: area.x + area.w / 2 - (room.x + room.w / 2 - frame.w / 2) / scale,
    y: area.y + area.h / 2 - (room.y + room.h / 2 - frame.h / 2) / scale,
    scale,
  };
}

/** Zoom feels even when each second multiplies it by the same amount. */
function between(a: View, b: View, p: number): View {
  const scale = a.scale * (b.scale / a.scale) ** p;
  const q =
    Math.abs(b.scale - a.scale) < 1 ? p : (1 / a.scale - 1 / scale) / (1 / a.scale - 1 / b.scale);
  return { x: lerp(a.x, b.x, q), y: lerp(a.y, b.y, q), scale };
}

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, ctx, safe } = s;
  const count = c.places.length;
  let before: number | undefined;
  const spots = c.places.map((place) => {
    const country = place.country ? countryCalled(place.country, c.borders) : undefined;
    const point = place.at ? project(place.at.lon, place.at.lat) : country!.centre;
    const area = country?.box ?? { x: point.x, y: point.y, w: 0, h: 0 };
    // The short way round: from Tokyo to Los Angeles the map runs on across the Pacific.
    const turn = before === undefined ? 0 : Math.round((before - point.x) / TURN) * TURN;
    before = point.x + turn;
    return { country, point: { x: before, y: point.y }, area: { ...area, x: area.x + turn } };
  });
  const all = around(spots.flatMap((spot) => [spot.point, ...corners(spot.area)]));
  const heading = c.heading
    ? layout(
        s,
        c.heading,
        {
          x: safe.x + 30 * u,
          y: safe.y + 18 * u,
          w: safe.w * s.pick(0.62, 0.94, 0.9) - 60 * u,
          h: 150 * u,
        },
        { role: "heading", max: 62, min: 40, maxLines: 2, on: colors.surface },
      )
    : null;
  const top = heading ? heading.box.h + 60 * u : 0;
  const room = { ...safe, y: safe.y + top, h: safe.h - top };
  const closest = Math.min(s.w, s.h) / 0.42;
  const whole = fit(all, inset(room, room.w * 0.14, room.h * 0.14), s, closest);
  const wide = Math.max(s.w / WORLD.w, Math.min(s.w, s.h) / WORLD.h) * 0.98;
  const far: View = { ...whole, scale: Math.max(wide, whole.scale * 0.3) };

  let view: View;
  let settled = spots.map(() => whole);
  const follow = s.variant === "follow";
  if (follow) {
    const stops = spots.map((spot) =>
      fit(
        spot.area,
        inset(room, room.w * 0.2, room.h * 0.2),
        s,
        Math.min(closest, Math.max(whole.scale * 2.2, closest * 0.55)),
      ),
    );
    settled = stops;
    view = between(far, stops[0]!, EASE.inOut(clamp01(s.realMs / FIRST)));
    for (let i = 1; i < count; i++) {
      const p = clamp01((s.realMs - s.beat(i, count, FIRST) + 700) / 1100);
      if (p <= 0) continue;
      // Between far places the camera rises first, so both ends are seen.
      const [a, b] = [stops[i - 1]!, stops[i]!];
      const apart = Math.hypot(a.x - b.x, a.y - b.y) * Math.min(a.scale, b.scale);
      const rise = Math.min(1, s.w / 1.6 / Math.max(1, apart));
      view = between(a, b, EASE.inOut(p));
      view.scale *= 1 - (1 - rise) * Math.sin(Math.PI * EASE.inOut(p));
    }
  } else view = between(far, whole, EASE.inOut(clamp01(s.realMs / 1500)));
  const through = (v: View, p: Point): Point => ({
    x: s.w / 2 + (p.x - v.x) * v.scale,
    y: s.h / 2 + (p.y - v.y) * v.scale,
  });
  const put = (p: Point) => through(view, p);

  ground(s, view, put);
  // The world repeats to both sides, so no view ever ends in empty space.
  const reach = s.w / 2 / view.scale;
  const copies: number[] = [];
  for (
    let k = Math.floor((view.x - reach + Math.PI) / TURN);
    k * TURN - Math.PI < view.x + reach;
    k++
  )
    copies.push(k * TURN);
  // Land that crosses the date line reaches into the next copy.
  const landCopies = [copies[0]! - TURN, ...copies];
  const chosen = new Map(spots.map((spot, i) => [spot.country?.name, i]));
  chosen.delete(undefined);
  const plain = mix(colors.bg, colors.muted, 0.3);
  const edge = mix(colors.bg, plain, 0.25);
  // All plain land is one path, and one more has the borders: far quicker than a path per country.
  const world = worldAt(view.scale / u, c.borders);
  ctx.beginPath();
  for (const country of world.countries)
    if (!chosen.has(country.name)) outline(s, country, view, landCopies);
  ctx.fillStyle = plain;
  ctx.fill("evenodd");
  // Neighbours get different shades, or two countries would look like one.
  const shades = [
    colors.accent,
    mix(colors.accent, colors.ink, 0.4),
    mix(colors.accent, plain, 0.45),
    mix(colors.accent, colors.accent2, 0.6),
  ];
  const shadeOf = new Map<string, number>();
  for (const { country } of spots) {
    if (!country || shadeOf.has(country.name)) continue;
    const used = country.touches.map((name) => shadeOf.get(name));
    const free = shades.findIndex((_, k) => !used.includes(k));
    shadeOf.set(country.name, Math.max(0, free));
  }
  for (const country of world.countries) {
    const i = chosen.get(country.name);
    if (i === undefined) continue;
    const shade = shades[shadeOf.get(country.name)!]!;
    ctx.beginPath();
    outline(s, country, view, landCopies);
    ctx.fillStyle = mix(plain, shade, s.grow(s.beat(i, count, FIRST), 520));
    ctx.fill("evenodd");
  }
  ctx.beginPath();
  for (const turn of copies) for (const border of world.borders) along(s, border, view, turn);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 3 * u;
  ctx.lineJoin = "bevel";
  ctx.stroke();

  if (c.route)
    for (let i = 1; i < count; i++) {
      const [a, b] = [put(spots[i - 1]!.point), put(spots[i]!.point)];
      const reach = Math.hypot(b.x - a.x, b.y - a.y);
      const lift = Math.min(reach * 0.22, 160 * u);
      const path = curvePoints(
        a,
        { x: lerp(a.x, b.x, 0.3), y: lerp(a.y, b.y, 0.3) - lift },
        { x: lerp(a.x, b.x, 0.7), y: lerp(a.y, b.y, 0.7) - lift },
        b,
        32,
      );
      const p = EASE.inOut(clamp01((s.realMs - s.beat(i, count, FIRST) + 820) / 860));
      if (p <= 0) continue;
      line(s, path, { color: colors.bg, width: 18 * u, progress: p, rough: 0 });
      line(s, path, { color: colors.accent, width: 9 * u, progress: p, rough: 0 });
      if (p < 1) {
        const { tip } = trim(path, p);
        ctx.fillStyle = colors.accent;
        circle(ctx, tip.x, tip.y, 16 * u);
        ctx.fill();
      }
    }

  // Labels choose their side for every view the camera rests in while they show, and keep it.
  const views = follow ? settled : [whole];
  labels(
    s,
    c,
    spots.map((spot) => put(spot.point)),
    views.map((v) => spots.map((spot) => through(v, spot.point))),
    spots.map(({ area }, i) => {
      const { scale } = views[i] ?? views[0]!;
      return { w: area.w * scale, h: area.h * scale };
    }),
    room,
    views.some(
      (v) => Math.hypot(v.x - view.x, v.y - view.y) * v.scale < 1 && v.scale - view.scale < 1,
    ),
  );
  if (heading) {
    const p = s.grow(60, 480);
    const plate = {
      x: heading.box.x - 30 * u,
      y: heading.box.y - 18 * u,
      w: heading.box.w + 60 * u,
      h: heading.box.h + 36 * u,
    };
    panel(s, { ...plate, w: plate.w * p }, colors.surface);
    text(s, c.heading, heading.room, heading.options, { at: 240, enter: "fade" });
  }
}

/** Adds the visible land of a country to the path. */
function outline(s: Stage, country: Country, view: View, turns: number[]) {
  for (const { box, rings } of country.shapes)
    for (const turn of turns) {
      const x = s.w / 2 + (box.x + turn - view.x) * view.scale;
      const y = s.h / 2 + (box.y - view.y) * view.scale;
      const w = box.w * view.scale;
      const h = box.h * view.scale;
      if (x > s.w || y > s.h || x + w < 0 || y + h < 0 || w + h < 6 * s.u) continue;
      for (const ring of rings) {
        along(s, ring, view, turn);
        s.ctx.closePath();
      }
    }
}

function along(s: Stage, points: Point[], view: View, turn: number) {
  const { ctx, w, h } = s;
  const left = w / 2 + (turn - view.x) * view.scale;
  const top = h / 2 - view.y * view.scale;
  const edge = 10 * s.u;
  /** Which sides of the frame a point lies beyond, as bits. */
  const beyond = (x: number, y: number) =>
    (x < -edge ? 1 : x > w + edge ? 2 : 0) | (y < -edge ? 4 : y > h + edge ? 8 : 0);
  let [x, y] = [left + points[0]!.x * view.scale, top + points[0]!.y * view.scale];
  let kept = beyond(x, y);
  let [lastX, lastY] = [x, y];
  ctx.moveTo(x, y);
  for (let i = 1; i < points.length; i++) {
    [x, y] = [left + points[i]!.x * view.scale, top + points[i]!.y * view.scale];
    const here = beyond(x, y);
    const next = points[i + 1];
    // A stretch that stays beyond one side is never seen, and takes most of the time to draw.
    if (next && kept & here & beyond(left + next.x * view.scale, top + next.y * view.scale))
      continue;
    // Nor is a step shorter than the line is wide.
    if (next && Math.abs(x - lastX) + Math.abs(y - lastY) < 3 * s.u) continue;
    ctx.lineTo(x, y);
    [lastX, lastY] = [x, y];
    kept = here;
  }
}

/** Faint lines of longitude and latitude that slide with the map. */
function ground(s: Stage, view: View, put: (p: Point) => Point) {
  const { ctx, colors, u } = s;
  ctx.fillStyle = alpha(colors.muted, 0.2);
  const step = TURN / 24;
  const reach = s.w / 2 / view.scale;
  for (let x = Math.ceil((view.x - reach) / step) * step; x < view.x + reach; x += step)
    ctx.fillRect(put({ x, y: 0 }).x, 0, 2 * u, s.h);
  for (let lat = -60; lat <= 75; lat += 15) ctx.fillRect(0, put(project(0, lat)).y, s.w, 2 * u);
}

function labels(
  s: Stage,
  c: Content,
  points: Point[],
  /** Where the places are in each view the camera rests in: one for all, or one for each place. */
  views: Point[][],
  /** How large each country is in its own view. */
  sizes: { w: number; h: number }[],
  room: Box,
  resting: boolean,
) {
  const { u, colors, ctx, safe } = s;
  const count = c.places.length;
  const placed: { way: Point; w: number; h: number }[] = [];
  const at = (p: Point, { way, w, h }: (typeof placed)[0]): Box => ({
    x: p.x + way.x,
    y: p.y + way.y,
    w,
    h,
  });
  c.places.forEach((place, i) => {
    const pin = place.at !== undefined;
    const options = {
      role: "label",
      max: 46,
      min: 28,
      maxLines: 1,
      weight: 700,
      valign: "middle",
      on: colors.surface,
    } as const;
    const size = layout(s, place.label, { x: 0, y: 0, w: room.w * 0.6, h: 56 * u }, options).box;
    const w = size.w + 44 * u;
    const h = 68 * u;
    const land = sizes[i]!;
    // A label may lie on a country, but not hide it.
    const inside = !pin && land.w * land.h > w * h * 3;
    const gap = pin || inside ? 36 * u : Math.min(land.h / 2, 60 * u) + 24 * u;
    const own = (views[i] ?? views[0]!)[i]!;
    /** Moved sideways as far as it takes to stay in the frame. */
    const held = (x: number) => Math.max(room.x - own.x, Math.min(room.x + room.w - w - own.x, x));
    // Beside, above, and below the place, then further away on a line of its own.
    const ways = [
      ...(inside ? [{ x: -w / 2, y: -h / 2 }] : []),
      { x: gap, y: -h / 2 },
      { x: -gap - w, y: -h / 2 },
      { x: held(-w / 2), y: -gap - h },
      { x: held(-w / 2), y: gap },
      ...[1.4, 2.6, 3.8].flatMap((far) =>
        [gap, -gap - w, -w / 2].flatMap((x) => [
          { x: held(x), y: -gap - h * far },
          { x: held(x), y: gap + h * (far - 1) },
        ]),
      ),
    ];
    const cost = (way: Point) => {
      const box = at(own, { way, w, h });
      const out =
        Math.max(0, room.x - box.x) +
        Math.max(0, room.y - box.y) +
        Math.max(0, box.x + w - room.x - room.w) +
        Math.max(0, box.y + h - room.y - room.h);
      let hits = 0;
      // A label is on screen from its own view on.
      for (const view of views.length > 1 ? views.slice(i) : views) {
        const here = at(view[i]!, { way, w, h });
        for (const [k, other] of placed.entries()) if (touches(here, at(view[k]!, other))) hits++;
        for (const [k, p] of view.entries())
          if (
            (k !== i || !inside) &&
            touches(here, { x: p.x - gap / 2, y: p.y - gap / 2, w: gap, h: gap })
          )
            hits += 0.5;
      }
      return out / u + hits * 1000;
    };
    const way = ways.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    placed.push({ way, w, h });

    const start = s.beat(i, count, FIRST);
    const p = s.arrive(start, 460);
    if (p <= 0) return;
    const here = points[i]!;
    const box = at(here, placed[i]!);
    const focus = s.attention(i, count, FIRST);
    const grown = s.grow(start + s.after(140), 380);
    // A label leaves with its place, before the edge of the frame can cut it.
    const shown =
      box.x >= safe.x - 2 * u &&
      box.y >= safe.y - 2 * u &&
      box.x + w <= safe.x + safe.w + 2 * u &&
      box.y + h <= safe.y + safe.h + 2 * u;
    if (shown && Math.max(way.y - gap, -way.y - h - gap) > h * 0.3) {
      const edge = {
        x: Math.max(box.x + 20 * u, Math.min(box.x + w - 20 * u, here.x)),
        y: way.y < 0 ? box.y + h : box.y,
      };
      line(s, [here, edge], { color: colors.ink, width: 4 * u, progress: grown, rough: 0 });
    }
    if (pin) {
      // One ring spreads out as the pin lands.
      const wave = s.progress(start + 60, 1100);
      if (wave < 1) {
        ctx.strokeStyle = alpha(colors.accent, 1 - wave);
        ctx.lineWidth = 6 * u;
        circle(ctx, here.x, here.y, (20 + 90 * wave) * u);
        ctx.stroke();
      }
      ctx.fillStyle = colors.bg;
      circle(ctx, here.x, here.y, 26 * u * p);
      ctx.fill();
      ctx.fillStyle = colors.accent;
      circle(ctx, here.x, here.y, 18 * u * p);
      ctx.fill();
    }
    if (!shown) return;
    const fill = mix(colors.surface, colors.ink, 0.06 * focus);
    fillBox(ctx, { ...box, w: w * grown }, fill, Math.min(s.theme.shape.radius, 18) * u);
    text(
      s,
      place.label,
      { x: box.x + 20 * u, y: box.y, w: w - 38 * u, h },
      { ...options, color: mix(colors.muted, colors.ink, focus), on: fill },
      { at: start + s.after(260), enter: "fade", prop: !resting },
    );
  });
}

const touches = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
