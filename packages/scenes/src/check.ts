import * as THREE from "three";
import { type Acting, actingOf } from "./act.ts";
import { faceOf } from "./animals.ts";
import { personBetween, propBetween, propBounds, type View, viewAt } from "./camera.ts";
import { thingOf } from "./deeds/table.ts";
import { isWith, letteringOf } from "./effects/room.ts";
import { areTogether, FAR_DEEDS, project } from "./fit.ts";
import { type FilmPlan, FPS, type PlannedDeed, type PlannedShot } from "./plan.ts";
import type { Way } from "./pose.ts";
import { PROPS } from "./ready.ts";
import { seenOf } from "./seen.ts";
import { SHAPES } from "./shapes.ts";
import { radians } from "./sums.ts";
import { checkTold } from "./told.ts";
import { tried } from "./tried.ts";

/** What is wrong with a film. It is not filmed while it has faults. The rest may be on purpose. */
export interface Found {
  faults: string[];
  flaws: string[];
}
type Say = (what: string) => void;

/**
 * Finds what a viewer would call a mistake, from the numbers alone: nothing is drawn. Each finding
 * says what to change, because a model reads it.
 */
export function checkFilm({ shape, shots, sound, score, hasMusic }: FilmPlan): Found {
  const [faults, found]: string[][] = [[], []];
  const broken = new Set<PlannedShot>();
  const checkShot = (shot: PlannedShot, i: number) => {
    const say = (what: string) => found!.push(`shot ${shot.id}: ${what}`);
    const refuse = (what: string) => faults!.push(`shot ${shot.id}: ${what}`);
    const acting = actingOf(shot);
    checkFaces(shot, acting, shape, refuse, say);
    // What the camera itself finds, unless the faces told it already.
    const { wrong, isHidden, before, who } = seenOf(shot, shape);
    const isTold = faults!.some(
      (one) => one.startsWith(`shot ${shot.id}:`) && one.includes(" hides "),
    );
    if (isHidden && !isTold)
      refuse(
        `${before.join(" and ")} hides the face of ${who}. Move one of them, lower the arm, or look from another angle.`,
      );
    for (const one of isHidden ? wrong.slice(1) : wrong) say(one);
    checkRoom(shot, acting, refuse);
    checkLife(shot, acting, shape, refuse);
    if (i > 0 && i === shots.length - 1 && !endsOnFace(shot, acting, shape))
      refuse(
        "it is the last picture, and no face in it is close enough to read. Come closer to whoever it is about, with the size medium or close.",
      );
    if (!movesSoon(shot, acting, shape))
      say(
        "nothing moves in the first half second. Let somebody act at 0, or the camera move more.",
      );
    if (shot.seconds > 4.5 && !shot.says.length)
      say(
        `it stands for ${shot.seconds.toFixed(1)}s and nobody speaks. Two seconds hold people better.`,
      );
    if (!i && shot.seconds > 1.5 && !opensOnFace(shot, acting, shape))
      refuse("it is the first picture and shows no face. Begin with somebody we can look at.");
    if (shot.seconds > 7)
      say(
        `it is ${shot.seconds.toFixed(1)}s long. Cut to another size or another person in between.`,
      );
    const last = shots[i - 1];
    if (last && last.placeId === shot.placeId && !broken.has(last) && sameView(last, shot, shape))
      say(
        `it looks almost like shot ${last.id} before it, so the cut is a jump. Change the size or the angle.`,
      );
  };
  for (const [i, shot] of shots.entries()) {
    const refuse = (what: string) => {
      faults!.push(what);
      broken.add(shot);
    };
    tried(shot, refuse, () => checkShot(shot, i), undefined);
  }
  found!.push(...checkTold({ shots, sound }));
  if (shots.length > 3) found!.push(...checkPace(shots, sound));
  if (!score && !hasMusic) found!.push("There is no music. Write a score, or put music in it.");
  return { faults: faults!, flaws: found! };
}

