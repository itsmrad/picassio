import { isFourLegged } from "../animals.ts";
import type { PlannedShot } from "../plan.ts";
import type { Pose, Way } from "../pose.ts";
import type { Standing } from "../schema.ts";
import { clamp, ease, hashOf, mix, radians, seeded } from "../sums.ts";

/**
 * A course without an end, on which somebody runs while a story is told. Everything follows from its
 * name and the time of the film: each second has one obstacle. The runner stays in the middle of the
 * world and the course comes towards them, so that light, sky, and lens never have to travel.
 */

/** Blocks a second. */
export const SPEED = 8.4;
/** Seconds from one obstacle to the next. Two beats of music at 120. */
export const BEAT = 1;
/** So that the first jump is in the first second of the film, and each one lands on a beat. */
const FIRST = 0.38;
const AIR = 0.62;
const HIGH_AIR = 0.95;

export const OBSTACLES = ["gap", "beam", "hurdle", "slide", "hammer", "bounce"] as const;
export type Obstacle = (typeof OBSTACLES)[number];
/** In these the ground goes on, and nobody changes lane. */
const ON_ONE_LEVEL: Obstacle[] = ["hurdle", "slide", "hammer"];
export const isLevel = (kind: Obstacle) => ON_ONE_LEVEL.includes(kind);

const chance = (name: string, i: number, what: string) => seeded(`${name}/${i}/${what}`)();

export function obstacleAt(name: string, i: number): Obstacle {
  const place = ((i % 6) + 6) % 6;
  const one = chance(name, i, "kind");
  // Head over heels every twelve seconds. More often, the face is upside down in every other shot.
  if (place === 4) return i % 12 === 4 || i % 12 === -8 ? "bounce" : "beam";
  if (place === 2) return one < 0.5 ? "slide" : "hammer";
  if (place === 5) return one < 0.5 ? "beam" : "gap";
  return one < 0.4 ? "gap" : one < 0.7 ? "hurdle" : "beam";
}

const LEVELS = [0, 0.9, 1.8];
const LANES = [-1.3, 0, 1.3];
/** How high the ground is after an obstacle, and in which lane it goes on. */
export function groundAt(name: string, i: number): { up: number; x: number } {
  if (isLevel(obstacleAt(name, i))) return groundAt(name, i - 1);
  const pick = (all: number[], what: string) =>
    all[Math.floor(chance(name, i, what) * all.length)]!;
  return { up: pick(LEVELS, "up"), x: pick(LANES, "x") };
}

/** Where along the course an obstacle begins, and where the feet are on the ground again after it. */
export const startOf = (i: number) => (FIRST + i * BEAT) * SPEED;
export const airOf = (kind: Obstacle) => (kind === "bounce" ? HIGH_AIR : AIR);

export interface OnCourse {
  x: number;
  /** Of the feet. */
  up: number;
  /** Of the ground, softly from one level to the next. A camera follows this. */
  ground: number;
  kind: Obstacle;
  /** The number of the obstacle, and how far they are through it: 1 is over. */
  i: number;
  k: number;
}
/** Somebody who runs, at a time of the film. */
export function onCourse(name: string, time: number): OnCourse {
  const i = Math.floor((time - FIRST) / BEAT);
  const kind = obstacleAt(name, i);
  const k = clamp((time - FIRST - i * BEAT) / airOf(kind));
  const [from, to] = [groundAt(name, i - 1), groundAt(name, i)];
  const high = kind === "bounce" ? 3 : kind === "slide" || kind === "hammer" ? 0 : 1.35;
  return {
    ...{ kind, i, k },
    x: mix(from.x, to.x, ease(k)),
    up: mix(from.up, to.up, k) + high * 4 * k * (1 - k),
    ground: mix(from.up, to.up, ease(k)),
  };
}

export interface Course {
  /** Seconds of the film at which the shot begins. */
  start: number;
  name: string;
  runner: string;
}
/** Whoever is given a way to face stands beside the course. All others run on it. */
export const isRunning = ({ facing }: Standing = {}) => facing === undefined;
/** Those who stand beside the course stand on a block of their own, a little higher than it. */
export const BLOCK_UP = 0.3;

