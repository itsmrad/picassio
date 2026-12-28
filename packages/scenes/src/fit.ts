import type { PlannedDeed } from "./plan.ts";
import type { Way } from "./pose.ts";
import { PROPS } from "./ready.ts";
import type { Prop } from "./schema.ts";
import { clamp, radians } from "./sums.ts";

/** Sums for a camera: what fits into a picture, and what stands in its way. */

/** Which way the camera looks: `right`, `up`, and `back` from the subject to the lens. */
export function axes(angle: number, pitch: number): { right: Way; up: Way; back: Way } {
  const [sin, cos, tip, flat] = [
    Math.sin(angle),
    Math.cos(angle),
    Math.sin(pitch),
    Math.cos(pitch),
  ];
  return {
    right: [cos, 0, -sin],
    up: [-tip * sin, flat, -tip * cos],
    back: [sin * flat, tip, cos * flat],
  };
}
export const dot = (a: Way, b: Way) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How far from the middle a thing may be, where 1 is the edge of the picture. */
export interface Edges {
  side: number;
  top: number;
  foot: number;
}
export interface Wish {
  /** This stands in the middle, and `high` above it where 1 is the upper edge, as far as all fits. */
  point: Way;
  high: number;
  /** Never nearer to it than this. */
  far: number;
}
/** The nearest place, looking along `angle` and `pitch`, from which every point is in the picture. */
export function fit(
  points: Way[],
  [angle, pitch, fov, aspect]: [angle: number, pitch: number, fov: number, aspect: number],
  { side, top, foot }: Edges,
  wish: Wish,
): { eye: Way; far: number } {
  const { right, up, back } = axes(angle, pitch);
  const y = Math.tan(fov / 2);
  const x = y * aspect;
  const all = [...points, wish.point];
  /** The room that the points leave for the lens in one direction, once it stands `d` away. */
  const between = (way: Way, more: number, less: number) => {
    const high = Math.max(...all.map((p) => dot(p, way) + more * dot(p, back)));
    const low = Math.min(...all.map((p) => dot(p, way) - less * dot(p, back)));
    return {
      least: (high - low) / (more + less),
      range: (d: number) => [high - more * d, low + less * d] as const,
    };
  };
  const [across, along] = [between(right, side * x, side * x), between(up, top * y, foot * y)];
  const own = dot(wish.point, back);
  const d = Math.max(across.least, along.least, own + wish.far);
  const cx = clamp(dot(wish.point, right), ...across.range(d));
  const cy = clamp(dot(wish.point, up) - wish.high * y * (d - own), ...along.range(d));
  return {
    eye: right.map((v, i) => v * cx + up[i]! * cy + back[i]! * d) as Way,
    far: d - own,
  };
}

const known = new WeakMap<Pick<Prop, "prop" | "parts">, { size: Way; middle: Way }>();
/** Width, height, and depth of a prop at size 1, and its middle. */
export function propBounds(prop: Pick<Prop, "prop" | "parts">) {
  let bounds = known.get(prop);
  if (!bounds) {
    const all = partsOf(prop);
    const low = [0, 1, 2].map((i) => Math.min(...all.map((p) => p.middle[i]! - p.half[i]!)));
    const high = [0, 1, 2].map((i) => Math.max(...all.map((p) => p.middle[i]! + p.half[i]!)));
    bounds = {
      size: low.map((v, i) => high[i]! - v) as Way,
      middle: low.map((v, i) => (high[i]! + v) / 2) as Way,
    };
    known.set(prop, bounds);
  }
  return bounds;
}

interface Box {
  middle: Way;
  half: Way;
}
const boxes = new WeakMap<Pick<Prop, "prop" | "parts">, Box[]>();
// shortcut: parts that are turned count as if they were not, until a leaning one hides a face.
function partsOf(prop: Pick<Prop, "prop" | "parts">): Box[] {
  let made = boxes.get(prop);
  if (!made) {
    const ready = PROPS[prop.prop];
    const parts = prop.parts ?? [
      ...(ready?.parts(ready.colour) ?? []),
      ...(ready?.door?.parts(ready.colour) ?? []),
    ];
    made = parts.map(({ at, size }) => ({
      middle: at as Way,
      half: size.map((n) => n / 2) as Way,
    }));
    boxes.set(prop, made);
  }
  return made;
}

/** A point of the world as a prop that is placed and turned sees it. */
function ownPoint(prop: Prop, [x, y, z]: Way): Way {
  const turn = radians(prop.turn);
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const [dx, dy, dz] = [x - prop.at[0], y - prop.at[1], z - prop.at[2]].map(
    (v) => v / prop.size,
  ) as Way;
  return [dx * cos - dz * sin, dy, dx * sin + dz * cos];
}

/** Whether a straight line goes through a box, looked at up to `until` of its length. */
function goesThrough({ middle, half }: Box, a: Way, b: Way, until: number) {
  let [from, to] = [0, until];
  for (let i = 0; i < 3; i++) {
    const start = a[i]! - middle[i]!;
    const way = b[i]! - a[i]!;
    if (Math.abs(way) < 1e-6) {
      if (Math.abs(start) > half[i]!) return false;
      continue;
    }
    const [one, two] = [(-half[i]! - start) / way, (half[i]! - start) / way];
    from = Math.max(from, Math.min(one, two));
    to = Math.min(to, Math.max(one, two));
    if (from > to) return false;
  }
  return true;
}

/** Whether a thing stands between the lens and a point. Just before the point it does not count. */
export function propBetween(prop: Prop, eye: Way, point: Way) {
  if (prop.prop !== "built" && PROPS[prop.prop]?.soft) return false;
  const [a, b] = [ownPoint(prop, eye), ownPoint(prop, point)];
  const { size, middle } = propBounds(prop);
  if (!goesThrough({ middle, half: size.map((n) => n / 2) as Way }, a, b, 0.92)) return false;
  return partsOf(prop).some((box) => goesThrough(box, a, b, 0.92));
}

/** Whether a point is inside a thing, or nearer to it than `room`. */
export function isInProp(prop: Prop, point: Way, room: number) {
  const own = ownPoint(prop, point);
  const more = room / prop.size;
  return partsOf(prop).some(({ middle, half }) =>
    own.every((v, i) => Math.abs(v - middle[i]!) < half[i]! + more),
  );
}

/** Seconds into the shot at which a deed touches its thing. */
export const contactOf = (deed: PlannedDeed) =>
  (deed as PlannedDeed & { contact?: number }).contact ?? deed.at;
