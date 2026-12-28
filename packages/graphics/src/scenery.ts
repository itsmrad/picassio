import { cloud, halftone } from "./art.ts";
import { alpha, contrast, isDark, mix } from "./color.ts";
import { lerp, noise } from "./ease.ts";
import { circle, type Point, shaky, trace } from "./shapes.ts";
import type { Stage } from "./stage.ts";

export const PLACES = ["meadow", "snow", "desert", "city", "sea"] as const;
export type Place = (typeof PLACES)[number];

/** The colours of one landscape, all from the theme. */
export interface Land {
  place: Place;
  sky: string;
  /** Hills from the furthest to the nearest. */
  hills: string[];
  ground: string;
  /** The ground further down, and shadows on it. */
  deep: string;
  light: string;
  dark: string;
  leaf: string;
  wood: string;
  /** Drawn without outlines, for shapes that must stay quiet. */
  quiet?: boolean;
}

/** How far a colour is from grey, from 0 to 255. */
const strength = (hex: string) => {
  const parts = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...parts) - Math.min(...parts);
};

export function landOf(s: Stage, place: Place): Land {
  const { bg, surface, ink, accent } = s.colors;
  const usual = s.theme.colors.base;
  // Leaves and water need a real colour, and one that differs from the accent.
  const accent2 =
    [s.colors.accent2, usual.accent2, usual.accent].find(
      (c) => c && c !== accent && strength(c) > 40,
    ) ?? s.colors.accent2;
  const all = [bg, surface, ink, accent2, "#ffffff"].sort(
    (a, b) => contrast(b, "#000000") - contrast(a, "#000000"),
  );
  // Paper rather than pure white, where the theme has it.
  const light = [bg, surface, ink].find((c) => contrast(c, "#000000") > 14) ?? all[0]!;
  const dark = [bg, ink].reduce((a, b) =>
    contrast(a, "#000000") < contrast(b, "#000000") ? a : b,
  );
  const night = isDark(bg);
  // Snow needs a coloured sky to stand out from.
  const sky = place === "snow" && contrast(bg, light) < 1.6 ? mix(bg, accent2, 0.5) : bg;
  const base = {
    meadow: mix(accent2, dark, night ? 0.3 : 0.08),
    snow: mix(light, sky, 0.06),
    desert: mix(accent, light, night ? 0.25 : 0.45),
    city: mix(dark, sky, 0.45),
    sea: mix(accent2, dark, night ? 0.35 : 0.2),
  }[place];
  // Ground that would melt into the sky moves away from it.
  const ground = contrast(base, sky) < 1.4 ? mix(base, night ? light : dark, 0.35) : base;
  return {
    place,
    sky,
    hills:
      place === "snow"
        ? [0.15, 0.32].map((p) => mix(sky, light, p))
        : [0.28, 0.55].map((p) => mix(sky, ground, p)),
    ground,
    deep: mix(ground, place === "snow" ? sky : dark, place === "snow" ? 0.15 : 0.22),
    light,
    dark,
    leaf: place === "snow" ? mix(accent2, dark, 0.45) : mix(accent2, dark, night ? 0.5 : 0.35),
    wood: mix(dark, ground, 0.25),
  };
}

/** The accent, or real gold in a theme where a coin in the accent would look like a bean. */
export const goldOf = ({ colors }: Stage) =>
  contrast(colors.accent, "#000000") > 6 ? colors.accent : mix("#e3a92c", colors.accent, 0.12);

export const ring = (x: number, y: number, rx: number, ry = rx, count = 28): Point[] =>
  Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    return { x: x + Math.cos(a) * rx, y: y + Math.sin(a) * ry };
  });

/** A filled shape in the theme's hand, with an outline in the themes that draw one. */
export function solid(s: Stage, points: Point[], fill: string, land: Land, outlined = true) {
  const { ctx, u } = s;
  const { outline } = s.theme.cartoon;
  trace(ctx, shaky(s, points, 0.6), true);
  ctx.fillStyle = fill;
  ctx.fill();
  if (!outline || !outlined || land.quiet) return;
  ctx.strokeStyle = land.dark;
  ctx.lineWidth = outline * u;
  ctx.lineJoin = "round";
  ctx.stroke();
}

