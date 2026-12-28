import type { Acting } from "./act.ts";
import { faceOf, isFourLegged } from "./animals.ts";
import { handAt } from "./deeds/limbs.ts";
import {
  areTogether,
  axes,
  contactOf,
  dot,
  FAR_DEEDS,
  fit,
  isInProp,
  project,
  propBetween,
  propBounds,
} from "./fit.ts";
import type { PlannedDeed, PlannedShot } from "./plan.ts";
import type { Pose, Way } from "./pose.ts";
import { runView } from "./run/view.ts";
import type { Camera, Figure, Film } from "./schema.ts";
import { SHAPES } from "./shapes.ts";
import { clamp, during, ease, mix, radians, spring, towards, wander } from "./sums.ts";

export { propBetween, propBounds } from "./fit.ts";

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
  /** Whom or what it shows, and how much of it. During a glimpse that is another thing. */
  on: Camera["on"];
  size: Camera["size"];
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
  /** How far a hat stands over the head. */
  hat?: number;
  id?: string;
}

/** Hats that are higher than hair, in blocks above the head, as `hats.ts` makes them. */
const HATS: Record<string, number> = { witch: 0.6, top: 0.42, chef: 0.38, crown: 0.2 };
const hatOver = (figure: Figure) =>
  figure.kind === "person" ? (HATS[figure.hat ?? "none"] ?? 0) * figure.size : 0;

/** How much of a person each size shows, in persons: height, width, and where the face is from the top. */
const SHOWS: Record<Exclude<Camera["size"], "place">, Way> = {
  eyes: [0.4, 0.5, 0.47],
  close: [0.84, 0.66, 0.37],
  medium: [1.12, 0.84, 0.36],
  full: [1.5, 0.9, 0.33],
  wide: [1.75, 1.3, 0.4],
};
/** The drawn faces are smaller, so the lens comes closer to them. */
const SMALL_FACE = { eyes: 0.6, close: 0.74, medium: 0.84, full: 1, wide: 1, place: 1 };
const HEIGHTS = { low: -16, eye: 3, high: 24, top: 68 };
/** When nobody says otherwise. Low, so that people stand before the place and not on a floor. */
const USUAL_HEIGHT = { eyes: 3, close: 3, medium: 5, full: 4, wide: 6, place: 9 };
const USUAL_LENS = { eyes: 50, close: 50, medium: 42, full: 36, wide: 32, place: 28 };
/** From below somebody looks larger with a wide lens. */
const HERO_LENS = 30;

/** How high the usual picture is, in persons: with one in it, and at most, to take others in. */
const PLACE = { least: 1.45, most: 2.1 };
/** What may not come nearer to the edge. The captions of a phone lie over the legs. */
const EDGES = { side: 0.92, top: 0.76, foot: 0.92 };
/** Where the face stands in the usual picture, from the middle up. */
const FACE_HIGH = 0.3;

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
          hat: hatOver(figure),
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

/** Where the usual view of a place comes from, so this side of a talk is the one we are on. */
const FRONT = radians(20);
/** Which side of a line that goes along `yaw` we are on: 1 is its left hand, seen from above. */
const sideOf = (yaw: number) => (Math.sin(yaw - FRONT) > 0 ? -1 : 1);

/**
 * The line that people look along when they talk, or look to a side. The camera stays on one side
 * of it, or left and right would swap at a cut.
 */
function lineOf({ shot }: Acting, one?: Subject): number | undefined {
  if (!one?.isPerson || one.isFlat || !one.id) return;
  const { facing } = shot.people[one.id] ?? {};
  const isWithSomebody = typeof facing === "string" && !!shot.cast[facing];
  // shortcut: whoever looks about at us counts as alone, until `only` keeps the name of the one left out.
  return isWithSomebody || Math.cos(one.yaw) < 0.87 ? one.yaw : undefined;
}
/** The same angle from the line, but on our side of it. */
function onOurSide(line: number | undefined, degrees: number) {
  if (line === undefined) return degrees;
  return Math.sin(radians(degrees)) * sideOf(line) < 0 ? -degrees : degrees;
}

