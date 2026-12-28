import type { Acting } from "../act.ts";
import type { View } from "../camera.ts";
import type { Way } from "../pose.ts";
import type { Film } from "../schema.ts";
import { SHAPES } from "../shapes.ts";
import { clamp, mix, radians, wander } from "../sums.ts";
import { onCourse } from "./course.ts";

/** How far away the lens is, for each size. */
const FAR = { eyes: 3, close: 3.6, medium: 4.8, full: 6.2, wide: 8.5, place: 7.4 };
/** Degrees downwards: from behind the course has to be seen, and from the front the face. */
const DOWN = { behind: 30, front: 5 };

/**
 * The camera of a course goes with the runner. `angle` is as everywhere: 0 is before the face, 180
 * behind. The runner stands in the lower half, because the story is written over their head.
 */
export function runView(acting: Acting, t: number, shape: Film["shape"]): View {
  const { camera: c, course, seconds, id } = acting.shot;
  const { x, ground, up } = onCourse(course!.name, course!.start + t);
  const { width, height } = SHAPES[shape];
  const k = clamp(t / seconds);
  const swing = c.move === "around" ? 40 : c.move === "left" ? -14 : c.move === "right" ? 14 : 5;
  const angle = radians(c.angle + swing * c.much * (k - 0.5));
  const behind = (1 - Math.cos(angle)) / 2;
  const down = radians(
    typeof c.height === "number" ? c.height : mix(DOWN.front, DOWN.behind, behind),
  );
  const nearer = c.move === "push" ? mix(1.12, 0.92, k) : c.move === "pull" ? mix(0.9, 1.15, k) : 1;
  const far = FAR[c.size] * nearer;
  // They run away from the viewer, so what is before their face is further back.
  const [sin, cos] = [Math.sin(angle), -Math.cos(angle)];
  // A jump is seen as a jump: the lens goes most of the way.
  const y = ground + 1.55 + (up - ground) * 0.65;
  const shake = c.shake * 0.05;
  const middle: Way = [x * 0.75 + wander(t * 2, `${id}x`) * shake, y, -behind * 1.6];
  const eye: Way = [
    middle[0] + sin * Math.cos(down) * far,
    y + Math.sin(down) * far + wander(t * 2, `${id}y`) * shake,
    cos * Math.cos(down) * far,
  ];
  const tall = height > width;
  const fov = tall ? 66 : 48;
  // The higher the lens looks, the lower they stand in the picture: lowest under the post at the start.
  const low = course!.start === 0 ? 0.5 : c.size === "close" ? 0.42 : 0.3;
  const lift = Math.tan(radians(fov / 2)) * far * (tall ? low : 0.1);
  const look: Way = [middle[0], middle[1] + lift, middle[2]];
  return {
    ...{ eye, look, fov, lean: radians(c.lean) + wander(t, `${id}r`) * 0.008 },
    focus: far,
    ...{ gone: [], on: c.on, size: "wide" },
  };
}