/** The side away from the light, in themes that shade. */
export function shadow(s: Stage, points: Point[], land: Land, strength = 0.16) {
  if (s.theme.cartoon.shading === "none") return;
  trace(s.ctx, points, true);
  s.ctx.fillStyle = alpha(land.dark, strength);
  s.ctx.fill();
}

/** What stands in the sky, within about 300 units of `at`. The rest of it is for words. */
type Sky = (s: Stage, land: Land, at: Point) => void;

const SUN = 130;
const risen = (s: Stage, at: Point): Point => ({
  x: at.x,
  y: at.y + (1 - s.arrive(0, 900)) * SUN * 2 * s.u,
});
const sunlight = (s: Stage, land: Land) => mix(land.sky, s.colors.accent, 0.85);

function sunAt(s: Stage, land: Land, at: Point, r = SUN) {
  const { x, y } = risen(s, at);
  s.ctx.fillStyle = sunlight(s, land);
  circle(s.ctx, x, y, r * s.u);
  s.ctx.fill();
  if (s.theme.cartoon.shading === "dots")
    halftone(s, x, y, r * 0.98 * s.u, mix(land.sky, s.colors.accent, 0.4), 2.6);
}

/** Clouds at places given in units from `at`, which drift slowly. */
function clouds(s: Stage, land: Land, at: Point, places: readonly (readonly [number, number])[]) {
  const pale = mix(land.sky, land.light, isDark(land.sky) ? 0.16 : 0.8);
  const veil = contrast(pale, land.sky) < 1.08 ? mix(land.sky, land.dark, 0.1) : pale;
  const next = s.random("clouds");
  places.forEach(([x, y], i) => {
    const drift = (s.realMs / 1000) * (6 - i * 6);
    const size = (110 + next() * 80) * s.u;
    cloud(s, at.x + (x + next() * 60 + drift) * s.u, at.y + (y + next() * 50) * s.u, size, veil);
  });
}

const cloudySun: Sky = (s, land, at) => {
  sunAt(s, land, at);
  clouds(s, land, at, [
    [-150, -60],
    [95, 60],
  ]);
};

/** A thin moon at night. By day a sun in a pale ring. */
const clearSky: Sky = (s, land, at) => {
  const { ctx, u } = s;
  if (!isDark(land.sky)) {
    const { x, y } = risen(s, at);
    ctx.fillStyle = mix(land.sky, s.colors.accent, 0.2);
    circle(ctx, x, y, SUN * u * s.arrive(300, 1200));
    ctx.fill();
    return sunAt(s, land, at, SUN * 0.76);
  }
  const { x, y } = risen(s, at);
  const r = SUN * 0.86 * u;
  const rim = (from: number, to: number, cx: number, size: number) =>
    Array.from({ length: 25 }, (_, i) => {
      const a = lerp(from, to, i / 24);
      return { x: (cx + Math.cos(a) * size) * r, y: Math.sin(a) * size * r };
    });
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.45);
  // Around the back from tip to tip, and home along the inner edge.
  trace(ctx, [...rim(1.15, 5.133, 0, 1), ...rim(4.558, 1.725, 0.55, 0.924)], true);
  ctx.fillStyle = sunlight(s, land);
  ctx.fill();
  ctx.restore();
};

/** A flock on its way, between clouds. */
const birds: Sky = (s, land, at) => {
  clouds(s, land, at, [
    [-190, 30],
    [60, -110],
    [130, 90],
  ]);
  const { ctx, u } = s;
  ctx.strokeStyle = mix(land.sky, contrast(land.dark, land.sky) > 2 ? land.dark : land.light, 0.75);
  ctx.lineWidth = 6 * u;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? 1 : -1;
    const back = Math.ceil(i / 2);
    const x = at.x + (60 - back * 62 + (s.realMs / 1000) * 5) * u;
    const y = at.y + (side * back * 26 - 10 + 8 * noise(s.realMs / 900, i)) * u;
    const wing = 24 * u * s.arrive(200 + i * 70, 600);
    const beat = (0.55 + 0.4 * Math.sin(s.realMs / 170 + i * 1.7)) * wing;
    ctx.moveTo(x - wing, y - beat);
    ctx.quadraticCurveTo(x - wing * 0.35, y - beat * 0.9, x, y);
    ctx.quadraticCurveTo(x + wing * 0.35, y - beat * 0.9, x + wing, y - beat);
  }
  ctx.stroke();
};