const WITHIN_REACH = 3.4;
const JUMPS = 1;
/** Where the hands of those in the picture meet a thing, with a little room around it. */
function touched(acting: Acting, who: string[]): Way[] {
  return acting.shot.does.flatMap((deed) => {
    if (who.includes(deed.who) && deed.do === "jump") {
      // A head that jumps stays in the picture.
      const { x, z, up } = acting.stand(deed.who, deed.at, false);
      const figure = acting.shot.cast[deed.who]!;
      return [[x, up + faceOf(figure).high * figure.size + JUMPS, z]];
    }
    if (who.includes(deed.who) && deed.do === "grow") {
      // And so does one that grows.
      const { x, z, up } = acting.stand(deed.who, deed.at, false);
      const figure = acting.shot.cast[deed.who]!;
      const most = Math.max(1, deed.times ?? 1.6);
      return [[x, up + faceOf(figure).high * figure.size * most * 1.08, z]];
    }
    if (!who.includes(deed.who) || deed.to === undefined || FAR_DEEDS.includes(deed.do)) return [];
    const at = contactOf(deed);
    const spot = acting.spot(deed.to, at);
    if (!spot || at > acting.shot.seconds) return [];
    const { x, z } = acting.stand(deed.who, at, false);
    if (Math.hypot(spot[0] - x, spot[2] - z) > WITHIN_REACH) return [];
    const thing = subjects(acting, deed.to as Camera["on"], at)[0];
    const y = typeof deed.to === "string" && thing ? thing.face[1] : spot[1];
    return [-0.3, 0.3].flatMap((d): Way[] => [
      [spot[0] + d, y + d, spot[2]],
      [spot[0], y + d, spot[2] + d],
    ]);
  });
}

/** Turns to try, nearest first, when something stands between the lens and a face. */
const TURNS = [
  0, 10, -10, 20, -20, 30, -30, 40, -40, 52, -52, 65, -65, 80, -80, 100, -100, 125, -125, 150, -150,
];
/** And how much higher, when there is no free turn. */
const RISES = [0, 14, 28];
interface Clear {
  turn: number;
  rise: number;
  gone: string[];
  /** Others who fit into the usual picture. */
  others: string[];
}
const SEEN_AS_IT_IS: Clear = { turn: 0, rise: 0, gone: [], others: [] };
const cleared = new WeakMap<Acting, Map<Camera, Clear>>();

/** Shots that belong to one person. Of others there is no arm at the edge, unless they are at work together. */
const OF_ONE = ["eyes", "close", "medium"];
/** More of the height than this for one person is much floor. Then the row is seen from its side. */
const EMPTY_FROM = 1.8;

/** What it costs to swap left and right: nearly as much as a face that cannot be seen. */
const CROSSED = 0.8;

/** Whose face matters: those who speak or do something in this shot. */
const acts = ({ does, says }: PlannedShot, id: string) =>
  says.some((l) => l.who === id && !l.unseen) || does.some((d) => d.who === id);

