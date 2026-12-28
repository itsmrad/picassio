import type { Acting } from "../act.ts";
import { ANIMAL_SHAPES, isFourLegged } from "../animals.ts";
import type { PlannedDeed } from "../plan.ts";
import type { Pose } from "../pose.ts";
import { clamp, during, ease, mix } from "../sums.ts";
import { goesUp } from "./aims.ts";
import { bonesOf } from "./limbs.ts";
import { arms, headTo } from "./moves.ts";
import { contactsOf } from "./table.ts";

/** Deeds that the whole body does. Some of them last until somebody stands up again. */

/** 1 while somebody stays as a deed has left them, and less as they get up or go away. */
export function staysAfter(acting: Acting, d: PlannedDeed, t: number) {
  for (const e of acting.of(d.who)) {
    if (e === d || e.at < d.at + d.for * 0.6) continue;
    const from = acting.stepsFrom(e);
    // Before the first step to a thing they are on their feet. Whoever peeks after hiding stays low.
    if (from !== undefined && !(d.do === "hide" && e.do === "peek"))
      return 1 - ease((t - Math.max(d.at + d.for, from - 0.5)) / 0.5);
    if (UPRIGHT.includes(e.do)) return 1 - ease((t - e.at) / Math.min(0.6, e.for));
  }
  return 1;
}
const UPRIGHT = [
  "stand",
  "walk",
  "run",
  "jump",
  "climb",
  "sneak",
  "carry",
  "push",
  "pull",
  "throw",
];

const face = (pose: Pose, k: number, to: Partial<Pose["face"]>) => {
  for (const [key, v] of Object.entries(to) as [keyof Pose["face"], number][])
    pose.face[key] = mix(pose.face[key] ?? 0, v, k);
};