function checkPace(shots: PlannedShot[], { lines, noises }: FilmPlan["sound"]): string[] {
  const found: string[] = [];
  const say = (is: boolean, what: string) => is && found.push(what);
  const pushes = shots.filter((s) => s.camera.move === "push").length;
  say(
    pushes > Math.max(2, shots.length / 3),
    `${pushes} of ${shots.length} shots push in. Keep that for the few where somebody understands something, and let the others be still, pan, or show a detail.`,
  );
  const lengths = shots.map((s) => s.seconds);
  const usual = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const spread =
    Math.sqrt(lengths.reduce((a, l) => a + (l - usual) ** 2, 0) / lengths.length) / usual;
  say(
    spread < 0.2,
    `All shots are about ${usual.toFixed(1)}s long, which feels like a clock. Make some half as long, and hold one.`,
  );
  say(
    usual > 4.5,
    `Shots are ${usual.toFixed(1)}s long on average. Cut more often: 2 to 4 seconds.`,
  );
  const sizes = new Set(shots.map((s) => s.camera.size));
  say(
    shots.length > 5 && sizes.size < 3,
    `All shots are ${[...sizes].join(" or ")}. Use at least three sizes.`,
  );
  for (let i = 3; i < shots.length; i++) {
    const last = shots.slice(i - 3, i + 1);
    if (last.every((s) => s.camera.size === last[0]!.camera.size))
      say(true, `From shot ${last[0]!.id} on, four shots have the size ${last[0]!.camera.size}.`);
  }
  const first = Math.min(...lines.map((l) => l.from), ...noises.map((n) => n.from));
  say(
    first > 0.6,
    `Nothing is heard until ${Number.isFinite(first) ? `${first.toFixed(1)}s` : "the end"}. Let somebody speak or something happen at once.`,
  );
  return found;
}

/**
 * The heights at which captions can stand, from the top, the usual one first. Each shot has the one that
 * hides the least of its faces. On a phone they stay clear of its buttons.
 */
export const CAPTIONS = { tall: [0.605, 0.5, 0.2, 0.32], wide: [0.805, 0.14] };
/** From the middle of two lines to their edge. */
const CAPTION_HALF = { tall: 0.055, wide: 0.065 };
const SAMPLES = [0.03, 0.3, 0.6, 0.97];

function lensOf(acting: Acting, t: number, shape: FilmPlan["shape"]) {
  const { width, height } = SHAPES[shape];
  const view = viewAt(acting, t, shape);
  const camera = new THREE.PerspectiveCamera(view.fov, width / height, 0.05, 200);
  camera.position.set(...view.eye);
  camera.up.set(Math.sin(view.lean), Math.cos(view.lean), 0);
  camera.lookAt(...view.look);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return { view, camera };
}

/** Of the height of the picture. A smaller face is a dot on a phone, and one below the second tells no feeling. */
const SMALLEST_FACE = 0.035;
export const READABLE_FACE = 0.075;
/** How much of a face may lie under the captions: the chin, but not the mouth. */
const COVERED = { flaw: 0.2, fault: 0.4 };

interface Box {
  x: number;
  y: number;
  wide: number;
  high: number;
}

export interface Seen {
  id: string;
  /** Why we cannot see the face well, and what to do about it. */
  fault?: { kind: "out" | "cut" | "small" | "hidden" | "flat" | "back"; text: string };
  /** Of the height of the picture. */
  high: number;
  /** How much of the face captions would lie over at each of their heights, while they are there. */
  covered: number[];
  /** The middle and the size, as parts of the picture, from its top left. */
  box: Box;
  /** Cut in half by the edge, near and large. */
  isHalf: boolean;
}