/** The view nearest to the wished one from which the faces can be seen. The same all through a shot. */
function clearView(acting: Acting, shape: Film["shape"], camera: Camera): Clear {
  const all = cleared.get(acting) ?? new Map<Camera, Clear>();
  cleared.set(acting, all);
  const known = all.get(camera);
  if (known) return known;
  const { shot } = acting;
  const { on } = camera;
  const aspect = SHAPES[shape].width / SHAPES[shape].height;
  const main =
    typeof on === "string"
      ? [on]
      : Array.isArray(on)
        ? on.filter((n) => typeof n === "string")
        : Object.keys(shot.people);
  const whole = typeof on === "object" || on === undefined;
  const speaker = shot.says.find((l) => main.includes(l.who) && !l.unseen)?.who;
  // Most of all when hands touch.
  const touches = shot.does.flatMap((d) =>
    areTogether(shot, d.who, `${d.to}`) ? contactOf(d) : [],
  );
  const times = [
    ...[0.02, 0.5, 0.98].map((k) => k * shot.seconds),
    ...touches.filter((at) => at > 0 && at < shot.seconds),
  ];
  const isOfOne = typeof on === "string" && !!shot.cast[on] && OF_ONE.includes(camera.size);
  const pairs = shot.does.flatMap(({ who, to }) =>
    typeof to === "string" && shot.cast[to] && areTogether(shot, who, to) ? [[who, to]] : [],
  );
  let best = { ...SEEN_AS_IT_IS, cost: Number.POSITIVE_INFINITY };
  search: for (const rise of camera.from || camera.over ? [0] : RISES)
    for (const turn of camera.from || camera.over ? [0] : TURNS) {
      const others =
        camera.size === "place" ? company(acting, shape, camera, main, turn, rise) : [];
      const named = [...main, ...others];
      const gone = new Set<string>();
      const row = framed(acting, shot.seconds / 2, shape, camera, { ...SEEN_AS_IT_IS, turn, rise });
      const floor = main.length > 1 && !isOfOne ? Math.max(0, row.persons - EMPTY_FROM) : 0;
      let cost = Math.abs(turn) / 100 + rise / 40 + floor + (row.crosses ? CROSSED : 0);
      for (const t of times) {
        const view = frame(acting, t, shape, camera, { turn, rise, gone: [], others });
        const { eye } = view;
        const looms = (id: string, far: number) => {
          if (id === camera.over) return false;
          const { x, z, up } = acting.stand(id, t, false);
          const { half, y } = faceOf(shot.cast[id]!);
          const { size } = shot.cast[id]!;
          const seen = project(view, aspect, [x, up + y * size * 0.7, z]);
          const wide = (half * size * seen.size) / aspect;
          return seen.away > 0 && seen.away < far * 0.62 && Math.abs(seen.x - 0.5) < 0.45 + wide;
        };
        const cut = (id: string) => {
          const { x, z, up } = acting.stand(id, t, false);
          const { y } = faceOf(shot.cast[id]!);
          return (
            Math.abs(project(view, aspect, [x, up + y * shot.cast[id]!.size, z]).x - 0.5) > 0.5
          );
        };
        if (isOfOne)
          for (const id of Object.keys(shot.people))
            if (id !== on && id !== camera.over && cut(id) && !areTogether(shot, id, on))
              gone.add(id);
        // Of two who are at work together one face is seen.
        const isFromBehind = (id: string) => {
          const { x, z, yaw } = acting.stand(id, t);
          return Math.cos(Math.atan2(eye[0] - x, eye[2] - z) - yaw) < 0.3;
        };
        cost += pairs.filter((pair) => pair.every(isFromBehind)).length;
        if (isBehindWall(shot.place, eye)) cost += 1;
        if (shot.place.props.some((p) => isInProp(p, eye, 0.25))) cost += 1.5;
        for (const { face, id, half, isPerson, isFlat } of subjects(acting, on, t)) {
          // Somebody large in front is ugly, although it does not hide who it is.
          const away = Math.hypot(...eye.map((v, i) => v - face[i]!));
          if (isPerson)
            cost +=
              0.34 * Object.keys(shot.people).filter((n) => n !== id && looms(n, away)).length;
          for (const other of Object.keys(shot.people)) {
            if (other === id || other === camera.over) continue;
            if (!personBetween(acting, other, t, eye, face, half * 0.8)) continue;
            // One of those in the picture who hides another cannot step aside.
            cost += named.includes(other) && whole ? 1.5 : 1;
            if (!named.includes(other)) gone.add(other);
          }
          cost += shot.place.props.filter((p) => p.id !== id && propBetween(p, eye, face)).length;
          if (!id || !isPerson || isFlat || !acts(shot, id) || (speaker && id !== speaker))
            continue;
          cost += armsBefore(acting, t, { eye, gone: [...gone] }, acting.face(id, t)).length;
          // Whoever speaks or does something shows us their face.
          const { x, z, yaw } = acting.stand(id, t);
          const turned = Math.acos(Math.cos(Math.atan2(eye[0] - x, eye[2] - z) - yaw));
          cost += clamp((turned - 1) / 0.7) * 0.8;
        }
      }
      if (cost < best.cost - 0.001) best = { turn, rise, gone: [...gone], others, cost };
      if (!floor && cost < 0.99 + rise / 40) break search;
    }
  all.set(camera, best);
  return best;
}

/** Who else fits into the usual picture without making the one it is about small. */
function company(
  acting: Acting,
  shape: Film["shape"],
  camera: Camera,
  main: string[],
  turn: number,
  rise: number,
) {
  const { cast, seconds } = acting.shot;
  const [first] = main;
  if (!first || !cast[first]) return [];
  const at = acting.stand(first, 0, false);
  const near = Object.keys(cast)
    .filter((id) => !main.includes(id))
    .map((id) => ({ id, spot: acting.stand(id, 0, false) }))
    .map(({ id, spot }) => ({ id, far: Math.hypot(spot.x - at.x, spot.z - at.z) }))
    .sort((a, b) => a.far - b.far);
  const others: string[] = [];
  for (const { id } of near) {
    const more = [...others, id];
    const fits = [0, 0.5, 1].every((k) => {
      const clear = { turn, rise, gone: [], others: more };
      const { persons, aside } = framed(acting, k * seconds, shape, camera, clear);
      return persons <= PLACE.most && aside < 0.42;
    });
    if (fits) others.push(id);
  }
  return others;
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
  const { high, half, face: head, y: own } = faceOf(figure);
  const [dx, dz] = [face[0] - eye[0], face[2] - eye[2]];
  const long = dx * dx + dz * dz;
  const k = clamp(((x - eye[0]) * dx + (z - eye[2]) * dz) / Math.max(long, 1e-6));
  // At the face itself they stand next to it, not before it.
  if (k > 0.97) return false;
  const beside = Math.hypot(eye[0] + dx * k - x, eye[2] + dz * k - z);
  const y = mix(eye[1], face[1], k);
  // Past a head there is more room than past shoulders.
  const isAtHead = y > up + (own - head * 1.1) * figure.size;
  const reach = (isAtHead ? Math.min(half, head * 1.15) : half) * figure.size;
  return beside < reach + 0.05 + wide * k && y < up + high * figure.size && y > up;
}