export function wholeBody(acting: Acting, pose: Pose, d: PlannedDeed, t: number) {
  const figure = acting.shot.cast[d.who]!;
  const { size } = figure;
  const isAnimal = isFourLegged(figure);
  const contacts = contactsOf(d, isAnimal);
  const c = contacts[0]!;
  const l = t - d.at;
  const end = d.at + d.for;
  if (l < 0) return;
  switch (d.do) {
    case "hug": {
      if (t > end) return;
      const k = ease(l / (c - d.at)) * (1 - ease((t - end + 0.3) / 0.3));
      if (!isAnimal && typeof d.to === "string" && acting.shot.cast[d.to]?.kind === "animal") {
        // On one knee, as low as the neck of an animal.
        pose.at[1] -= 0.6 * k * size;
        pose.legL = mix(pose.legL, 1.15, k);
        pose.legR = mix(pose.legR, -1.15, k);
      }
      embrace(pose, k, 1);
      return;
    }
    case "climb": {
      if (t > end) return;
      const on = during(t, d.at, d.for, 0.18);
      const pull = Math.sin(((t - c) / 0.9) * Math.PI * 2);
      const top = goesUp(acting, d);
      if (isAnimal) {
        pose.bend = (pose.bend ?? 0) - 0.75 * on;
        pose.paws = [(1.1 + 0.4 * pull) * on, (1.1 - 0.4 * pull) * on];
        return;
      }
      // One hand and the other leg by turns.
      const over = ease((t - d.at - d.for * 0.62) / (d.for * 0.25));
      pose.lean += on * (0.12 + 0.35 * over * (1 - ease((t - end + 0.25) / 0.25)));
      // The hands are on its edge as soon as they get there, and stay there while the body comes up.
      const edge = ((top?.[1] ?? 9) - pose.at[1]) / size - bonesOf(figure).shoulder;
      const grip = ease((0.95 - edge) / 0.4);
      const hold = (step: number) => mix(0.75 + 0.3 * step, clamp(edge, -0.95, 0.95) * 1.1, grip);
      arms(pose, on, [0.12, hold(pull), 0.62], [-0.12, hold(-pull), 0.62]);
      pose.legL = mix(pose.legL, mix(0.65 - 0.6 * pull, 1.35, grip * (1 - over)), on);
      pose.legR = mix(pose.legR, mix(0.65 + 0.6 * pull, -0.15, grip), on);
      face(pose, on, { worry: -0.4 });
      return;
    }
    case "hide": {
      // Down at once, still for a moment, and then the eyes come up.
      const down = ease((t - d.at - d.for * 0.35) / (d.for * 0.4)) * staysAfter(acting, d, t);
      const looks = ease((t - end) / 0.5) * (0.6 + 0.4 * Math.sin((t - end) * 1.7));
      if (isAnimal) {
        const { legs } = ANIMAL_SHAPES[figure.animal];
        pose.at[1] -= legs * 0.75 * down * size;
        pose.paws = [1.3 * down, 1.3 * down];
        pose.head[1] += 0.3 * down * (1 - looks);
        return;
      }
      pose.at[1] -= 0.76 * down * size;
      pose.legL = mix(pose.legL, -1.4, down);
      pose.legR = mix(pose.legR, -1.4, down);
      pose.bend = (pose.bend ?? 0) + down * mix(0.95, 0.2, looks);
      pose.lean *= 1 - down;
      headTo(pose, down, 0, mix(0.35, -0.1, looks));
      arms(pose, down, [0.15, -1, 0.25], [-0.15, -1, 0.25]);
      face(pose, down, { open: 1, worry: 0.8, lift: 0.4 });
      return;
    }
    case "peek": {
      // Only the head and a hand come past the edge, twice.
      const out = during(t, d.at + d.for * 0.18, d.for * 0.68, 0.28);
      const side = peekSide(acting, d);
      pose.at[0] += side * 0.95 * out * size;
      pose.tilt -= side * 0.34 * out;
      pose.head[2] += side * 0.12 * out;
      pose.head[1] += 0.05 * out;
      pose.eyes = [side * 0.4 * out, 0];
      face(pose, out, { open: 1, lift: 0.5, pupil: 0.85 });
      return;
    }
    case "trip": {
      const [caught, down] = [d.at + d.for * 0.3, c];
      const stays = staysAfter(acting, d, t);
      const fall = clamp((t - caught) / (down - caught)) ** 1.8;
      const flat =
        (t < down ? fall : 1 - 0.06 * Math.sin(clamp((t - down) / 0.22) * Math.PI)) * stays;
      if (t < caught) {
        // Two unsuspecting steps.
        const step = Math.sin((l / (caught - d.at)) * Math.PI);
        pose.legL = 0.55 * step;
        pose.legR = -0.55 * step;
        return;
      }
      if (isAnimal) {
        pose.bend = 0.5 * flat;
        pose.paws = [1.45 * flat, 1.45 * flat];
        pose.head[1] += 0.4 * flat;
        face(pose, flat, { open: 0.1, worry: 0.8, smile: -0.6 });
        return;
      }
      const flail = Math.sin((t - caught) * 26) * 0.35 * (1 - clamp((t - down) / 0.05));
      pose.lean = mix(pose.lean, Math.PI / 2, flat);
      pose.at[1] += 0.3 * flat * size;
      pose.legR = -0.7 * during(t, caught, down - caught + 0.05, 0.12);
      arms(
        pose,
        ease((t - caught) / 0.12) * stays,
        [-0.35, 0.7 + flail, 0.75],
        [0.35, 0.7 - flail, 0.75],
      );
      headTo(pose, flat, 0.35, -0.15);
      face(
        pose,
        ease((t - caught) / 0.1) * stays,
        t < down
          ? { open: 1, lift: 0.9, talk: 0.8 }
          : { open: 0.12, worry: 0.8, smile: -0.7, talk: 0 },
      );
      return;
    }
    case "faint": {
      const stays = staysAfter(acting, d, t);
      const sway = ease(l / (d.for * 0.3)) * (1 - ease((t - d.at - d.for * 0.42) / 0.2));
      const knees =
        ease((t - d.at - d.for * 0.34) / (d.for * 0.2)) * (1 - ease((t - c + 0.1) / 0.15));
      const fall = clamp((t - d.at - d.for * 0.42) / (c - d.at - d.for * 0.42)) ** 2;
      const flat = (t < c ? fall : 1 - 0.05 * Math.sin(clamp((t - c) / 0.25) * Math.PI)) * stays;
      pose.tilt += 0.14 * Math.sin(l * 7) * sway;
      face(pose, ease(l / 0.4) * stays, {
        open: 0.02,
        worry: 0.6,
        smile: 0,
        lift: 0.3,
        talk: 0.15,
      });
      if (isAnimal) {
        // On its side, all legs away from it.
        pose.tilt = mix(pose.tilt, Math.PI / 2, flat);
        pose.at[1] += (ANIMAL_SHAPES[figure.animal].wide / 2) * flat * size;
        pose.head[2] *= 1 - flat;
        return;
      }
      // The back of a hand goes to the forehead, and then all strength is gone.
      arms(pose, sway, null, [-0.55, 0.75, 0.6]);
      pose.head[1] -= 0.3 * sway;
      pose.legL = mix(pose.legL, 0.5, knees);
      pose.legR = mix(pose.legR, 0.3, knees);
      pose.at[1] -= 0.14 * knees * size;
      pose.lean = mix(pose.lean, -Math.PI / 2, flat);
      pose.at[1] += 0.34 * flat * size;
      arms(pose, flat, [-0.9, -0.45, 0.05], [0.9, -0.1, 0.05]);
      headTo(pose, flat, 0.4, 0);
      return;
    }
    case "sneak": {
      const on = during(t, d.at, d.for, 0.25);
      if (t > end) return;
      if (isAnimal) {
        pose.at[1] -= 0.12 * on * size;
        pose.head[1] += 0.25 * on;
        return;
      }
      // Knees high, toes first, hands like paws, and a look over the shoulder.
      const { walked } = acting.stand(d.who, t);
      const wave = Math.sin(walked * 3.3);
      // Each foot waits in the air. A leg that trails behind would be a run.
      const step = Math.sign(wave) * Math.sqrt(Math.abs(wave));
      pose.legL = mix(pose.legL, step > 0 ? 1.2 * step : 0.08 * step, on);
      pose.legR = mix(pose.legR, step < 0 ? -1.2 * step : -0.08 * step, on);
      pose.bend = (pose.bend ?? 0) + 0.42 * on;
      pose.at[1] += (0.12 * Math.abs(step) - 0.08) * on * size;
      pose.tilt += 0.09 * step * on;
      arms(pose, on, [0.2, -0.2 + 0.25 * step, 0.9], [-0.2, -0.2 - 0.25 * step, 0.9]);
      // Hush: a finger on the lips.
      const hush = during(t, d.at + d.for * 0.2, d.for * 0.36, 0.2);
      arms(pose, hush, null, [-0.72, 0.2, 0.66]);
      const looksBack = during(t, d.at + d.for * 0.62, d.for * 0.3, 0.25);
      headTo(pose, on, 0.95 * looksBack, -0.5);
      face(pose, on, { open: 0.75, worry: -0.2, lift: 0.3 });
      return;
    }
  }
}

