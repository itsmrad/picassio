import { type Acting, actingOf } from "./act.ts";
import { posed, type View, viewAt } from "./camera.ts";
import { dot } from "./fit.ts";
import type { PlannedShot } from "./plan.ts";
import type { Way } from "./pose.ts";
import type { Camera, Film } from "./schema.ts";
import { radians } from "./sums.ts";
import { tried } from "./tried.ts";

/** Below both of these a cut looks like a mistake: the picture only jumps a little. */
const TURNED = radians(28);
const RESIZED = 1.45;

/** Whether one view after the other would show the same thing, as large, from the same side. */
export function isAlike(a: View, b: View): boolean {
  const way = ({ eye, look }: View) => {
    const d = look.map((v, i) => v - eye[i]!) as Way;
    const long = Math.hypot(...d);
    return d.map((v) => v / long) as Way;
  };
  const high = ({ focus, fov }: View) => 2 * focus * Math.tan(radians(fov) / 2);
  const [one, two] = [high(a), high(b)];
  const moved = Math.hypot(...a.look.map((v, i) => v - b.look[i]!));
  return (
    Math.acos(Math.min(1, dot(way(a), way(b)))) < TURNED &&
    Math.max(one / two, two / one) < RESIZED &&
    moved < 0.3 * Math.min(one, two)
  );
}

/** What to change first: the side, a little more each time, and then how much is seen. */
const SIDES = [32, -32, 45, -45, 60, -60];
const OTHER_SIZE: Record<Camera["size"], Camera["size"][]> = {
  eyes: ["medium"],
  close: ["place", "full"],
  medium: ["close", "place"],
  full: ["medium", "close"],
  wide: ["full", "place"],
  place: ["medium", "close"],
};

/** No two shots after each other in one place have the same size and angle. The second gives way. */
export function varied(
  shots: PlannedShot[],
  shape: Film["shape"],
  say: (problem: string) => void,
): PlannedShot[] {
  const made: PlannedShot[] = [];
  for (const shot of shots) {
    const last = made.at(-1);
    const isNext = last?.placeId === shot.placeId;
    made.push(isNext ? tried(shot, say, () => unlike(last, shot, shape, say), shot) : shot);
  }
  return made;
}

function unlike(
  last: PlannedShot,
  shot: PlannedShot,
  shape: Film["shape"],
  say: (problem: string) => void,
): PlannedShot {
  const { camera } = shot;
  const before = tried(last, say, () => viewAt(actingOf(last), last.seconds, shape), undefined);
  if (!before) return shot;
  const acting = actingOf(shot);
  if (camera.from || !isAlike(before, viewAt(acting, 0, shape))) return shot;
  const tries: Partial<Camera>[] = [
    ...(camera.over ? [] : SIDES.map((by) => ({ angle: camera.angle + by }))),
    ...OTHER_SIZE[camera.size].map((size) => ({ size })),
  ];
  for (const change of tries) {
    const next = { ...camera, ...change };
    const view = viewAt(acting, 0, shape, next);
    if (!isAlike(before, view) && showsFace(acting, view)) return { ...shot, camera: next };
  }
  return shot;
}

/** Whether the one it is about is still seen from the front, or there is nobody it is about. */
function showsFace(acting: Acting, { on, eye }: View) {
  if (typeof on !== "string" || !acting.shot.cast[on]) return true;
  const [x, , z] = acting.face(on, 0);
  const { yaw, head } = posed(acting, on, 0, eye);
  return Math.cos(Math.atan2(eye[0] - x, eye[2] - z) - yaw - head[0]) > 0.35;
}