/** Where the camera is at a moment. Framing is worked out from who is in the picture, not guessed. */
export function viewAt(acting: Acting, t: number, shape: Film["shape"]): View {
  const { camera } = acting.shot;
  if (acting.shot.course) return runView(acting, t, shape);
  const { glimpse } = camera;
  if (glimpse && t >= glimpse.at && t < glimpse.at + glimpse.for)
    return through(acting, t, shape, glimpseOf(acting));
  return through(acting, t, shape, camera);
}
const through = (acting: Acting, t: number, shape: Film["shape"], camera: Camera) =>
  camera.move === "glide" && !camera.from
    ? glide(acting, t, shape, camera)
    : frame(acting, t, shape, camera, clearView(acting, shape, camera));

const glimpses = new WeakMap<Camera, Camera>();
function glimpseOf({ shot: { camera } }: Acting): Camera {
  let made = glimpses.get(camera);
  if (!made) {
    const { on, size } = camera.glimpse!;
    made = { on, size, angle: 15, move: "still", much: 1, lean: 0, shake: camera.shake };
    glimpses.set(camera, made);
  }
  return made;
}

/** Things that hit, throw the picture for a few frames: nearer at once, and back while it trembles. */
const HARD_DEEDS = ["hit", "kick", "fall"];
export function kickAt({ hits, does }: Pick<PlannedShot, "hits" | "does">, t: number) {
  const hard = does.filter((d) => HARD_DEEDS.includes(d.do));
  const all = [
    ...hits.map((at) => ({ at, much: 1 })),
    // Somebody lies on the floor at the end of a fall, and not at its start.
    ...hard.map((d: PlannedDeed) => ({
      at: d.do === "fall" ? d.at + d.for * 0.75 : contactOf(d),
      much: 0.6,
    })),
  ];
  let [zoom, x, y, roll] = [1, 0, 0, 0];
  for (const { at, much } of all) {
    const l = t - at;
    if (l < 0 || l > 0.5) continue;
    zoom -= 0.13 * much * Math.exp(-l * 12);
    const left = much * Math.exp(-l * 9);
    x += Math.cos(l * 50) * left;
    y += Math.sin(l * 63 + 1) * left;
    roll += Math.cos(l * 41) * left;
  }
  return { zoom: Math.max(0.7, zoom), x, y, roll };
}

