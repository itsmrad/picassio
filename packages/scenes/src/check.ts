import * as THREE from "three";
import { Acting } from "./act.ts";
import { faceOf } from "./animals.ts";
import { propBounds, viewAt } from "./camera.ts";
import type { FilmPlan, PlannedShot } from "./plan.ts";
import type { Way } from "./pose.ts";
import { PROPS } from "./ready.ts";
import { SHAPES } from "./shapes.ts";
import { radians } from "./sums.ts";

/**
 * Finds what a viewer would call a mistake, from the numbers alone: nothing is drawn. Each finding
 * says what to change, because a model reads it.
 */
export function checkFilm({ shape, shots, sound, score, hasMusic }: FilmPlan): string[] {
  const found: string[] = [];
  for (const [i, shot] of shots.entries()) {
    const say = (what: string) => found.push(`shot ${shot.id}: ${what}`);
    const acting = new Acting(shot);
    checkFaces(shot, acting, shape, say);
    checkRoom(shot, acting, say);
    if (!movesSoon(shot, acting, shape))
      say(
        "nothing moves in the first half second. Let somebody act at 0, or the camera move more.",
      );
    if (shot.seconds > 4.5 && !shot.says.length)
      say(
        `it stands for ${shot.seconds.toFixed(1)}s and nobody speaks. Two seconds hold people better.`,
      );
    if (!Object.keys(shot.cast).length && shot.seconds > 2.2)
      say(
        `nobody is in it for ${shot.seconds.toFixed(1)}s. Put somebody in it, or make it 1 to 2 seconds.`,
      );
    if (!i && shot.seconds > 1.5 && !opensOnFace(shot, acting, shape))
      say("it is the first picture and shows no face. Begin with somebody we can look at.");
    if (shot.seconds > 7)
      say(
        `it is ${shot.seconds.toFixed(1)}s long. Cut to another size or another person in between.`,
      );
    const last = shots[i - 1];
    if (last && last.placeId === shot.placeId && sameView(last, shot, shape))
      say(
        `it looks almost like shot ${last.id} before it, so the cut is a jump. Change the size or the angle.`,
      );
  }
  if (shots.length > 3) found.push(...checkPace(shots, sound));
  if (!score && !hasMusic) found.push("There is no music. Write a score, or put music in it.");
  return found;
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

/** Where the captions lie, from the top: on a phone they stay above its buttons. */
const CAPTIONS = { tall: [0.55, 0.66], wide: [0.74, 0.87] } as const;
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

function checkFaces(
  shot: PlannedShot,
  acting: Acting,
  shape: FilmPlan["shape"],
  say: (what: string) => void,
) {
  const on = shot.camera.on;
  const names = Object.keys(shot.cast);
  const wanted =
    on === undefined
      ? names
      : names.filter((id) => on === id || (Array.isArray(on) && (on as unknown[]).includes(id)));
  const said = new Set<string>();
  const once = (key: string, what: string) => {
    if (!said.has(key)) say(what);
    said.add(key);
  };
  let seen = 0;
  for (const k of SAMPLES) {
    const t = k * shot.seconds;
    const { view, camera } = lensOf(acting, t, shape);
    for (const id of names) {
      const figure = shot.cast[id]!;
      const pose = acting.pose(id, t);
      if (pose.hidden || view.gone.includes(id)) continue;
      const face = acting.face(id, t);
      const toEye = Math.atan2(view.eye[0] - face[0], view.eye[2] - face[2]);
      const isFlat = acting.isLying(id, t);
      const [aside, over] = [
        Math.hypot(view.eye[0] - face[0], view.eye[2] - face[2]),
        view.eye[1] - face[1],
      ];
      const turned = isFlat
        ? Math.atan2(aside, over)
        : Math.abs(
            Math.atan2(
              Math.sin(toEye - pose.yaw - pose.head[0]),
              Math.cos(toEye - pose.yaw - pose.head[0]),
            ),
          );
      const half = (figure.kind === "person" ? 0.62 : faceOf(figure).half * 0.8) * figure.size;
      const middle = new THREE.Vector3(...face).project(camera);
      const edge = new THREE.Vector3(...face)
        .addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), half)
        .project(camera);
      const chin = isFlat ? [Math.sin(pose.yaw), 0, Math.cos(pose.yaw)] : [0, -1, 0];
      const mouth = new THREE.Vector3(...face)
        .addScaledVector(new THREE.Vector3(...chin), half * 0.6)
        .project(camera);
      const [top, foot] = CAPTIONS[shape === "9:16" ? "tall" : "wide"];
      const down = 0.5 - mouth.y / 2;
      const isRead = shot.says.some((l) => t >= l.at && t < l.at + l.seconds);
      const wide = Math.abs(edge.x - middle.x);
      const high = wide * camera.aspect;
      const inside = middle.z < 1 && Math.abs(middle.x) < 1 && Math.abs(middle.y) < 1;
      if (inside) seen++;
      const cut = Math.max(Math.abs(middle.x) + wide * 0.85, Math.abs(middle.y) + high * 0.7) > 1;
      if (wanted.includes(id)) {
        if (shot.camera.size === "eyes") continue;
        if (!inside)
          once(
            `out${id}`,
            `${id} is outside the picture at ${t.toFixed(1)}s. Point the camera at them, or leave them out with "only".`,
          );
        else if (cut)
          once(
            `cut${id}`,
            `the face of ${id} is cut off by the edge at ${t.toFixed(1)}s. Use a wider size, or stand them closer together.`,
          );
        else if (isRead && turned < 1.2 && down > top && down < foot && Math.abs(mouth.x) < 0.6)
          once(
            `read${id}`,
            `the captions cover the mouth of ${id} at ${t.toFixed(1)}s. Use another size, or a lower camera.`,
          );
        else if (isFlat && turned > 1.2 && shot.camera.size !== "wide")
          once(
            `flat${id}`,
            `${id} lies and looks up, and the camera is too low to see the face. Use the height "high", or let them sit.`,
          );
        else if (turned > 1.75 && wanted.length === 1)
          once(
            `back${id}`,
            `the camera sees ${id} from behind. If that is not meant, use an angle between -60 and 60.`,
          );
      } else if (inside && cut && wide > 0.12)
        once(
          `half${id}`,
          `${id} is cut in half by the edge at ${t.toFixed(1)}s. Leave them out with "only", or change the angle.`,
        );
    }
  }
  if (names.length && wanted.length && !seen) say("nobody can be seen in it.");
}

