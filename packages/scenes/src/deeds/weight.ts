import type { Acting } from "../act.ts";
import { isFourLegged } from "../animals.ts";
import type { Pose } from "../pose.ts";
import { clamp, ease, mix, seeded } from "../sums.ts";
import { between } from "./limbs.ts";

/** A body has weight: it leans into a start, sits back in a stop, and steps around to turn. */

/** Still for some seconds, and then over to something else: from -1 to 1. */
export function settle(t: number, name: string) {
  const random = seeded(name);
  let now = random() * 2 - 1;
  for (let at = 0.5 + random() * 1.8; at < t; at += 1.5 + random() * 2.2) {
    // Always far enough to be seen.
    const next = now > 0 ? -0.35 - random() * 0.65 : 0.35 + random() * 0.65;
    now = mix(now, next, ease((t - at) / 0.55));
  }
  return now;
}

/** To the right in the picture, for somebody who faces the viewer. */
const aside = (pose: Pose, far: number) => {
  pose.at[0] += far * Math.cos(pose.yaw);
  pose.at[2] -= far * Math.sin(pose.yaw);
};

/** On one foot, and after a while on the other. */
export function idle(pose: Pose, t: number, name: string, stir: number, size: number) {
  stir *= 1 - going(pose);
  const side = settle(t, `${name}/foot`) * stir;
  aside(pose, side * 0.06 * size);
  pose.tilt -= side * 0.035;
  // The free leg is a little in front.
  pose.legL += Math.max(0, side) * 0.14;
  pose.legR += Math.max(0, -side) * 0.14;
  const [left, right] = [settle(t, `${name}/left`), settle(t, `${name}/right`)];
  pose.armL[2] += left * 0.12 * stir;
  pose.armR[2] += right * 0.12 * stir;
  pose.lean += settle(t, `${name}/lean`) * 0.02 * stir;
}

/** From standing to the first step. */
export const going = (pose: Pose) => clamp(pose.pace * 6);

export function stride(pose: Pose, walked: number, size: number, isAnimal: boolean) {
  const [swing, passing] = [Math.sin(walked * 2.6), Math.cos(walked * 2.6)];
  const { pace } = pose;
  const on = going(pose);
  const far = swing * (0.35 + 0.55 * pace);
  pose.legL = mix(pose.legL, far, on);
  pose.legR = mix(pose.legR, -far, on);
  pose.armL = between(pose.armL, [-0.08, -1, -far * 0.9], on);
  pose.armR = between(pose.armR, [0.08, -1, far * 0.9], on);
  // High over the standing foot, and down with a small give when the other one lands.
  pose.at[1] += passing ** 2 * 0.1 * pace * size;
  pose.squash *= 1 - 0.03 * pace * swing ** 4;
  pose.lean += 0.06 * pace;
  if (isAnimal) return;
  aside(pose, passing * 0.06 * size * on);
  pose.tilt -= passing * 0.045 * on;
  // The chest goes with the arm, and the head stays where it looks.
  pose.yaw += swing * 0.09 * on;
  pose.head[0] -= swing * 0.09 * on;
}

/** Starts, stops, and turns. */
export function heft(acting: Acting, pose: Pose, id: string, t: number) {
  const figure = acting.shot.cast[id]!;
  const { size, kind } = figure;
  const isAnimal = isFourLegged(figure);
  const at = [-0.16, 0, 0.16].map((s) => acting.stand(id, Math.max(0, t + s)));
  const [a, b, c] = at as [(typeof at)[0], (typeof at)[0], (typeof at)[0]];
  const ahead = (from: typeof a, to: typeof a) =>
    (to.x - from.x) * Math.sin(b.yaw) + (to.z - from.z) * Math.cos(b.yaw);
  const gains = t < 0.16 ? 0 : (ahead(b, c) - ahead(a, b)) / 0.16 ** 2 / size;
  pose.lean += clamp(gains * 0.02, -0.2, 0.2) * (isAnimal ? 0.3 : 1);
  const turns = Math.atan2(Math.sin(c.yaw - a.yaw), Math.cos(c.yaw - a.yaw)) / 0.32;
  const much = clamp(Math.abs(turns) / 2.5);
  pose.tilt -= clamp(turns * 0.025, -0.1, 0.1) * (isAnimal ? 0.4 : 1);
  if (!much || isAnimal || kind === "built") return;
  // Small steps on the spot.
  const step = Math.sin(b.yaw * 5.5) * (1 - going(pose));
  pose.legL += step * 0.32 * much;
  pose.legR -= step * 0.32 * much;
  pose.at[1] += (1 - Math.abs(step)) * 0.05 * much * size * (1 - going(pose));
}

/** How far the body is about to turn. The eyes know it first, then the head. */
export function turnsSoon(acting: Acting, id: string, t: number, soon: number) {
  const [now, next] = [acting.stand(id, t).yaw, acting.stand(id, t + soon).yaw];
  return Math.atan2(Math.sin(next - now), Math.cos(next - now));
}