/** The usual size of a picture of a person, and what else has to be in it. */
function framed(
  acting: Acting,
  t: number,
  shape: Film["shape"],
  c: Camera,
  { turn, rise, others }: Clear,
) {
  const { shot } = acting;
  const { width, height } = SHAPES[shape];
  const aspect = width / height;
  const isLow = c.height === "low" || (typeof c.height === "number" && c.height < -8);
  const lens = c.lens ?? (isLow && c.size !== "eyes" ? HERO_LENS : USUAL_LENS[c.size]);
  const film = 18 / lens;
  const fov = 2 * Math.atan(aspect < 1 ? film : film / aspect);
  const k = clamp(t / shot.seconds);
  const e = mix(k, ease(k), 0.5);

  // Followed on a walk, but a wide picture lets them cross it.
  const all = subjects(acting, c.on, c.size === "wide" ? 0 : t);
  const list = all.length
    ? all
    : [{ face: [0, 1.8, 0] as Way, floor: 0, high: 3, half: 1.5, yaw: 0, isPerson: false }];
  const one = list.length === 1 ? list[0]! : undefined;
  const swing = c.move === "left" ? -11 : c.move === "right" ? 11 : c.move === "around" ? 42 : 0;
  // Nothing ever stands quite still: a little nearer, or a little further, and round.
  const creeps = c.move === "still" ? Math.min(1, c.much) * Math.min(1, shot.seconds / 3) : 0;
  const side = shot.from % 2 ? 1 : -1;
  const base = one ? one.yaw : 0;
  const line = lineOf(acting, one);
  const from = onOurSide(line, c.angle);
  const crosses =
    line !== undefined && Math.sin(radians(from + turn)) * Math.sin(radians(from)) < 0;
  const angle =
    base +
    radians(
      from +
        turn +
        swing * c.much * (e - 0.5) * (c.move === "around" ? 1.6 : 1) +
        creeps * side * 2.4 * (k - 0.5),
    );
  const wished =
    (typeof c.height === "number"
      ? c.height
      : c.height
        ? HEIGHTS[c.height]
        : USUAL_HEIGHT[c.size]) + rise;
  const tip = one?.isFlat
    ? 48 + clamp(wished, -16, 60) * 0.5
    : Math.max(wished, list.some((s) => s.isFlat) ? 24 : -90);
  const climb = c.move === "up" ? 12 : c.move === "down" ? -12 : 0;
  const pitch = radians(clamp(tip + climb * c.much * (e - 0.5) * 2, -60, 89));

  const near = 1 - 0.2 * Math.min(2.5, c.much);
  // Closer to one face is stronger. Closer to several would cut off the ones at the side.
  const [start, end] = one && c.size !== "place" ? [1, near] : [2 - near, 1];
  const zoom =
    c.move === "push"
      ? mix(start, end, e)
      : c.move === "pull"
        ? mix(end, start, e)
        : c.move === "crash"
          ? mix(1.25, 1.25 * near * 0.8, spring(t / 0.45))
          : 1 + 0.07 * creeps * (side > 0 ? 1 - k : k);

  const tall = Math.max(...list.map((s) => s.high));
  const persons = list.filter((s) => s.isPerson);
  const hands = touched(
    acting,
    persons.flatMap((s) => s.id ?? []),
  );
  const wide = 2 * Math.tan(fov / 2);
  const view = [angle, pitch, fov, aspect] as [number, number, number, number];
  const { right, back } = axes(angle, pitch);
  const around = (s: Subject, all: boolean): Way[] => {
    const sides = [-1, 1].map((n) => s.face.map((v, i) => v + right[i]! * n * s.half) as Way);
    const [x, , z] = s.face;
    return all ? [...sides, [x, s.floor + s.high + (s.hat ?? 0), z], [x, s.floor, z]] : sides;
  };

  if (c.size === "place") {
    const least = one && !one.isPerson ? Math.max(4.6, tall * 1.9) : tall * PLACE.least;
    const middle = list
      .reduce<Way>((sum, s) => sum.map((v, i) => v + s.face[i]!) as Way, [0, 0, 0])
      .map((v) => v / list.length) as Way;
    const made = fit(
      [
        ...list.flatMap((s) => around(s, true)),
        ...others.flatMap((id) => subjects(acting, id, t).flatMap((s) => around(s, false))),
        ...hands,
      ],
      view,
      EDGES,
      { point: middle, high: one && !one.isPerson ? 0.05 : FACE_HIGH, far: least / wide },
    );
    const eye = made.eye.map((v, i) => v + back[i]! * made.far * (zoom - 1)) as Way;
    const look = eye.map((v, i) => v - back[i]! * made.far * zoom) as Way;
    const off = dot(middle, right) - dot(made.eye, right);
    const aside = Math.abs(off) / (made.far * Math.tan(fov / 2) * aspect);
    return { eye, look, fov, one, e, persons: (made.far * wide) / tall, aside, crosses };
  }

  const nearer = one?.hasSmallFace ? SMALL_FACE[c.size] : 1;
  const [needH, needW, high] = SHOWS[c.size].map((n, i) => (i < 2 ? n * nearer : n)) as Way;
  const across = list.map((s) => dot(s.face, right));
  const deep = list.map((s) => s.face[0] * Math.sin(angle) + s.face[2] * Math.cos(angle));
  const left = Math.min(...across.map((a, i) => a - list[i]!.half));
  const broad = Math.max(...across.map((a, i) => a + list[i]!.half)) - left;
  const top = Math.max(...list.map((s) => s.floor + s.high + (s.hat ?? 0)));
  const low = Math.min(...list.map((s) => s.floor));
  const person = one?.isPerson ?? true;
  const bare = person
    ? Math.max(
        tall * needH,
        (one ? tall * needW : broad + tall * 0.06 + (needW - 0.5) * tall * 0.25) / aspect,
        list.length > 1 ? (top - low) * Math.min(needH, 1) : 0,
      )
    : Math.max(tall, broad / aspect) *
      { eyes: 0.6, close: 1.05, medium: 1.5, full: 1.9, wide: 3.2 }[c.size];
  const middle = across.reduce((a, b) => a + b, 0) / across.length;
  const centre = one ? middle : left + broad / 2;
  const faceY = Math.max(...list.map((s) => s.face[1]));
  // Faces stand above the middle, so that there is room for words below them.
  // What room is left over goes above and below them alike.
  const room = (one ? bare : Math.min(bare, tall * needH)) * high;
  // A hat is whole, except where only the eyes matter.
  const over = person && c.size !== "eyes" ? Math.max(0, top + tall * 0.04 - faceY - room) : 0;
  const more = one ? over : Math.max(0, over - (bare - Math.min(bare, tall * needH)) / 2);
  const needs = bare + more;
  const drop = (0.5 - high) * (one ? bare : Math.min(bare, tall * needH)) - more / 2;
  const far = (needs / wide) * zoom + (one ? 0 : (Math.max(...deep) - Math.min(...deep)) * 0.5);
  const flat = deep.reduce((a, b) => a + b, 0) / deep.length;
  // While it comes closer, the face stays where it is in the picture.
  const lookY = person ? faceY - drop * zoom : one!.face[1];
  let look: Way = [
    centre * right[0] + flat * Math.sin(angle),
    lookY,
    centre * right[2] + flat * Math.cos(angle),
  ];
  let eye = look.map((v, i) => v + back[i]! * far) as Way;
  if (hands.length && c.size !== "eyes") {
    // The face stays where it is, unless the hands need the room.
    const faces = persons.flatMap((s) => around(s, false));
    const point = one?.face ?? look;
    const made = fit([...faces, ...hands], view, EDGES, { point, high: 1 - 2 * high, far });
    eye = made.eye;
    look = eye.map((v, i) => v - back[i]! * made.far) as Way;
  }
  return { eye, look, fov, one, e, persons: needs / tall, aside: 0, crosses };
}