/** A sun behind bands of mist, thicker toward the ground. */
const mist: Sky = (s, land, at) => {
  sunAt(s, land, at);
  const { ctx, u } = s;
  const { y } = risen(s, at);
  ctx.fillStyle = land.sky;
  for (let i = 0; i < 4; i++)
    ctx.fillRect(at.x - SUN * 1.1 * u, y + (6 + i * 32) * u, SUN * 2.2 * u, (7 + i * 5) * u);
};

const SKIES: Sky[] = [cloudySun, clearSky, birds, mist];

/** Everything behind the ground: sun, clouds, and two rows of hills that slide at their own speed. */
export function distance(
  s: Stage,
  land: Land,
  seen: { along: number; horizon: number; sun: Point },
) {
  const { ctx, w, h, u } = s;
  ctx.fillStyle = land.sky;
  ctx.fillRect(0, 0, w, h);
  if (isDark(land.sky) && land.place !== "snow") stars(s, land);
  SKIES[s.look % SKIES.length]!(s, land, seen.sun);
  land.hills.forEach((color, i) => {
    const depth = 0.12 + i * 0.16;
    const height = (land.place === "sea" ? 70 : 300 - i * 110) * u;
    ridge(s, land, seen.horizon + i * 70 * u, height, seen.along * depth, color, i);
  });
}

function stars(s: Stage, land: Land) {
  const { ctx, w, h, u } = s;
  const next = s.random("stars");
  for (let i = 0; i < 44; i++) {
    const [x, y] = [next() * w, next() * h * 0.55];
    ctx.fillStyle = alpha(land.light, 0.3 + 0.3 * Math.sin(s.realMs / 700 + i * 2));
    circle(ctx, x, y, (1.4 + next() * 2.4) * u);
    ctx.fill();
  }
}

/** One row of far-off land: peaks, round hills, flat-topped rocks, or roofs. */
function ridge(
  s: Stage,
  land: Land,
  y: number,
  height: number,
  shift: number,
  color: string,
  row: number,
) {
  const { ctx, w, h, u } = s;
  const seed = s.seed * 3 + row * 11;
  const wide = { meadow: 420, snow: 330, desert: 460, city: 130, sea: 700 }[land.place] * u;
  const first = Math.floor(shift / wide) - 1;
  const points: Point[] = [];
  const caps: Point[][] = [];
  for (let k = first; k * wide - shift < w + wide; k++) {
    const x = k * wide - shift;
    const tall = height * (0.62 + 0.38 * noise(k * 1.37, seed));
    if (land.place === "snow") {
      const top = { x: x + wide * (0.5 + 0.12 * noise(k, seed + 2)), y: y - tall };
      points.push({ x, y: y - height * 0.12 }, top);
      const down = tall * 0.3;
      caps.push([
        top,
        { x: top.x + wide * 0.15, y: top.y + down },
        { x: top.x + wide * 0.05, y: top.y + down * 0.7 },
        { x: top.x - wide * 0.03, y: top.y + down * 1.15 },
        { x: top.x - wide * 0.14, y: top.y + down * 0.85 },
      ]);
    } else if (land.place === "desert")
      points.push(
        { x: x + wide * 0.02, y },
        { x: x + wide * 0.16, y: y - tall * 0.75 },
        { x: x + wide * 0.62, y: y - tall * 0.75 },
        { x: x + wide * 0.76, y },
      );
    else if (land.place === "city")
      points.push({ x, y: y - tall }, { x: x + wide * 0.96, y: y - tall });
    else
      for (let i = 0; i < 10; i++) {
        const p = i / 10;
        const beside = height * (0.62 + 0.38 * noise((k + 1) * 1.37, seed));
        points.push({
          x: x + p * wide,
          y: y - (tall + (beside - tall) * p * p * (3 - 2 * p)) * 0.8,
        });
      }
  }
  trace(ctx, [{ x: 0, y: h }, ...points, { x: w, y: h }], true);
  ctx.fillStyle = color;
  ctx.fill();
  if (caps.length) {
    ctx.fillStyle = mix(color, land.light, 0.75);
    for (const cap of caps) {
      trace(ctx, cap, true);
      ctx.fill();
    }
  }
}