/** What a viewer sees of the face of each one there at a moment. */
export function facesAt(
  shot: PlannedShot,
  acting: Acting,
  shape: FilmPlan["shape"],
  t: number,
): Seen[] {
  const { view, camera } = lensOf(acting, t, shape);
  const at = `at ${t.toFixed(1)}s`;
  return Object.entries(shot.cast).flatMap(([id, figure]): Seen[] => {
    const pose = acting.pose(id, t);
    if (pose.hidden || view.gone.includes(id)) return [];
    const face = acting.face(id, t);
    const isFlat = acting.isLying(id, t);
    const [dx, dy, dz] = view.eye.map((v, i) => v - face[i]!) as Way;
    const way = Math.atan2(dx, dz) - pose.yaw - pose.head[0];
    const turned = isFlat
      ? Math.atan2(Math.hypot(dx, dz), dy)
      : Math.abs(Math.atan2(Math.sin(way), Math.cos(way)));
    const half = faceOf(figure).face * figure.size;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const onPicture = (at: Way, far: number) => {
      const middle = new THREE.Vector3(...at).project(camera);
      const edge = new THREE.Vector3(...at).addScaledVector(right, far).project(camera);
      return { middle, wide: Math.abs(edge.x - middle.x) };
    };
    const { middle, wide } = onPicture(face, half);
    const format = shape === "9:16" ? "tall" : "wide";
    const isSaid = shot.says.some((l) => t >= l.at && t < l.at + l.seconds);
    const high = wide * camera.aspect;
    const isOut = middle.z > 1 || Math.abs(middle.x) > 1 || Math.abs(middle.y) > 1;
    const isCut =
      Math.max(Math.abs(middle.x) + wide * 0.85, Math.abs(middle.y) + high * 0.7) > 1 &&
      shot.camera.size !== "eyes";
    // Both from the top of the picture, as the captions are.
    const real = acting.faceNow(id, t);
    const now = onPicture(real.at, half * real.size);
    const box = {
      ...{ x: 0.5 + now.middle.x / 2, y: 0.5 - now.middle.y / 2 },
      ...{ wide: now.wide, high: now.wide * camera.aspect },
    };
    const chin = box.y + box.high / 2;
    const hider = isOut ? undefined : hiddenBy(acting, id, t, view, half);
    const fault = (): Seen["fault"] => {
      if (isOut)
        return {
          kind: "out",
          text: `${id} is outside the picture ${at}. Point the camera at them, or leave them out with "only".`,
        };
      if (isCut)
        return {
          kind: "cut",
          text: `the face of ${id} is cut off by the edge ${at}. Use a wider size, or stand them closer together.`,
        };
      if (hider)
        return {
          kind: "hidden",
          text: `${hider} hides the face of ${id} ${at}. Move one of them, or look from another angle.`,
        };
      if (high < SMALLEST_FACE)
        return {
          kind: "small",
          text: `the face of ${id} is too small to see ${at}. Put the camera "on" them, or use a closer size.`,
        };
      if (isFlat && turned > 1.2 && shot.camera.size !== "wide")
        return {
          kind: "flat",
          text: `${id} lies and looks up, and the camera is too low to see the face. Use the height "high", or let them sit.`,
        };
      if (turned > (isFaced(acting, id, t) ? SIDE_OF_A_PAIR : 1.75))
        return {
          kind: "back",
          text: `the camera sees ${id} from behind ${at}. Use an angle between -60 and 60, or let them turn.`,
        };
      return undefined;
    };
    return [
      {
        id,
        fault: fault(),
        high,
        covered: CAPTIONS[format].map((y) => {
          const [top, foot] = [y - CAPTION_HALF[format], y + CAPTION_HALF[format]];
          const isUnder = isSaid && turned < 1.4 && Math.abs(now.middle.x) - wide < 0.6;
          return isUnder
            ? Math.max(0, Math.min(foot, chin) - Math.max(top, chin - box.high)) / box.high
            : 0;
        }),
        box,
        isHalf: !isOut && isCut && wide > 0.12,
      },
    ];
  });
}