function frame(acting: Acting, t: number, shape: Film["shape"], c: Camera, clear: Clear): View {
  const { shot } = acting;
  const hand = c.shake * 0.35;
  const sway = (what: string, far: number) => wander(t * 1.15, `${shot.id}${what}`) * hand * far;
  const made = framed(acting, t, shape, c, clear);
  const { one, e } = made;
  let { eye, look, fov } = made;
  if (c.from) {
    eye = c.from.map((v, i) => mix(v, (c.to ?? c.from!)[i]!, e)) as Way;
    look = c.look ? (c.look.map((v, i) => mix(v, (c.lookTo ?? c.look!)[i]!, e)) as Way) : look;
  } else if (c.over && one && shot.cast[c.over] && c.over !== one.id)
    ({ eye, look, fov } = overShoulder(acting, t, c.over, one, c));
  if (shot.place.inside) eye[1] = Math.min(eye[1], (shot.place.room?.[1] ?? 5) - 0.25);
  const kick = kickAt(shot, t);
  const away = Math.hypot(...eye.map((v, i) => v - look[i]!));
  const near = away * 0.016;
  eye = [
    eye[0] + sway("x", 0.12),
    Math.max(0.28, eye[1] + sway("y", 0.09)),
    eye[2] + sway("z", 0.08),
  ];
  look = [
    look[0] + sway("a", 0.07) + kick.x * near,
    look[1] + sway("b", 0.06) + kick.y * near,
    look[2],
  ];
  const focus = Math.hypot(...eye.map((v, i) => v - (one?.face ?? look)[i]!));
  return {
    eye,
    look,
    fov: (fov * 180 * kick.zoom) / Math.PI,
    lean: radians(c.lean) + sway("r", 0.02) + kick.roll * 0.02,
    focus,
    ...{ gone: clear.gone, on: c.on, size: c.size },
  };
}

/** Behind one who listens, beside their head, on one of its sides. */
function behind(acting: Acting, t: number, near: string, face: Way, side: number): Way {
  const from = acting.face(near, t);
  const { size } = acting.shot.cast[near]!;
  const [dx, dz] = [from[0] - face[0], from[2] - face[2]];
  const long = Math.hypot(dx, dz) || 1;
  const [ux, uz] = [dx / long, dz / long];
  // Seen from the lens the listener stands beside the face, also when the two are near to each other.
  const free = faceOf(acting.shot.cast[near]!).half * size + 0.3;
  const beside = side * Math.max(1.3 * size, (free * (2.1 * size + long)) / long);
  return [
    from[0] + ux * 2.1 * size + uz * beside,
    Math.max(from[1] + 0.3 * size, face[1]),
    from[2] + uz * 2.1 * size - ux * beside,
  ];
}

/**
 * On which side of two who talk the camera stands: ours, unless something is in the way there. Both
 * directions and only the start of the shot count, so that it is the same for the answer.
 */
function sideOfTwo(acting: Acting, near: string, on: Camera["on"]) {
  const { place, cast } = acting.shot;
  const { id: far = "", face: b } = subjects(acting, on, 0)[0]!;
  const a = acting.face(near, 0);
  const ours = sideOf(Math.atan2(a[0] - b[0], a[2] - b[2]));
  const cost = (side: number) => {
    const views = [
      { eye: behind(acting, 0, near, b, side), face: b },
      ...(cast[far] ? [{ eye: behind(acting, 0, far, a, -side), face: a }] : []),
    ];
    return views.reduce(
      (sum, { eye, face }) =>
        sum +
        place.props.filter((p) => propBetween(p, eye, face) || isInProp(p, eye, 0.2)).length +
        (isBehindWall(place, eye) ? 1 : 0),
      0,
    );
  };
  return cost(ours) <= cost(-ours) ? ours : -ours;
}

