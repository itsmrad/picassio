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
const Content = z.strictObject({
  heading: words(44).optional(),
  places: z.array(Place).min(1).max(6),
  route: z.boolean().optional().describe("join the places in order"),
});
type Content = z.infer<typeof Content>;

export const map = template({
  id: "map",
  title: "Map",
  useFor: "Where it happened: countries filled in, towns with pins, a route between them.",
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
  const spots = c.places.map((place) => {
    const country = place.country ? countryCalled(place.country) : undefined;
    const point = place.at ? project(place.at.lon, place.at.lat) : country!.centre;
    return { place, country, point, area: country?.box ?? { x: point.x, y: point.y, w: 0, h: 0 } };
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

  ground(s, put);
  const chosen = new Map(spots.map((spot, i) => [spot.country?.name, i]));
  chosen.delete(undefined);
  const plain = mix(colors.bg, colors.muted, 0.3);
  const edge = mix(colors.bg, plain, 0.25);
  // All plain land is one path, and one more has the borders: far quicker than a path per country.
  const world = worldAt(view.scale / u);
  ctx.beginPath();
  for (const country of world.countries) if (!chosen.has(country.name)) outline(s, country, view);
  ctx.fillStyle = plain;
  ctx.fill("evenodd");
  for (const country of world.countries) {
    const i = chosen.get(country.name);
    if (i === undefined) continue;
    ctx.beginPath();
    outline(s, country, view);
    ctx.fillStyle = mix(plain, colors.accent, s.grow(s.beat(i, count, FIRST), 520));
    ctx.fill("evenodd");
  }
  ctx.beginPath();
  for (const border of world.borders) along(s, border, view);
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

  // Labels choose their side for the place where the camera comes to rest, and keep it.
  const resting = spots.map((spot) => through(whole, spot.point));
  labels(
    s,
    c,
    spots.map((spot) => put(spot.point)),
    settled.map((v) => (follow ? spots.map((spot) => through(v, spot.point)) : resting)),
    room,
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
function outline(s: Stage, country: Country, view: View) {
  for (const { box, rings } of country.shapes) {
    const x = s.w / 2 + (box.x - view.x) * view.scale;
    const y = s.h / 2 + (box.y - view.y) * view.scale;
    const w = box.w * view.scale;
    const h = box.h * view.scale;
    if (x > s.w || y > s.h || x + w < 0 || y + h < 0 || w + h < 6 * s.u) continue;
    for (const ring of rings) {
      along(s, ring, view);
      s.ctx.closePath();
    }
  }
}

function along(s: Stage, points: Point[], view: View) {
  points.forEach((p, i) => {
    const x = s.w / 2 + (p.x - view.x) * view.scale;
    const y = s.h / 2 + (p.y - view.y) * view.scale;
    if (i) s.ctx.lineTo(x, y);
    else s.ctx.moveTo(x, y);
  });
}

/** Faint lines of longitude and latitude that slide with the map. */
function ground(s: Stage, put: (p: Point) => Point) {
  const { ctx, colors, u } = s;
  ctx.fillStyle = alpha(colors.muted, 0.2);
  for (let lon = -180; lon <= 180; lon += 15) ctx.fillRect(put(project(lon, 0)).x, 0, 2 * u, s.h);
  for (let lat = -60; lat <= 75; lat += 15) ctx.fillRect(0, put(project(0, lat)).y, s.w, 2 * u);
}

function labels(s: Stage, c: Content, points: Point[], resting: Point[][], room: Box) {
  const { u, colors, ctx } = s;
  const count = c.places.length;
  const around = (p: Point) => ({ x: p.x - 24 * u, y: p.y - 24 * u, w: 48 * u, h: 48 * u });
  const taken: Box[] = [];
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
    const gap = 36 * u;
    const rest = resting[i]!;
    const own = rest[i]!;
    const ways = [
      ...(pin ? [] : [{ x: -w / 2, y: -h / 2 }]),
      { x: gap, y: -h / 2 },
      { x: -gap - w, y: -h / 2 },
      { x: -w / 2, y: -gap - h },
      { x: -w / 2, y: gap },
    ];
    const placed = (way: Point): Box => ({ x: own.x + way.x, y: own.y + way.y, w, h });
    const inside = (b: Box) =>
      b.x >= room.x &&
      b.y >= room.y &&
      b.x + b.w <= room.x + room.w &&
      b.y + b.h <= room.y + room.h;
    const pins = rest.filter((_, k) => k !== i || pin).map(around);
    const free = (b: Box) => ![...pins, ...taken].some((other) => touches(b, other));
    const way =
      ways.find((each) => inside(placed(each)) && free(placed(each))) ??
      ways.find((each) => inside(placed(each))) ??
      ways[0]!;
    if (rest === resting[0]) taken.push(placed(way));

    const at = s.beat(i, count, FIRST);
    const p = s.arrive(at, 460);
    if (p <= 0) return;
    const here = points[i]!;
    const focus = s.attention(i, count, FIRST);
    if (pin) {
      // One ring spreads out as the pin lands.
      const wave = s.progress(at + 60, 1100);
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
    const box = { x: here.x + way.x, y: here.y + way.y, w, h };
    // A label leaves with its place, before the edge of the frame can cut it.
    if (box.x < 0 || box.y < 0 || box.x + w > s.w || box.y + h > s.h) return;
    const grown = s.grow(at + s.after(140), 380);
    const fill = mix(colors.surface, colors.ink, 0.06 * focus);
    fillBox(ctx, { ...box, w: w * grown }, fill, Math.min(s.theme.shape.radius, 18) * u);
    text(
      s,
      place.label,
      { x: box.x + 20 * u, y: box.y, w: w - 38 * u, h },
      { ...options, color: mix(colors.muted, colors.ink, focus), on: fill },
      { at: at + s.after(260), enter: "fade", prop: true },
    );
  });
}

const touches = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