/** The first of these boxes that hides no face at these times of the film, or the one that hides least. */
export function clearOfFaces<B extends Box>(
  { shape, shots }: FilmPlan,
  times: number[],
  boxes: B[],
  /** How much less another one has to hide to be taken. */
  gain = 0.001,
) {
  const faces = times.flatMap((time) => {
    const shot = shots.findLast((one) => one.from / FPS <= time);
    if (!shot) return [];
    const acting = actingOf(shot);
    const t = time - shot.from / FPS;
    const written = letteringOf(acting, shape).filter(({ effect }) =>
      isWith(effect, { at: t, for: 0.01 }),
    );
    return [
      ...thingsAt(shot, acting, shape, t),
      ...facesAt(shot, acting, shape, t).filter(
        ({ fault }) => !["out", "back", "hidden"].includes(fault?.kind ?? ""),
      ),
      ...written,
    ];
  });
  const shared = (a: number, long: number, b: number, other: number) =>
    Math.max(0, Math.min(a + long / 2, b + other / 2) - Math.max(a - long / 2, b - other / 2));
  const hides = ({ x, y, wide, high }: Box) =>
    faces.reduce(
      (sum, { box }) => sum + shared(x, wide, box.x, box.wide) * shared(y, high, box.y, box.high),
      0,
    );
  return boxes.reduce((best, box) => (hides(box) < hides(best) - gain ? box : best));
}

/** Larger than this, of the width, words can lie on a thing and it is still seen. */
const SMALL_THING = 0.45;
/** Where the things are that somebody uses in this shot. The joke often rests on them. */
function thingsAt(shot: PlannedShot, acting: Acting, shape: FilmPlan["shape"], t: number) {
  const used = new Set(
    shot.does
      .filter((d) => !FAR_DEEDS.includes(d.do) && t > d.at - 0.3 && t < d.at + d.for + 0.3)
      .flatMap((d) => [thingOf(d), d.to]),
  );
  return shot.place.props.flatMap((prop) => {
    if (!prop.id || !used.has(prop.id)) return [];
    const { at, size: now } = acting.prop(prop.id, t);
    const { size, middle } = propBounds(prop);
    const seen = project(viewAt(acting, t, shape), SHAPES[shape].width / SHAPES[shape].height, [
      at[0],
      at[1] + middle[1] * now,
      at[2],
    ]);
    const high = size[1] * now * seen.size;
    const wide =
      (Math.max(size[0], size[2]) * now * seen.size * SHAPES[shape].height) / SHAPES[shape].width;
    if (seen.away <= 0 || wide > SMALL_THING) return [];
    return [{ box: { x: seen.x, y: seen.y, wide, high } }];
  });
}

/** Two who talk to each other are seen from the side, and from a little behind one of them. */
const SIDE_OF_A_PAIR = 2.1;
const isFaced = (acting: Acting, id: string, t: number) =>
  Object.keys(acting.shot.cast).some(
    (other) => other !== id && looksAt(acting, id, other, t) && looksAt(acting, other, id, t),
  );
function looksAt(acting: Acting, id: string, other: string, t: number) {
  const [from, to] = [acting.stand(id, t), acting.stand(other, t)];
  const way = Math.atan2(to.x - from.x, to.z - from.z) - acting.pose(id, t).yaw;
  return Math.abs(Math.atan2(Math.sin(way), Math.cos(way))) < 0.5;
}

/** Who or what stands between the lens and a face. Whoever steps out of the shot does not count. */
function hiddenBy(acting: Acting, id: string, t: number, view: View, half: number) {
  const { people, place } = acting.shot;
  const face = acting.face(id, t);
  const person = Object.keys(people).find(
    (other) =>
      other !== id &&
      !view.gone.includes(other) &&
      acting.shot.cast[other] &&
      personBetween(acting, other, t, view.eye, face, half * 0.3),
  );
  if (person) return person;
  const prop = place.props.find((one) => {
    if (one.id && acting.prop(one.id, t).open > 0.4) return false;
    return propBetween(one, view.eye, face);
  });
  return prop && `the ${prop.id ?? prop.prop}`;
}