/** From behind one who listens, past their head, at the face of the other. */
function overShoulder(acting: Acting, t: number, near: string, one: Subject, c: Camera) {
  const side = sideOfTwo(acting, near, c.on);
  const eye = behind(acting, t, near, one.face, side);
  const from = acting.face(near, t);
  const [dx, dz] = [from[0] - one.face[0], from[2] - one.face[2]];
  const long = Math.hypot(dx, dz) || 1;
  const away = Math.hypot(...eye.map((v, i) => v - one.face[i]!));
  const needs = one.high * (c.size === "close" || c.size === "eyes" ? 0.8 : 1.15);
  // The one who listens has the edge of the picture, and the other the rest of it.
  const aside = (side * needs * 0.06) / long;
  return {
    eye,
    look: [one.face[0] - dz * aside, one.face[1] - needs * 0.14, one.face[2] + dx * aside] as Way,
    fov: clamp(2 * Math.atan(needs / 2 / away), radians(24), radians(62)),
  };
}

const STEPS = 24;
/** Ways round what stands in the way: higher in the middle, or to a side. */
const DETOURS: [high: number, side: number][] = [
  ...([
    [0, 0],
    [1, 0],
    [0, 1.5],
    [0, -1.5],
    [2, 0],
    [1, 2.5],
    [1, -2.5],
  ] as [number, number][]),
  ...([
    [3.5, 0],
    [2, 4],
    [2, -4],
    [6, 0],
  ] as [number, number][]),
];
const detours = new WeakMap<Acting, Map<Camera, [number, number]>>();

/** Through a place from one to the next, round all that stands in the way. */
function glide(acting: Acting, t: number, shape: Film["shape"], c: Camera): View {
  const all = detours.get(acting) ?? new Map<Camera, [number, number]>();
  detours.set(acting, all);
  let detour = all.get(c);
  if (!detour) {
    const cost = (way: [number, number]) => {
      let hits = 0;
      for (let i = 0; i <= STEPS; i++) {
        const at = (i / STEPS) * acting.shot.seconds;
        if (isInTheWay(acting, along(acting, at, shape, c, way).eye, at)) hits++;
      }
      return hits;
    };
    let fewest = Number.POSITIVE_INFINITY;
    for (const way of DETOURS) {
      const hits = cost(way);
      if (hits < fewest) [detour, fewest] = [way, hits];
      if (!hits) break;
    }
    all.set(c, detour!);
  }
  return along(acting, t, shape, c, detour!);
}

/** Whether the lens would be inside a wall, a thing, or a person. */
export function isInTheWay(acting: Acting, eye: Way, t: number) {
  const { place, cast } = acting.shot;
  if (isBehindWall(place, eye) || eye[1] < 0.2) return true;
  if (place.props.some((p) => !PASSABLE.includes(p.prop) && isInProp(p, eye, 0.3))) return true;
  return Object.entries(cast).some(([id, figure]) => {
    const { x, z, up } = acting.stand(id, t, false);
    const { half, high } = faceOf(figure);
    return (
      Math.hypot(eye[0] - x, eye[2] - z) < half * figure.size + 1.1 &&
      eye[1] < up + high * figure.size + 0.3
    );
  });
}
const PASSABLE = ["rug"];

const stations = new WeakMap<Camera, Camera[]>();
function stationsOf(acting: Acting, c: Camera): Camera[] {
  let made = stations.get(c);
  if (!made) {
    const names =
      Array.isArray(c.on) && typeof c.on[0] === "string" ? (c.on as string[]) : undefined;
    const still = { ...c, move: "still" as const, much: 0 };
    made =
      names && names.length > 1
        ? // All from the front of the place, or it would swing round between two who face each other.
          names.map((on) => {
            const yaw = subjects(acting, on, 0)[0]?.yaw ?? 0;
            return { ...still, on, angle: c.angle - (yaw * 180) / Math.PI };
          })
        : // To one alone it comes from further away and from the side.
          [{ ...still, size: "wide" as const, angle: c.angle - 38, height: 24 }, still];
    stations.set(c, made);
  }
  return made;
}