/** Where somebody stands inside a thing, a wall, or another person. */
function checkRoom(shot: PlannedShot, acting: Acting, say: (what: string) => void) {
  const said = new Set<string>();
  const names = Object.keys(shot.cast);
  const { room, inside, props } = shot.place;
  const [w, , d] = room ?? [8.4, 5, 10];
  for (const k of [0, 0.5, 1]) {
    const t = k * shot.seconds;
    const at = new Map(names.map((id) => [id, acting.stand(id, t, false)]));
    for (const id of names) {
      const { x, z } = at.get(id)!;
      const reach = faceOf(shot.cast[id]!).half * shot.cast[id]!.size * 0.7;
      const once = (key: string, what: string) => {
        if (!said.has(`${id}${key}`)) say(what);
        said.add(`${id}${key}`);
      };
      if (inside && (Math.abs(x) + reach > w / 2 || z - reach < -2.95 || z + reach > d - 3))
        once(
          "wall",
          `${id} stands in a wall. In this room x goes from ${(-w / 2 + reach).toFixed(1)} to ${(w / 2 - reach).toFixed(1)}, and z from ${(-2.95 + reach).toFixed(1)}.`,
        );
      for (const other of names) {
        if (other <= id) continue;
        const o = at.get(other)!;
        if (
          Math.hypot(o.x - x, o.z - z) <
          reach + faceOf(shot.cast[other]!).half * shot.cast[other]!.size * 0.6
        )
          once(other, `${id} and ${other} stand in each other. Put 1.6 between them.`);
      }
      for (const prop of props) {
        if (PROPS[prop.prop]?.soft || prop.prop === "door") continue;
        const { size, middle } = propBounds(prop);
        if (size[1] * prop.size < 0.5) continue;
        const turn = radians(prop.turn);
        const [dx, dz] = [x - prop.at[0], z - prop.at[2]];
        const own: Way = [
          dx * Math.cos(turn) - dz * Math.sin(turn) - middle[0] * prop.size,
          0,
          dx * Math.sin(turn) + dz * Math.cos(turn) - middle[2] * prop.size,
        ];
        if (
          Math.abs(own[0]) < (size[0] * prop.size) / 2 + reach * 0.4 &&
          Math.abs(own[2]) < (size[2] * prop.size) / 2 + reach * 0.4
        )
          once(
            prop.id ?? prop.prop,
            `${id} stands inside the ${prop.id ?? prop.prop} at ${prop.at[0]}, ${prop.at[2]}. Move one of them.`,
          );
      }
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
  const a = viewAt(new Acting(one), one.seconds, shape);
  const b = viewAt(new Acting(two), 0, shape);
  const way = (v: typeof a) => new THREE.Vector3(...v.look).sub(new THREE.Vector3(...v.eye));
  const [p, q] = [way(a), way(b)];
  const size =
    (p.length() * Math.tan(radians(a.fov / 2))) / (q.length() * Math.tan(radians(b.fov / 2)));
  const near = new THREE.Vector3(...a.look).distanceTo(new THREE.Vector3(...b.look));
  return p.angleTo(q) < 0.32 && size > 0.72 && size < 1.4 && near < 0.9;
}