function checkFaces(
  shot: PlannedShot,
  acting: Acting,
  shape: FilmPlan["shape"],
  refuse: Say,
  say: Say,
) {
  const { on } = shot.camera;
  const names = Object.keys(shot.cast);
  if (!names.length) return;
  const main = typeof on === "string" && shot.cast[on] ? on : undefined;
  const wanted =
    on === undefined
      ? names
      : Array.isArray(on)
        ? names.filter((id) => on.includes(id as never))
        : [];
  const moments = SAMPLES.map((k) => facesAt(shot, acting, shape, k * shot.seconds));
  const of = (seen: Seen[], id: string) => seen.find((one) => one.id === id);

  // While somebody speaks we see them, or the one whom the picture is about.
  const told = new Set<string>();
  for (const { who, at, seconds, unseen } of shot.says) {
    if (unseen || !shot.cast[who] || at >= shot.seconds || at + seconds <= 0) continue;
    const middle = (Math.max(0, at) + Math.min(shot.seconds, at + seconds)) / 2;
    const seen = facesAt(shot, acting, shape, middle);
    const speaker = of(seen, who);
    const listener = main && main !== who ? of(seen, main) : undefined;
    if ((speaker && !speaker.fault) || (listener && !listener.fault) || told.has(who)) continue;
    told.add(who);
    const why = speaker?.fault?.text ?? `${who} is not there ${middle.toFixed(1)}s in.`;
    refuse(
      `${who} speaks and cannot be seen: ${why} If that is meant, give the line "unseen": true.`,
    );
  }
  if (main && !told.has(main)) {
    const all = moments.flatMap((seen) => of(seen, main) ?? []);
    const bad = all.flatMap(({ fault }) => fault ?? []);
    const first = bad.find(({ kind }) => kind !== "back");
    // Somebody may walk out of a picture, or turn away. Most of the time we see them.
    if (first && bad.length >= Math.max(2, all.length / 2)) refuse(first.text);
    else if (bad[0]) say(bad[0].text);
  }
  const said = new Set<string>();
  const inPicture = moments.flat().filter(({ fault }) => fault?.kind !== "out");
  const most = (height: number) => Math.max(0, ...inPicture.map((one) => one.covered[height]!));
  const heights = CAPTIONS[shape === "9:16" ? "tall" : "wide"].map((_, i) => i);
  const free = heights.reduce((best, one) => (most(one) < most(best) ? one : best));
  for (const seen of moments)
    for (const { id, fault, covered: all, isHalf } of seen) {
      const covered = all[free]!;
      const once = (kind: string, text: string, isFault = false) => {
        const key = `${id} ${kind} ${isFault}`;
        if (!said.has(key)) (isFault ? refuse : say)(text);
        said.add(key);
      };
      if (wanted.includes(id) && fault) once(fault.kind, fault.text);
      if (fault?.kind !== "out" && covered > COVERED.flaw)
        once(
          "read",
          `the captions have no place where they do not lie over the face of ${id}. Put the camera "on" them alone, use another size, or let nobody speak in this shot.`,
          covered > COVERED.fault,
        );
      if (isHalf && !wanted.includes(id) && id !== main)
        once(
          "half",
          `${id} is cut in half by the edge. Leave them out with "only", or change the angle.`,
        );
    }
  const isSomebodySeen = moments.some((seen) => seen.some(({ fault }) => fault?.kind !== "out"));
  if (!main && on === undefined && !isSomebodySeen) refuse("nobody can be seen in it.");
}

/** Too small to carry a picture in which nobody is. */
const SMALL = ["blink", "stare", "shiver", "nod", "look", "shake", "try-handle", "glow"];
/** Longest time in which nothing moves, in seconds, and longest for a picture of things. */
const STILL = 2;
const THINGS = 2.2;
/** Of its distance, how far the camera goes in a second when we notice that it moves. */
const MOVING = 0.04;