type Prop = (s: Stage, land: Land, x: number, y: number, size: number, next: () => number) => void;

const pine: Prop = (s, land, x, y, size) => {
  const box = (w: number, top: number, bottom: number): Point[] => [
    { x: x - w, y: bottom },
    { x, y: top },
    { x: x + w, y: bottom },
  ];
  const { ctx } = s;
  ctx.fillStyle = land.wood;
  ctx.fillRect(x - size * 0.035, y - size * 0.16, size * 0.07, size * 0.18);
  for (const [w, top, bottom] of [
    [0.27, 0.62, 0.12],
    [0.21, 0.82, 0.36],
    [0.15, 1, 0.6],
  ] as const) {
    const tier = box(size * w, y - size * top, y - size * bottom);
    solid(s, tier, land.leaf, land);
    shadow(s, [{ x, y: tier[1]!.y }, tier[2]!, { x, y: tier[0]!.y }], land);
    if (land.place !== "snow") continue;
    const p = 0.36;
    const drop = size * (top - bottom) * p;
    solid(
      s,
      [
        { x: x - size * w * p, y: tier[1]!.y + drop },
        tier[1]!,
        { x: x + size * w * p, y: tier[1]!.y + drop },
        { x: x + size * w * p * 0.3, y: tier[1]!.y + drop * 0.8 },
        { x: x - size * w * p * 0.2, y: tier[1]!.y + drop * 1.2 },
      ],
      land.light,
      land,
      false,
    );
  }
};

const roundTree: Prop = (s, land, x, y, size, next) => {
  const { ctx } = s;
  ctx.fillStyle = land.wood;
  ctx.fillRect(x - size * 0.04, y - size * 0.45, size * 0.08, size * 0.47);
  const wide = size * (0.26 + next() * 0.08);
  const middle = y - size * 0.66;
  solid(s, ring(x, middle, wide, size * 0.34), land.leaf, land);
  const half = ring(x, middle, wide, size * 0.34).slice(0, 14);
  shadow(s, [...half, { x: x - wide * 0.3, y: middle + size * 0.16 }], land);
};

const house: Prop = (s, land, x, y, size) => {
  const w = size * 0.42;
  const wall = size * 0.42;
  const { ctx, colors } = s;
  const body = [
    { x: x - w, y },
    { x: x - w, y: y - wall },
    { x: x + w, y: y - wall },
    { x: x + w, y },
  ];
  solid(s, body, mix(land.light, land.ground, land.place === "snow" ? 0 : 0.1), land);
  shadow(s, [{ x: x + w * 0.35, y }, { x: x + w * 0.35, y: y - wall }, body[2]!, body[3]!], land);
  const roof = [
    { x: x - w * 1.25, y: y - wall },
    { x: x - w * 0.7, y: y - wall * 1.95 },
    { x: x + w * 0.7, y: y - wall * 1.95 },
    { x: x + w * 1.25, y: y - wall },
  ];
  solid(s, roof, colors.accent, land);
  ctx.fillStyle = land.dark;
  ctx.fillRect(x - w * 0.62, y - wall * 0.62, w * 0.42, wall * 0.62);
  ctx.fillStyle = mix(land.dark, colors.accent, 0.25);
  ctx.fillRect(x - w * 0.02, y - wall * 0.68, w * 0.56, wall * 0.36);
};

const cactus: Prop = (s, land, x, y, size) => {
  const { ctx, u } = s;
  const width = size * 0.15;
  const stems = [
    [
      { x, y },
      { x, y: y - size * 0.82 },
    ],
    [
      { x, y: y - size * 0.3 },
      { x: x + size * 0.23, y: y - size * 0.34 },
      { x: x + size * 0.23, y: y - size * 0.6 },
    ],
    [
      { x, y: y - size * 0.42 },
      { x: x - size * 0.21, y: y - size * 0.46 },
      { x: x - size * 0.21, y: y - size * 0.68 },
    ],
  ];
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const edge = land.quiet ? 0 : s.theme.cartoon.outline * u * 2;
  for (const [color, extra] of [
    [land.dark, edge],
    [land.leaf, 0],
  ] as const) {
    if (color === land.dark && !edge) continue;
    ctx.strokeStyle = color;
    stems.forEach((stem, i) => {
      ctx.lineWidth = width * (i ? 0.72 : 1) + extra;
      trace(ctx, stem);
      ctx.stroke();
    });
  }
};