function along(
  acting: Acting,
  t: number,
  shape: Film["shape"],
  c: Camera,
  [high, side]: [number, number],
): View {
  const { place, seconds } = acting.shot;
  const stops = stationsOf(acting, c);
  const views = stops.map((station) => {
    const view = frame(acting, t, shape, station, clearView(acting, shape, station));
    if (place.inside) {
      const [w, , d] = place.room ?? [8.4, 5, 10];
      // The whole way on one side of the walls, or they would come and go.
      view.eye[0] = clamp(view.eye[0], 0.4 - w / 2, w / 2 - 0.4);
      view.eye[2] = clamp(view.eye[2], -2.5, d - 3.4);
    }
    return view;
  });
  const k = clamp(t / seconds);
  // It never stops on the way, and starts and ends softly.
  const way = mix(k, ease(k), 0.75) * (views.length - 1);
  const i = Math.min(views.length - 2, Math.floor(way));
  const [a, b, between] = [views[i]!, views[i + 1]!, way - i];
  const turnOf = ({ eye, look }: View) => Math.atan2(eye[0] - look[0], eye[2] - look[2]);
  const look = a.look.map((v, n) => mix(v, b.look[n]!, between)) as Way;
  const flat = ({ eye, look: to }: View) => Math.hypot(eye[0] - to[0], eye[2] - to[2]);
  const angle = towards(turnOf(a), turnOf(b), between);
  const out = mix(flat(a), flat(b), between);
  const bend = Math.sin(Math.PI * between);
  const eye: Way = [
    look[0] + Math.sin(angle) * out + Math.cos(angle) * side * bend,
    look[1] + mix(a.eye[1] - a.look[1], b.eye[1] - b.look[1], between) + high * bend,
    look[2] + Math.cos(angle) * out - Math.sin(angle) * side * bend,
  ];
  if (place.inside) eye[1] = Math.min(eye[1], (place.room?.[1] ?? 5) - 0.25);
  const next = between < 0.5 ? a : b;
  return {
    ...next,
    eye,
    look,
    fov: mix(a.fov, b.fov, between),
    focus: mix(a.focus, b.focus, between),
    gone: [...new Set(views.flatMap((v) => v.gone))].filter(
      (id) => !stops.some((s) => s.on === id),
    ),
  };
}

/**
 * On a stage nobody talks to the wings. Whoever is seen from the side opens towards the lens,
 * because a drawn face is gone when it is seen from its side.
 */
export function posed(acting: Acting, id: string, t: number, eye: Way): Pose {
  const pose = acting.pose(id, t, eye);
  const face = acting.face(id, t);
  const isBusy = pose.pace > 0.05 || Math.abs(pose.lean) > 1;
  if (isBusy || acting.shot.cast[id]!.kind === "built") return pose;
  const to = Math.atan2(eye[0] - face[0], eye[2] - face[2]) - pose.yaw - pose.head[0];
  const seen = Math.atan2(Math.sin(to), Math.cos(to));
  const off = Math.abs(seen);
  // Seen well, or from behind on purpose: left as they are. Hands that are at work stay on their thing.
  const works = acting.of(id).reduce((most, d) => {
    if (d.to === undefined || FAR_DEEDS.includes(d.do)) return most;
    return Math.max(most, during(t, d.at - 0.3, d.for + 0.6, 0.3));
  }, 0);
  const much = ease((off - 0.7) / 0.5) * (1 - ease((off - 2) / 0.4)) * (1 - works * 0.8);
  const more = clamp((off - 0.6) * 0.75, 0, 0.85) * much * Math.sign(seen);
  const [turn, nod, lean] = pose.head;
  // The body gives half of it, so that no neck is wrung.
  return { ...pose, yaw: pose.yaw + more * 0.45, head: [turn + more * 0.55, nod, lean] };
}

/** They put something before their own face on purpose. */
const COVERS = ["cover-face", "eat", "drink", "hug", "faint", "fall", "trip", "peek", "hide"];
/** Half as thick as an arm and what it hides of a face, in blocks. */
const ARM = 0.24;

/** Whose arm is between the lens and the middle of a face. */
export function armsBefore(acting: Acting, t: number, view: Pick<View, "eye" | "gone">, face: Way) {
  const { cast, does } = acting.shot;
  const isMeant = (id: string) =>
    does.some((d) => d.who === id && COVERS.includes(d.do) && t >= d.at && t <= d.at + d.for);
  const sight = face.map((v, i) => v - view.eye[i]!) as Way;
  const long = dot(sight, sight);
  return Object.entries(cast).flatMap(([id, figure]) => {
    if (view.gone.includes(id) || figure.kind === "built" || isFourLegged(figure)) return [];
    const pose = posed(acting, id, t, view.eye);
    if (pose.hidden || isMeant(id)) return [];
    const isBefore = ([-1, 1] as const).some((side) =>
      // From the hand to above the elbow.
      [0, 0.15, 0.3, 0.45, 0.6].some((back) => {
        const point = handAt(figure, pose, side, -back);
        const own = point.map((v, i) => v - view.eye[i]!) as Way;
        const k = dot(own, sight) / long;
        const beside = Math.hypot(...own.map((v, i) => v - sight[i]! * k));
        return k > 0 && k < 0.97 && beside < ARM * figure.size;
      }),
    );
    return isBefore ? [`the arm of ${id}`] : [];
  });
}