/** Where somebody is in a shot on a course: `at` is how far beside the runner and how far ahead. */
export function standsOn(shot: PlannedShot, id: string, t: number) {
  const { start, name, runner } = shot.course!;
  const own = shot.people[id] ?? {};
  const [beside, ahead] = own.at ?? [0, 0];
  const time = start + t;
  if (isRunning(own)) {
    const { x, up } = onCourse(name, time + ahead / SPEED);
    return {
      ...{ x: x + beside, z: -ahead, up, yaw: Math.PI },
      ...{ pace: 1, walked: (time * SPEED + ahead) * LONG_STEPS },
    };
  }
  const z = -ahead + t * SPEED;
  const { up } = groundAt(name, Math.floor((start + ahead / SPEED - FIRST) / BEAT));
  const to = onCourse(name, time);
  const yaw =
    typeof own.facing === "number"
      ? radians(own.facing)
      : own.facing === "away"
        ? Math.PI
        : // To the runner, who comes nearer and is gone.
          Math.atan2((shot.people[runner] ? to.x : 0) - beside, -z);
  return { x: beside, z, up: up + BLOCK_UP, yaw, pace: 0, walked: 0 };
}
/** So fast, steps are longer than those of somebody who runs through a room. */
const LONG_STEPS = 0.68;

/** What the obstacles do to the body of somebody who runs. */
export function overObstacles(shot: PlannedShot, pose: Pose, id: string, t: number) {
  const own = shot.people[id];
  if (!isRunning(own)) return;
  const { start, name } = shot.course!;
  const { kind, i, k } = onCourse(name, start + t + (own?.at?.[1] ?? 0) / SPEED);
  const figure = shot.cast[id]!;
  const inAir = Math.sin(Math.PI * k);
  if (kind === "hammer" || k >= 1) {
    // Down with a small give after each landing.
    const after = (start + t - FIRST - i * BEAT - airOf(kind)) / 0.2;
    if (kind !== "hammer" && kind !== "slide" && after >= 0 && after < 1)
      pose.squash *= 1 - 0.12 * Math.sin(Math.PI * after);
    return;
  }
  const isAnimal = isFourLegged(figure);
  if (kind === "slide") {
    const down = ease(k * 5) * ease((1 - k) * 5);
    if (isAnimal) {
      pose.squash *= 1 - 0.3 * down;
      return;
    }
    pose.lean = mix(pose.lean, -1.02, down);
    pose.legL = mix(pose.legL, 0.25, down);
    pose.legR = mix(pose.legR, 0.75, down);
    towardsArms(pose, down, [-0.8, -0.5, -0.5], [0.7, 0.6, 0.2]);
    return;
  }
  const side = i % 2 ? 1 : -1;
  pose.legL = mix(pose.legL, 0.95 * side, inAir);
  pose.legR = mix(pose.legR, -0.95 * side, inAir);
  towardsArms(pose, inAir, [-0.75, 0.55, 0.3], [0.75, 0.55, 0.3]);
  if (kind !== "bounce" || figure.kind === "built") return;
  // Head over heels, round the middle of the body and not round the feet.
  const turn = 2 * Math.PI * ease((k - 0.12) / 0.76);
  const middle = (isAnimal ? 0.8 : 1.5) * figure.size;
  pose.lean += turn;
  pose.at[1] += middle * (1 - Math.cos(turn));
  pose.at[0] -= Math.sin(pose.yaw) * middle * Math.sin(turn);
  pose.at[2] -= Math.cos(pose.yaw) * middle * Math.sin(turn);
  pose.legL = mix(pose.legL, 1.2, inAir);
  pose.legR = mix(pose.legR, 1.2, inAir);
}
function towardsArms(pose: Pose, k: number, left: Way, right: Way) {
  pose.armL = pose.armL.map((v, i) => mix(v, left[i]!, k)) as Way;
  pose.armR = pose.armR.map((v, i) => mix(v, right[i]!, k)) as Way;
}

/** Which obstacles can be seen in a shot at a time of the film. */
export function inSight(time: number, back = 3, ahead = 10): number[] {
  const now = Math.floor((time - FIRST) / BEAT);
  return Array.from({ length: back + ahead + 1 }, (_, n) => now - back + n);
}

export interface Platform {
  from: number;
  to: number;
  x: number;
  up: number;
  wide: number;
}
/** The ground after an obstacle, to where the next one begins. Lengths along the course. */
export function platformOf(name: string, i: number): Platform {
  const [kind, next] = [obstacleAt(name, i), obstacleAt(name, i + 1)];
  const { up, x } = groundAt(name, i);
  return {
    ...{ up, x },
    from: startOf(i) + (isLevel(kind) ? 0 : airOf(kind) * SPEED - 0.9),
    to: startOf(i + 1) + (isLevel(next) ? 0 : 0.7),
    wide: kind === "beam" ? 1.7 : 4.4,
  };
}

/** A colour that goes on round the rainbow, so that no two parts of the course look alike. */
export const hueOf = (name: string, i: number) => ((hashOf(name) % 360) + i * 17) % 360;
