import type { Acting } from "./act.ts";
import { faceOf } from "./animals.ts";
import type { PlannedShot } from "./plan.ts";
import type { Way } from "./pose.ts";
import { PROPS } from "./ready.ts";
import type { Camera, Film, Prop } from "./schema.ts";
import { SHAPES } from "./shapes.ts";
import { clamp, ease, mix, radians, spring, wander } from "./sums.ts";

export interface View {
  eye: Way;
  look: Way;
  /** Degrees from the top to the bottom of the picture. */
  fov: number;
  lean: number;
  /** How far away things are sharp. */
  focus: number;
  /** People who would stand between the lens and the face, and step out of the shot. */
  gone: string[];
}
interface Subject {
  /** The middle of what matters, which is the face of a person. */
  face: Way;
  floor: number;
  high: number;
  half: number;
  yaw: number;
  isPerson: boolean;
  /** Whoever lies looks up, so the camera has to look down at them. */
  isFlat?: boolean;
  hasSmallFace?: boolean;
  id?: string;
}

/** How much of a person each size shows, in persons: height, width, and where the face is from the top. */
const SHOWS: Record<Camera["size"], [number, number, number]> = {
  eyes: [0.4, 0.5, 0.47],
  close: [0.84, 0.66, 0.37],
  medium: [1.12, 0.84, 0.36],
  full: [1.5, 0.9, 0.3],
  wide: [2.7, 2.2, 0.52],
};
/** The drawn faces are smaller, so the lens comes closer to them. */
const SMALL_FACE = { eyes: 0.6, close: 0.74, medium: 0.84, full: 1, wide: 1 };
const HEIGHTS = { low: -16, eye: 3, high: 24, top: 68 };

/** Width, height, and depth of a prop at size 1, and its middle. */
export function propBounds({ prop, parts }: Pick<Prop, "prop" | "parts">) {
  const ready = PROPS[prop];
  const all = parts ?? [
    ...(ready?.parts(ready.colour) ?? []),
    ...(ready?.door?.parts(ready.colour) ?? []),
  ];
  const low = [0, 1, 2].map((i) => Math.min(...all.map((p) => p.at[i]! - p.size[i]! / 2)));
  const high = [0, 1, 2].map((i) => Math.max(...all.map((p) => p.at[i]! + p.size[i]! / 2)));
  return {
    size: low.map((v, i) => high[i]! - v) as Way,
    middle: low.map((v, i) => (high[i]! + v) / 2) as Way,
  };
}

function subjects(acting: Acting, on: Camera["on"], t: number): Subject[] {
  const { cast, people, place } = acting.shot;
  if (Array.isArray(on) && typeof on[0] === "number") {
    const [x, y, z] = on as Way;
    return [{ face: [x, y, z], floor: y - 1.2, high: 2.4, half: 1, yaw: 0, isPerson: false }];
  }
  const names =
    on === undefined ? Object.keys(people) : typeof on === "string" ? [on] : (on as string[]);
  return names.flatMap((id): Subject[] => {
    const figure = cast[id];
    if (figure) {
      const now = acting.stand(id, t);
      const face = acting.face(id, t);
      const { z, high, half } = faceOf(figure);
      const isFlat = acting.isLying(id, 0);
      const { yaw: own } = acting.stand(id, 0);
      // Beds stand along walls. From their foot, but not through the wall there.
      const front = Math.atan2(Math.sin(own), Math.cos(own));
      const yaw = isFlat ? clamp(front, -0.8, 0.8) : own;
      const ahead = figure.kind === "animal" && !isFlat ? z * figure.size : 0;
      face[0] += Math.sin(now.yaw) * ahead;
      face[2] += Math.cos(now.yaw) * ahead;
      return [
        {
          face,
          floor: now.up,
          high: high * figure.size,
          half: half * figure.size,
          yaw,
          isPerson: true,
          hasSmallFace: figure.kind === "person" && figure.look === "classic",
          isFlat,
          id,
        },
      ];
    }
    const prop = place.props.find((p) => p.id === id);
    if (!prop) return [];
    const now = acting.prop(id, t);
    const { size, middle } = propBounds(prop);
    const s = prop.size;
    const [sin, cos] = [Math.sin(now.yaw), Math.cos(now.yaw)];
    const face: Way = [
      now.at[0] + (middle[0] * cos + middle[2] * sin) * s,
      now.at[1] + middle[1] * s,
      now.at[2] + (middle[2] * cos - middle[0] * sin) * s,
    ];
    return [
      {
        face,
        floor: face[1] - (size[1] * s) / 2,
        high: size[1] * s,
        half: (Math.max(size[0], size[2] * 0.6) * s) / 2,
        yaw: now.yaw,
        isPerson: false,
        id,
      },
    ];
  });
}