/** Both arms around somebody, and the cheek on their shoulder. */
export function embrace(pose: Pose, k: number, side: 1 | -1) {
  const high = side > 0 ? 0.12 : -0.12;
  arms(pose, k, [0.5, high, 0.85], [-0.5, high, 0.85]);
  pose.lean += 0.12 * k;
  pose.tilt += Math.sin(pose.t * 2.6) * 0.035 * k;
  pose.head[2] += 0.2 * k;
  pose.head[1] += 0.16 * k;
  face(pose, k, { open: 0.06, smile: 0.9, worry: 0.2 });
}

/** On which side of a thing the head comes out: the one nearer to the middle of the picture. */
export function peekSide(acting: Acting, d: PlannedDeed): 1 | -1 {
  const at = typeof d.to === "string" ? acting.spot(d.to, 0) : undefined;
  return (at?.[0] ?? 0) > 0.3 ? -1 : 1;
}

/** How high somebody has climbed, and how far they are over the edge. */
export function climbed(d: PlannedDeed, t: number) {
  const k = clamp((t - d.at) / d.for);
  // Pull by pull, and not like a lift.
  const pulls = contactsOf(d).reduce(
    (sum, c, _, all) => sum + ease((t - c + 0.1) / 0.32) / all.length,
    0,
  );
  return { up: pulls, over: ease((k - 0.6) / 0.34) };
}