/** A picture that stands still, or in which nobody is, for longer than people wait. */
function checkLife(shot: PlannedShot, acting: Acting, shape: FilmPlan["shape"], refuse: Say) {
  const isThere = (who: string) =>
    !!shot.cast[who] || shot.place.props.some((prop) => prop.id === who);
  const deeds = shot.does.filter((d) => isThere(d.who));
  const isSmall = (d: PlannedDeed) =>
    SMALL.includes(d.do) || (d.do === "open" && (d.times ?? 1) < 0.3);
  const isSeen = SAMPLES.some((k) =>
    facesAt(shot, acting, shape, k * shot.seconds).some(({ fault }) => fault?.kind !== "out"),
  );
  if (!isSeen && shot.seconds > THINGS && deeds.every(isSmall)) {
    refuse(
      `nobody is in the picture for ${shot.seconds.toFixed(1)}s, and little moves. Make it 1 to 2 seconds, show who hears or sees it, or let something large happen, such as a door that opens.`,
    );
    return;
  }
  const step = 0.1;
  const lively = (t: number) =>
    deeds.some((d) => !["blink", "stare"].includes(d.do) && t >= d.at && t <= d.at + d.for + 0.3) ||
    shot.says.some((l) => !l.unseen && shot.cast[l.who] && t >= l.at && t <= l.at + l.seconds) ||
    cameraSpeed(acting, t, step, shape) > MOVING;
  let from = 0;
  for (let t = 0; t <= shot.seconds + 0.001; t += step) {
    if (lively(t)) from = t;
    else if (t - from >= STILL - 0.001) {
      refuse(
        `nothing moves from ${from.toFixed(1)}s on for ${STILL} seconds. Let somebody act or feel something there, move the camera more, or make the shot shorter.`,
      );
      return;
    }
  }
}

/** How far the camera goes in a second, compared with how far away it looks. */
function cameraSpeed(acting: Acting, t: number, step: number, shape: FilmPlan["shape"]) {
  const [a, b] = [viewAt(acting, t, shape), viewAt(acting, t + step, shape)];
  const apart = (one: Way, two: Way) => Math.hypot(...one.map((v, i) => v - two[i]!));
  return (apart(a.eye, b.eye) + apart(a.look, b.look)) / apart(a.eye, a.look) / step;
}

function endsOnFace(shot: PlannedShot, acting: Acting, shape: FilmPlan["shape"]) {
  return [0.5, 0.9].some((k) =>
    facesAt(shot, acting, shape, k * shot.seconds).some(
      ({ fault, high }) => !fault && high >= READABLE_FACE,
    ),
  );
}

/** Where somebody stands inside a thing, a wall, or another person, or in the air. */
function checkRoom(shot: PlannedShot, acting: Acting, refuse: Say) {
  const said = new Set<string>();
  const names = Object.keys(shot.cast).filter((id) => !shot.people[id]?.hidden);
  const { room, inside, props } = shot.place;
  const [w, , d] = room ?? [8.4, 5, 10];
  for (const k of [0, 0.5, 1]) {
    const t = k * shot.seconds;
    const at = new Map(names.map((id) => [id, acting.stand(id, t, false)]));
    for (const id of names) {
      const { x, z, up } = at.get(id)!;
      const figure = shot.cast[id]!;
      const reach = faceOf(figure).half * figure.size * 0.7;
      const high = faceOf(figure).high * figure.size;
      const once = (key: string, what: string) => {
        if (!said.has(`${id}${key}`)) refuse(what);
        said.add(`${id}${key}`);
      };
      if (inside && (Math.abs(x) + reach > w / 2 || z - reach < -2.95 || z + reach > d - 3))
        once(
          "wall",
          `${id} stands in a wall. In this room x goes from ${(-w / 2 + reach).toFixed(1)} to ${(w / 2 - reach).toFixed(1)}, and z from ${(-2.95 + reach).toFixed(1)}.`,
        );
      for (const other of names) {
        if (other <= id || areTogether(shot, id, other)) continue;
        const o = at.get(other)!;
        const their = shot.cast[other]!;
        // One may sit on the shoulders of another, or on their bed.
        if (Math.abs(o.up - up) > 0.6 * Math.min(high, faceOf(their).high * their.size)) continue;
        if (Math.hypot(o.x - x, o.z - z) < reach + faceOf(their).half * their.size * 0.6)
          once(other, `${id} and ${other} stand in each other. Put 1.6 between them.`);
      }
      let isHeld = up < 0.12 || figure.kind === "built";
      // Whoever works at a table may lean over its edge.
      const uses = shot.does.filter((d) => d.who === id).flatMap((d) => [d.to, thingOf(d)]);
      for (const prop of props) {
        const { size, middle } = propBounds(prop);
        const s = prop.size;
        const turn = radians(prop.turn);
        const [dx, dz] = [x - prop.at[0], z - prop.at[2]];
        const own = [
          dx * Math.cos(turn) - dz * Math.sin(turn) - middle[0] * s,
          dx * Math.sin(turn) + dz * Math.cos(turn) - middle[2] * s,
        ].map(Math.abs) as [number, number];
        const isOver = (more: number) =>
          own[0] < (size[0] * s) / 2 + more && own[1] < (size[2] * s) / 2 + more;
        const foot = prop.at[1] + (middle[1] - size[1] / 2) * s;
        const top = foot + size[1] * s;
        if (isOver(reach) && top > up - 0.35) isHeld = true;
        if (PROPS[prop.prop]?.soft || prop.prop === "door" || size[1] * s < 0.5) continue;
        if (
          up > top - 0.35 ||
          foot > up + high * 0.9 ||
          !isOver(prop.id && uses.includes(prop.id) ? -0.2 : reach * 0.4)
        )
          continue;
        once(
          prop.id ?? prop.prop,
          `${id} stands inside the ${prop.id ?? prop.prop} at ${prop.at[0]}, ${prop.at[2]}. Move one of them.`,
        );
      }
      if (!isHeld)
        once(
          "air",
          `${id} hangs in the air at ${up}. Leave "up" out, or put them where something carries them.`,
        );
    }
  }
}