/** Turns to try, nearest first, when something stands between the lens and a face. */
const TURNS = [
  0, 10, -10, 20, -20, 30, -30, 40, -40, 52, -52, 65, -65, 80, -80, 100, -100, 125, -125, 150, -150,
];
type Clear = { turn: number; gone: string[] };
const cleared = new WeakMap<Acting, Clear>();

/** The view nearest to the wished one from which the faces can be seen. The same all through a shot. */
function clearView(acting: Acting, shape: Film["shape"]): Clear {
  const known = cleared.get(acting);
  if (known) return known;
  const { shot } = acting;
  const { on } = shot.camera;
  const named =
    typeof on === "string"
      ? [on]
      : Array.isArray(on)
        ? on.filter((n) => typeof n === "string")
        : Object.keys(shot.people);
  const whole = typeof on === "object" || on === undefined;
  let best: Clear & { cost: number } = { turn: 0, gone: [], cost: Number.POSITIVE_INFINITY };
  for (const turn of shot.camera.from ? [0] : TURNS) {
    const gone = new Set<string>();
    let cost = Math.abs(turn) / 100;
    for (const k of [0.02, 0.5, 0.98]) {
      const t = k * shot.seconds;
      const { eye } = frame(acting, t, shape, { turn, gone: [] });
      if (isBehindWall(shot.place, eye)) cost += 1;
      for (const { face, id, half } of subjects(acting, on, t)) {
        for (const other of Object.keys(shot.people)) {
          if (other === id || !personBetween(acting, other, t, eye, face, half * 0.8)) continue;
          // One of those in the picture who hides another cannot step aside.
          cost += named.includes(other) && whole ? 1.5 : 1;
          if (!named.includes(other)) gone.add(other);
        }
        cost +=
          shot.place.props.filter((p) => p.id !== id && propBetween(p, eye, face)).length * 1.5;
      }
    }
    if (cost < best.cost - 0.001) best = { turn, gone: [...gone], cost };
    if (cost < 0.99) break;
  }
  cleared.set(acting, best);
  return best;
}

/** Walls step aside for the lens, but their doors do not, and behind them there is nothing to see. */
function isBehindWall({ inside, room = [8.4, 5, 10] }: PlannedShot["place"], [x, , z]: Way) {
  return !!inside && (z < -2.8 || Math.abs(x) > room[0] / 2);
}

/** `wide` is half of the face, which has to be free on both sides. */
export function personBetween(
  acting: Acting,
  id: string,
  t: number,
  eye: Way,
  face: Way,
  wide: number,
) {
  const figure = acting.shot.cast[id]!;
  const { x, z, up } = acting.stand(id, t, false);
  if (acting.isLying(id, t)) return false;
  const { high, half } = faceOf(figure);
  const [dx, dz] = [face[0] - eye[0], face[2] - eye[2]];
  const long = dx * dx + dz * dz;
  const k = clamp(((x - eye[0]) * dx + (z - eye[2]) * dz) / Math.max(long, 1e-6));
  // At the face itself they stand next to it, not before it.
  if (k > 0.97) return false;
  const beside = Math.hypot(eye[0] + dx * k - x, eye[2] + dz * k - z);
  const y = mix(eye[1], face[1], k);
  return beside < half * figure.size + 0.05 + wide * k && y < up + high * figure.size && y > up;
}