const rock: Prop = (s, land, x, y, size, next) => {
  const w = size * 0.34;
  const tall = size * (0.2 + next() * 0.12);
  const points = [
    { x: x - w, y: y + 2 },
    { x: x - w * 0.7, y: y - tall * 0.7 },
    { x: x - w * 0.1, y: y - tall },
    { x: x + w * 0.6, y: y - tall * 0.62 },
    { x: x + w, y: y + 2 },
  ];
  solid(s, points, mix(land.ground, land.dark, 0.35), land);
  shadow(s, [points[2]!, points[3]!, points[4]!, { x: x + w * 0.1, y: y + 2 }], land);
};

const tower: Prop = (s, land, x, y, size, next) => {
  const { ctx, colors } = s;
  const w = size * (0.2 + next() * 0.12);
  const tall = size * (0.9 + next() * 0.7);
  const body = [
    { x: x - w, y },
    { x: x - w, y: y - tall },
    { x: x + w, y: y - tall },
    { x: x + w, y },
  ];
  const wall = mix(land.sky, land.dark, 0.55 + next() * 0.25);
  solid(s, body, wall, land);
  shadow(s, [{ x: x + w * 0.4, y }, { x: x + w * 0.4, y: y - tall }, body[2]!, body[3]!], land);
  const gap = w * 0.62;
  for (let row = 0.6; row * gap < tall - gap; row++)
    for (let k = -1; k <= 1; k++) {
      ctx.fillStyle = next() > 0.6 ? colors.accent : mix(wall, land.sky, 0.3);
      ctx.fillRect(x + k * gap - gap * 0.25, y - tall + row * gap, gap * 0.5, gap * 0.45);
    }
};

const PROPS: Record<Place, Prop[]> = {
  meadow: [roundTree, roundTree, house, roundTree, pine],
  snow: [pine, pine, pine, house, pine],
  desert: [cactus, rock, cactus],
  city: [tower],
  sea: [rock],
};

/** One tree, house, or rock that belongs in the place, always the same for the same `index`. */
export function prop(s: Stage, land: Land, index: number, x: number, y: number, size: number) {
  const next = s.random(`prop${index}`);
  const kinds = PROPS[land.place];
  kinds[Math.floor(next() * kinds.length)]!(s, land, x, y, size * (0.75 + next() * 0.5), next);
}

/** Dark shapes close to the camera, along the bottom of the frame, that pass by quickly. */
export function foreground(s: Stage, land: Land, along: number, size: number) {
  if (land.place === "sea" || land.place === "city" || size < 80 * s.u) return;
  const shade = mix(land.deep, land.place === "snow" ? land.sky : land.dark, 0.32);
  const flat: Land = {
    ...land,
    quiet: true,
    leaf: shade,
    wood: shade,
    light: mix(shade, land.deep, 0.35),
  };
  const gap = size * 1.5;
  for (let k = Math.floor(along / gap) - 1; k * gap - along < s.w + gap; k++) {
    const x = (k + 0.5 * noise(k * 2.3, s.seed + 4)) * gap - along;
    const next = s.random(`near${k}`);
    const tall = size * (0.7 + next() * 0.5);
    PROPS[land.place][0]!(s, flat, x, s.h + size * 0.04, tall, next);
  }
}

/** Snow that keeps falling, in front of everything. */
export function weather(s: Stage, land: Land, along: number) {
  if (land.place !== "snow") return;
  const { ctx, w, h, u } = s;
  const next = s.random("flakes");
  ctx.fillStyle = alpha(land.light, 0.9);
  ctx.beginPath();
  for (let i = 0; i < 70; i++) {
    const near = 0.4 + next() * 0.6;
    const fall = next() * h + (s.realMs / 1000) * 90 * near * u;
    const sway = Math.sin(s.realMs / 900 + i) * 14 * u;
    const x = (((next() * w - along * near * 0.4 + sway) % w) + w) % w;
    const size = 5 * near * u;
    ctx.moveTo(x + size, fall % h);
    ctx.arc(x, fall % h, size, 0, Math.PI * 2);
  }
  ctx.fill();
}