function opensOnFace(shot: PlannedShot, acting: Acting, shape: FilmPlan["shape"]) {
  const t = Math.min(0.5, shot.seconds / 2);
  const { view, camera } = lensOf(acting, t, shape);
  return Object.keys(shot.cast).some((id) => {
    if (view.gone.includes(id) || acting.pose(id, t).hidden) return false;
    const face = acting.face(id, t);
    const { x, y, z } = new THREE.Vector3(...face).project(camera);
    if (z > 1 || Math.abs(x) > 1 || Math.abs(y) > 1) return false;
    if (acting.isLying(id, t)) return view.eye[1] - face[1] > 0.5;
    const { yaw } = acting.stand(id, t);
    const [dx, dz] = [view.eye[0] - face[0], view.eye[2] - face[2]];
    return Math.sin(yaw) * dx + Math.cos(yaw) * dz > 0;
  });
}

/** Whether anything in the picture is somewhere else after half a second. */
function movesSoon(shot: PlannedShot, acting: Acting, shape: FilmPlan["shape"]) {
  if (shot.says.some((l) => l.at < 0.4 && l.at + l.seconds > 0) || shot.hits.some((at) => at < 0.5))
    return true;
  if (shot.does.some((d) => d.at < 0.45)) return true;
  const [a, b] = [0, Math.min(0.5, shot.seconds)].map((t) => viewAt(acting, t, shape));
  const far = Math.hypot(...a!.eye.map((v, i) => v - a!.look[i]!));
  const moved =
    Math.hypot(...a!.eye.map((v, i) => v - b!.eye[i]!)) +
    Math.hypot(...a!.look.map((v, i) => v - b!.look[i]!));
  return moved / far > 0.008;
}

function sameView(one: PlannedShot, two: PlannedShot, shape: FilmPlan["shape"]) {
  const a = viewAt(actingOf(one), one.seconds, shape);
  const b = viewAt(actingOf(two), 0, shape);
  const way = (v: typeof a) => new THREE.Vector3(...v.look).sub(new THREE.Vector3(...v.eye));
  const [p, q] = [way(a), way(b)];
  const size =
    (p.length() * Math.tan(radians(a.fov / 2))) / (q.length() * Math.tan(radians(b.fov / 2)));
  const near = new THREE.Vector3(...a.look).distanceTo(new THREE.Vector3(...b.look));
  return p.angleTo(q) < 0.32 && size > 0.72 && size < 1.4 && near < 0.9;
}