/** Whether a tall thing stands in the way, seen from its own side. */
export function propBetween(prop: Prop, eye: Way, face: Way) {
  if (prop.prop === "built" ? false : PROPS[prop.prop]?.soft) return false;
  const { size, middle } = propBounds(prop);
  if (size[1] * prop.size < 1) return false;
  const turn = radians(prop.turn);
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const own = ([x, y, z]: Way): Way => {
    const [dx, dy, dz] = [
      (x - prop.at[0]) / prop.size,
      (y - prop.at[1]) / prop.size,
      (z - prop.at[2]) / prop.size,
    ];
    return [dx * cos - dz * sin - middle[0], dy - middle[1], dx * sin + dz * cos - middle[2]];
  };
  const [a, b] = [own(eye), own(face)];
  let [from, to] = [0, 0.92];
  for (let i = 0; i < 3; i++) {
    const way = b[i]! - a[i]!;
    const half = size[i]! / 2;
    if (Math.abs(way) < 1e-6) {
      if (Math.abs(a[i]!) > half) return false;
      continue;
    }
    const [one, two] = [(-half - a[i]!) / way, (half - a[i]!) / way];
    from = Math.max(from, Math.min(one, two));
    to = Math.min(to, Math.max(one, two));
    if (from > to) return false;
  }
  return true;
}

/** Where the camera is at a moment. Framing is worked out from who is in the picture, not guessed. */
export const viewAt = (acting: Acting, t: number, shape: Film["shape"]): View =>
  frame(acting, t, shape, clearView(acting, shape));