/** The colour of the wall in a room, for words that are written on it. */
export const wallOf = (s: Stage, land: Land) =>
  isDark(land.sky) ? mix(land.sky, land.light, 0.08) : mix(land.sky, s.colors.accent, 0.1);

/** A room with a window on the world, and books and a plant under it, around `middle`. */
export function room(s: Stage, land: Land, middle: number) {
  const { ctx, w, h, u, colors } = s;
  const night = isDark(land.sky);
  const wall = wallOf(s, land);
  const wood = mix(wall, land.dark, night ? 0.45 : 0.55);
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);

  const [ww, wh] = [s.pick(560, 640, 520) * u, s.pick(500, 560, 440) * u];
  const top = h * s.pick(0.2, 0.3, 0.24);
  const pane = { x: middle - ww / 2, y: top, w: ww, h: wh };
  ctx.save();
  ctx.beginPath();
  ctx.rect(pane.x, pane.y, ww, wh);
  ctx.clip();
  const sky = night ? mix(land.sky, colors.accent2, 0.3) : mix(land.sky, land.light, 0.6);
  const view = { ...land, sky, hills: land.hills.map((c) => mix(c, land.leaf, 0.3)) };
  distance(s, view, {
    along: s.realMs * 0.004 * u,
    horizon: pane.y + wh * 0.86,
    sun: { x: pane.x + ww * 0.7, y: pane.y + wh * 0.34 },
  });
  ctx.restore();
  const frame = night ? mix(wall, land.light, 0.3) : land.light;
  ctx.fillStyle = frame;
  const bar = 20 * u;
  for (const [x, y, bw, bh] of [
    [pane.x - bar, pane.y - bar, ww + bar * 2, bar],
    [pane.x - bar * 2, pane.y + wh, ww + bar * 4, bar * 1.6],
    [pane.x - bar, pane.y, bar, wh],
    [pane.x + ww, pane.y, bar, wh],
    [middle - bar * 0.4, pane.y, bar * 0.8, wh],
    [pane.x, pane.y + wh * 0.42, ww, bar * 0.8],
  ] as const)
    ctx.fillRect(x, y, bw, bh);

  // A low cupboard along the wall, with books, a lamp, and a plant.
  const shelfAt = pane.y + wh + 150 * u;
  ctx.fillStyle = wood;
  ctx.fillRect(0, shelfAt, w, h - shelfAt);
  ctx.fillStyle = mix(wood, land.light, 0.14);
  ctx.fillRect(0, shelfAt, w, 18 * u);
  shelf(s, land, middle, shelfAt);
}

/** Books and a plant that stand on something at `y`. */
export function shelf(s: Stage, land: Land, middle: number, y: number) {
  const { ctx, u, colors } = s;
  const wall = wallOf(s, land);
  const next = s.random("books");
  let x = middle - 250 * u;
  while (x < middle - 60 * u) {
    const [bw, bh] = [(20 + next() * 18) * u, (76 + next() * 44) * u];
    const palette = [colors.accent, land.leaf, land.light, mix(colors.accent, land.dark, 0.35)];
    ctx.fillStyle = mix(palette[Math.floor(next() * 4)]!, wall, 0.2);
    ctx.fillRect(x, y - bh, bw, bh);
    x += bw + 3 * u;
  }
  const pot = middle + 170 * u;
  const sway = Math.sin(s.realMs / 1400) * 0.03;
  ctx.fillStyle = land.leaf;
  for (let i = -3; i <= 3; i++) {
    const angle = i * 0.34 + sway * (1 + Math.abs(i) * 0.4);
    const long = (150 - Math.abs(i) * 14) * u;
    ctx.save();
    ctx.translate(pot, y - 60 * u);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(32 * u, -long * 0.6, 0, -long);
    ctx.quadraticCurveTo(-32 * u, -long * 0.6, 0, 0);
    ctx.fill();
    ctx.restore();
  }
  trace(
    ctx,
    [
      { x: pot - 48 * u, y: y - 72 * u },
      { x: pot + 48 * u, y: y - 72 * u },
      { x: pot + 36 * u, y },
      { x: pot - 36 * u, y },
    ],
    true,
  );
  ctx.fillStyle = colors.accent;
  ctx.fill();
}