function frame(acting: Acting, t: number, shape: Film["shape"], { turn, gone }: Clear): View {
  const { shot } = acting;
  const c = shot.camera;
  const { width, height } = SHAPES[shape];
  const aspect = width / height;
  const film = 18 / c.lens;
  const fov = 2 * Math.atan(aspect < 1 ? film : film / aspect);
  const k = clamp(t / shot.seconds);
  const e = mix(k, ease(k), 0.5);
  const hand = c.shake * 0.35;
  const sway = (what: string, far: number) => wander(t * 1.15, `${shot.id}${what}`) * hand * far;
  const hit = shot.hits.reduce(
    (m, at) => Math.max(m, t >= at && t < at + 0.45 ? 1 - (t - at) / 0.45 : 0),
    0,
  );
  const jolt = Math.sin(t * 78) * hit * hit * 0.07;

  // Followed on a walk, but a wide picture lets them cross it.
  const all = subjects(acting, c.on, c.size === "wide" ? 0 : t);
  const list = all.length
    ? all
    : [{ face: [0, 1.8, 0] as Way, floor: 0, high: 3, half: 1.5, yaw: 0, isPerson: false }];
  const one = list.length === 1 ? list[0]! : undefined;
  const nearer = one?.hasSmallFace ? SMALL_FACE[c.size] : 1;
  const [needH, needW, from] = SHOWS[c.size].map((n, i) => (i < 2 ? n * nearer : n)) as Way;
  const swing = c.move === "left" ? -11 : c.move === "right" ? 11 : c.move === "around" ? 42 : 0;
  const base = one ? one.yaw : 0;
  const angle =
    base + radians(c.angle + turn + swing * c.much * (e - 0.5) * (c.move === "around" ? 1.6 : 1));
  const wished = typeof c.height === "number" ? c.height : HEIGHTS[c.height];
  const tip = one?.isFlat
    ? 48 + clamp(wished, -16, 60) * 0.5
    : Math.max(wished, list.some((s) => s.isFlat) ? 24 : -90);
  const rise = c.move === "up" ? 12 : c.move === "down" ? -12 : 0;
  const pitch = radians(clamp(tip + rise * c.much * (e - 0.5) * 2, -60, 89));
  const right: Way = [Math.cos(angle), 0, -Math.sin(angle)];
  const back: Way = [
    Math.sin(angle) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(angle) * Math.cos(pitch),
  ];

  const across = list.map((s) => s.face[0] * right[0] + s.face[2] * right[2]);
  const deep = list.map((s) => s.face[0] * Math.sin(angle) + s.face[2] * Math.cos(angle));
  const left = Math.min(...across.map((a, i) => a - list[i]!.half));
  const wide = Math.max(...across.map((a, i) => a + list[i]!.half)) - left;
  const tall = Math.max(...list.map((s) => s.high));
  const top = Math.max(...list.map((s) => s.floor + s.high));
  const low = Math.min(...list.map((s) => s.floor));
  const person = one?.isPerson ?? true;
  const needs = person
    ? Math.max(
        tall * needH,
        (one ? tall * needW : wide + tall * 0.12 + (needW - 0.5) * tall * 0.5) / aspect,
        list.length > 1 ? (top - low) * Math.min(needH, 1) : 0,
      )
    : Math.max(tall, wide / aspect) *
      { eyes: 0.6, close: 1.05, medium: 1.5, full: 1.9, wide: 3.2 }[c.size];
  const middle = across.reduce((a, b) => a + b, 0) / across.length;
  const centre = one ? middle : left + wide / 2;
  const depth = Math.max(...deep);
  const faceY = Math.max(...list.map((s) => s.face[1]));
  // Faces stand above the middle, so that there is room for words below them.
  // What room is left over goes above and below them alike.
  const drop = (0.5 - from) * (one ? needs : Math.min(needs, tall * needH));
  const lookY = person ? faceY - drop : one!.face[1];

  const near = 1 - 0.2 * Math.min(2.5, c.much);
  // Closer to one face is stronger. Closer to several would cut off the ones at the side.
  const [start, end] = one ? [1, near] : [2 - near, 1];
  const zoom =
    c.move === "push"
      ? mix(start, end, e)
      : c.move === "pull"
        ? mix(end, start, e)
        : c.move === "crash"
          ? mix(1.25, 1.25 * near * 0.8, spring(t / 0.45))
          : 1;
  const far =
    (needs / 2 / Math.tan(fov / 2)) * zoom + (one ? 0 : (depth - Math.min(...deep)) * 0.5);
  const flat = deep.reduce((a, b) => a + b, 0) / deep.length;
  let look: Way = [
    centre * right[0] + flat * Math.sin(angle),
    lookY,
    centre * right[2] + flat * Math.cos(angle),
  ];
  // While it comes closer, the face stays where it is in the picture.
  if (person) look[1] = faceY - drop * zoom;
  let eye: Way = look.map((v, i) => v + back[i]! * far) as Way;
  if (c.from) {
    eye = c.from.map((v, i) => mix(v, (c.to ?? c.from!)[i]!, e)) as Way;
    look = c.look ? (c.look.map((v, i) => mix(v, (c.lookTo ?? c.look!)[i]!, e)) as Way) : look;
  }
  if (shot.place.inside) eye[1] = Math.min(eye[1], (shot.place.room?.[1] ?? 5) - 0.25);
  eye = [
    eye[0] + sway("x", 0.12),
    Math.max(0.28, eye[1] + sway("y", 0.09)),
    eye[2] + sway("z", 0.08),
  ];
  look = [look[0] + sway("a", 0.07) + jolt, look[1] + sway("b", 0.06) + jolt * 1.3, look[2]];
  const focus = Math.hypot(...eye.map((v, i) => v - (one?.face ?? look)[i]!));
  return {
    eye,
    look,
    fov: (fov * 180) / Math.PI,
    lean: radians(c.lean) + sway("r", 0.02),
    focus,
    gone,
  };
}
