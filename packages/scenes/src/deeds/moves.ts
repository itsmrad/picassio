import type { Acting } from "../act.ts";
import { ANIMAL_SHAPES, faceOf, isFourLegged } from "../animals.ts";
import type { PlannedDeed } from "../plan.ts";
import type { Pose, Way } from "../pose.ts";
import type { Figure } from "../schema.ts";
import { clamp, during, ease, mix } from "../sums.ts";
import { aim, sheetAt, wallOf } from "./aims.ts";
import { embrace, wholeBody } from "./body.ts";
import { digAt, shovelAt, strokeAt } from "./dig.ts";
import { add, beside, between, far, handAt, reachFor, seenBy, swung } from "./limbs.ts";
import { contactsOf, isHandDeed, thingOf } from "./table.ts";
import { gripOf, isLarge, sizeOf } from "./things.ts";

/** What a body does in each deed: it gets ready, is there at the contact, and comes back. */

export const arms = (pose: Pose, k: number, left: Way | null, right: Way | null) => {
  if (left) pose.armL = swung(pose.armL, left, clamp(k), -1);
  if (right) pose.armR = swung(pose.armR, right, clamp(k), 1);
};

/** From nothing to all of it at the contact, a short hold, and back. */
function there(t: number, d: PlannedDeed, c: number, hold = 0.12) {
  const from = d.at + (c - d.at) * 0.3;
  const back = Math.min(0.5, d.at + d.for - c - hold);
  return ease((t - from) / (c - from)) * (1 - ease((t - c - hold) / Math.max(0.2, back)));
}
/** The small move the other way that comes before. */
const windUp = (t: number, d: PlannedDeed, c: number) =>
  Math.sin(clamp((t - d.at) / ((c - d.at) * 0.5)) * Math.PI);

/** Puts hands, or a mouth, on points of the world. At `k` 1 they are exactly there. */
export function touch(
  pose: Pose,
  figure: Figure,
  k: number,
  { left, right }: { left?: Way; right?: Way },
) {
  if (k <= 0) return;
  const { size } = figure;
  const own = (point?: Way) => {
    const [x, y, z] = point ? seenBy(pose.at, pose.yaw, point) : [0, 0, 0];
    return point && ([x / size, y / size, z / size] as Way);
  };
  const [l, r] = [own(left), own(right)];
  const isSeated = Math.min(pose.legL, pose.legR) > 1.2;
  const reach = reachFor(figure, { ...(l && { left: l }), ...(r && { right: r }) }, isSeated);
  for (const key of ["lean", "tilt"] as const) pose[key] *= 1 - k;
  pose.squash = mix(pose.squash, 1, k);
  pose.bend = mix(pose.bend ?? 0, reach.bend, k);
  if (isFourLegged(figure)) {
    pose.head = [pose.head[0] * (1 - k), mix(pose.head[1], reach.nod, k), pose.head[2] * (1 - k)];
    standOnPaws(pose, figure, k);
    return;
  }
  // Who bends still looks ahead, and shows a face.
  pose.head[1] -= 0.6 * reach.bend * k;
  const kneel = reach.kneel * k;
  if (kneel) {
    pose.legL = mix(pose.legL, reach.kneel, k);
    pose.legR = mix(pose.legR, -reach.kneel, k);
    pose.at[1] -= 0.98 * (1 - Math.cos(kneel)) * size;
  }
  arms(pose, k, l ? reach.left : null, r ? reach.right : null);
}

/** Front legs stay on the ground when the chest goes down. */
function standOnPaws(pose: Pose, figure: Extract<Figure, { kind: "animal" }>, k: number) {
  const { legs, long } = ANIMAL_SHAPES[figure.animal];
  const low = legs - long * 0.85 * Math.sin(Math.max(0, pose.bend ?? 0));
  const out = Math.acos(clamp(low / legs, 0.2, 1));
  if (out > 0.02) pose.paws = [out * k, out * k];
}

export const headTo = (pose: Pose, k: number, turn: number, nod: number) => {
  pose.head[0] = mix(pose.head[0], turn, k);
  pose.head[1] = mix(pose.head[1], nod, k);
};

/** Everything that somebody does with their hands at a moment, on top of how they stand. */
export function handDeeds(acting: Acting, pose: Pose, id: string, t: number) {
  carrying(acting, pose, id, t);
  for (const d of acting.of(id)) {
    if (t < d.at || !isHandDeed(d)) continue;
    if (t <= d.at + d.for) doing(acting, pose, id, d, t);
    wholeBody(acting, pose, d, t);
  }
  for (const d of acting.shot.does)
    if (d.to === id && d.who !== id && acting.shot.cast[d.who] && isHandDeed(d))
      beingDone(acting, pose, id, d, t);
}

/** Arms that hold something are up, and take their time to get there. */
function carrying(acting: Acting, pose: Pose, id: string, t: number) {
  const figure = acting.shot.cast[id]!;
  const one = acting.things.held(id, t);
  if (!one || figure.kind !== "person") return;
  const since = acting.things.since(id, t);
  const k = since > 0 ? ease((t - since) / 0.35) : 1;
  if (isLarge(one.prop)) {
    // Both arms around it, and the body leans back against the weight.
    const half = clamp(sizeOf(one.prop).wide / 2 / figure.size, 0.2, 1);
    const inward = (half - 0.79) * 0.9;
    arms(pose, k, [-inward, -0.38, 0.88], [inward, -0.38, 0.88]);
    pose.lean -= 0.1 * k;
    return;
  }
  const isSeated = acting.shot.people[id]?.pose === "sit";
  arms(pose, k, null, isSeated ? [0.05, -0.35, 0.9] : HOLDS);
}
const HOLDS: Way = [0.1, -0.5, 0.82];

function doing(acting: Acting, pose: Pose, id: string, d: PlannedDeed, t: number) {
  const figure = acting.shot.cast[id]!;
  const isAnimal = isFourLegged(figure);
  const contacts = contactsOf(d, isAnimal);
  const c = contacts[0]!;
  const whom = typeof d.to === "string" && acting.shot.cast[d.to] ? d.to : undefined;
  const wind = windUp(t, d, c);
  switch (d.do) {
    case "bury":
    case "dig":
      return digging(acting, pose, d, t);
    case "pick-up":
    case "take":
    case "carry":
    case "put-down": {
      if (whom) {
        const point = meeting(acting, d, c);
        pose.lean -= 0.1 * wind;
        touch(pose, figure, there(t, d, c, 0.05), { right: point });
        if (d.do !== "take" || isAnimal) return;
        // One pull, and it is on their own chest.
        const own = ease((t - c - 0.05) / 0.25) * (1 - ease((t - d.at - d.for + 0.3) / 0.3));
        pose.lean -= 0.24 * during(t, c, 0.5, 0.12);
        return arms(pose, own, [0.5, -0.3, 0.8], [-0.35, -0.3, 0.85]);
      }
      const held = acting.things.held(id, d.do === "put-down" ? c - 0.01 : c + 0.01);
      // Nobody reaches for what they have already.
      if (!held || (d.do !== "put-down" && acting.things.held(id, c - 0.01) === held)) return;
      const at = d.do === "put-down" ? aim(acting, d, c) : acting.things.where(held, c - 0.01).at;
      const grip = add(at, [0, gripOf(held.prop), 0]);
      pose.lean -= 0.12 * wind;
      const k = there(t, d, c);
      if (isLarge(held.prop) && !isAnimal) {
        const half = clamp(sizeOf(held.prop).wide / 2, 0.2, 1);
        const yaw = pose.yaw;
        const [left, right] = [-half, half].map((x) =>
          add(grip, beside([0, 0, 0], yaw, [x, 0, 0])),
        );
        return touch(pose, figure, k, { left: left!, right: right! });
      }
      return touch(pose, figure, k, { right: grip });
    }
    case "give": {
      const point = meeting(acting, d, c);
      pose.lean -= 0.08 * wind;
      const held = acting.things.held(id, c - 0.01);
      const k = there(t, d, c, 0.2);
      const both = held && isLarge(held.prop) && !isAnimal;
      return touch(pose, figure, k, both ? sidesOf(pose, point, held.prop) : { right: point });
    }
    case "throw": {
      // Far back over the shoulder, and then the whole body goes with it.
      const back = ease((t - d.at) / ((c - d.at) * 0.7)) * (1 - ease((t - c + 0.13) / 0.13));
      const after = ease((t - c + 0.13) / 0.16) * (1 - ease((t - c - 0.2) / 0.3));
      if (isAnimal) {
        pose.head[1] += 0.55 * back - 0.75 * after;
        pose.bend = (pose.bend ?? 0) + 0.12 * back - 0.16 * after;
        return;
      }
      pose.lean += -0.32 * back + 0.42 * after;
      pose.legL = mix(pose.legL, 0.55 * back - 0.1 * after, back + after);
      pose.legR = mix(pose.legR, -0.3 * back - 0.5 * after, back + after);
      arms(pose, back, [-0.25, 0.15, 0.95], [0.35, 0.75, -0.75]);
      arms(pose, after, [-0.3, -0.8, -0.4], [-0.1, -0.15, 1]);
      pose.yaw -= 0.35 * back - 0.25 * after;
      return;
    }
    case "catch": {
      const k = there(t, d, c, 0.1);
      const give = ease((t - c) / 0.1) * (1 - ease((t - c - 0.1) / 0.3));
      arms(pose, k * (1 - give * 0.5), [0.42, 0.05, 0.9], [-0.2, 0.02, 0.95]);
      pose.lean += -0.16 * give + 0.08 * (k - give);
      pose.squash *= 1 - 0.07 * give;
      return;
    }
    case "pour": {
      const goal = aim(acting, d, c);
      const held = acting.things.held(id, t);
      const k =
        ease((t - d.at) / (c - d.at)) * (1 - ease((t - d.at - d.for * 0.85) / (d.for * 0.15)));
      // The spout is over the cup, and the hand before it.
      const over = beside(goal, pose.yaw, [0, 0.8, held ? -0.42 : -0.1]);
      return touch(pose, figure, k, { right: over });
    }
    case "write":
    case "type": {
      const on = during(t, d.at, d.for, Math.min(0.4, c - d.at));
      const sheet = sheetAt(acting, d);
      const { size } = figure;
      if (d.do === "type") {
        // Fingers of both hands by turns, faster than one can count.
        const tap = (shift: number) => 0.1 * Math.max(0, Math.sin((t - c) * 17.4 + shift));
        const key = (side: number, shift: number) =>
          beside(sheet.at, pose.yaw, [
            (side * 0.2 + 0.07 * Math.sin(t * 5 + shift)) * size,
            0.14 + tap(shift),
            -0.12,
          ]);
        return touch(pose, figure, on, { left: key(-1, 0), right: key(1, Math.PI) });
      }
      const { x, y } = penAt(contacts, t);
      const tip = add(
        sheet.at,
        add(
          [sheet.right[0] * x, sheet.right[1] * x, sheet.right[2] * x],
          [sheet.up[0] * y, sheet.up[1] * y, sheet.up[2] * y],
        ),
      );
      const right = add(tip, beside([0, 0, 0], pose.yaw, [0.08, 0.34, -0.12]));
      return touch(pose, figure, on, { right });
    }
    case "eat":
    case "drink":
      return eating(acting, pose, id, d, t, contacts);
    case "push":
    case "pull": {
      const on =
        ease((t - d.at) / (c - d.at)) * (1 - ease((t - d.at - d.for * 0.9) / (d.for * 0.1)));
      const strain = ease((t - c) / 0.15) * (1 - ease((t - d.at - d.for * 0.88) / 0.2));
      const sign = d.do === "push" ? 1 : -1;
      if (isAnimal) {
        pose.head[1] += 0.5 * on * (sign > 0 ? 1 : 0.4);
        pose.bend = (pose.bend ?? 0) + 0.16 * on;
        return;
      }
      const pulled = d.do === "pull" && !whom && thingOf(d);
      const one = pulled ? acting.things.all.get(pulled) : undefined;
      if (one && acting.things.held(id, t) !== one) {
        // The hands stay on its upper edge, and the weight hangs back from it.
        const { at } = acting.things.where(one, t);
        const { wide, deep } = sizeOf(one.prop);
        const high = Math.min(sizeOf(one.prop).high, 1.45 * figure.size);
        const [left, right] = [-0.4, 0.4].map((x) =>
          add(at, beside([0, high, 0], pose.yaw, [x * figure.size, 0, 0])),
        );
        const near = (p: Way) => add(p, beside([0, 0, 0], pose.yaw, [0, 0, -(wide + deep) / 4]));
        pose.legL = mix(pose.legL, 0.45, on);
        pose.legR = mix(pose.legR, pose.pace ? pose.legR : 0.1, on);
        touch(pose, figure, on, { left: near(left!), right: near(right!) });
        pose.head[1] -= 0.2 * strain;
        pose.face.open = mix(pose.face.open, 0.35, strain);
        pose.face.worry = mix(pose.face.worry, -0.7, strain);
        return;
      }
      pose.lean += sign * (0.24 * on + 0.2 * strain);
      arms(pose, on, [0.02, sign > 0 ? 0.0 : -0.25, 1], [-0.02, sign > 0 ? 0.0 : -0.25, 1]);
      if (!pose.pace && !whom) {
        pose.legL = mix(pose.legL, 0.5 * sign, on);
        pose.legR = mix(pose.legR, -0.62 * sign, on);
      }
      pose.head[1] += 0.12 * strain;
      if (whom) {
        const shove = during(t, c - 0.08, 0.3, 0.09);
        pose.lean += 0.2 * shove;
      }
      const face = strain * 0.9;
      pose.face.worry = mix(pose.face.worry, -0.7, face);
      pose.face.open = mix(pose.face.open, 0.35, face);
      pose.face.smile = mix(pose.face.smile, -0.4, face);
      return;
    }
    case "hit":
    case "kick": {
      const back = ease((t - d.at) / ((c - d.at) * 0.65)) * (1 - ease((t - c + 0.12) / 0.12));
      const on = ease((t - c + 0.12) / 0.12) * (1 - ease((t - c - 0.12) / 0.3));
      if (d.do === "kick") {
        if (isAnimal) {
          pose.paws = [mix(0, 1.2, on) - 0.7 * back, 0];
          return;
        }
        pose.legR = -0.95 * back + 1.25 * on;
        pose.lean += 0.12 * back - 0.3 * on;
        arms(pose, back + on, [-0.7, -0.5, 0.45 * on - 0.2], [0.75, -0.5, -0.45 * on + 0.3]);
        return;
      }
      if (isAnimal) {
        pose.bend = (pose.bend ?? 0) - 0.5 * (back + on);
        pose.paws = [1.5 * back + 0.5 * on, 0.8 * back + 0.3 * on];
        return;
      }
      const name = thingOf(d) ?? (typeof d.to === "string" && !whom ? d.to : undefined);
      const isLow =
        !whom &&
        !!name &&
        acting.shot.place.props.some((p) => p.id === name && sizeOf(p).high < 1.4);
      pose.lean += -0.2 * back + 0.28 * on;
      pose.yaw -= 0.3 * back - 0.3 * on;
      // From above with a tool, straight with a fist.
      arms(pose, back, [-0.1, -0.3, 0.9], isLow ? [0.3, 1, -0.2] : [0.7, 0.1, -0.7]);
      arms(pose, on, [-0.4, -0.8, -0.1], isLow ? [0, -0.62, 0.8] : [-0.22, 0.08, 1]);
      pose.face.worry = mix(pose.face.worry, -0.9, back + on);
      return;
    }
  }
}

const sidesOf = (pose: Pose, point: Way, prop: Parameters<typeof sizeOf>[0]) => {
  const half = clamp(sizeOf(prop).wide / 2, 0.2, 1);
  const [left, right] = [-half, half].map((x) =>
    add(point, beside([0, 0, 0], pose.yaw, [x, 0, 0])),
  );
  return { left: left!, right: right! };
};

/** Where two hands meet: between both. The smaller one reaches up, so that the other hardly bends. */
function meeting(acting: Acting, d: PlannedDeed, c: number): Way {
  const { cast } = acting.shot;
  const [a, b] = [d.who, d.to as string];
  const [one, two] = [acting.stand(a, c, false), acting.stand(b, c, false)];
  const high = (id: string) => {
    const figure = cast[id]!;
    if (isFourLegged(figure)) return faceOf(figure).y * 0.8 * figure.size;
    return 1.45 * figure.size * (acting.isSeated(id, c) ? 0.8 : 1);
  };
  const front = (id: string) => {
    const figure = cast[id]!;
    return isFourLegged(figure) ? faceOf(figure).z * figure.size : 0.6 * figure.size;
  };
  const k = clamp(front(a) / (front(a) + front(b)), 0.25, 0.75);
  const chests = [one.up + high(a), two.up + high(b)];
  const y = Math.min(Math.max(...chests), Math.min(...chests) * 1.35);
  return [mix(one.x, two.x, k), y, mix(one.z, two.z, k)];
}

/** Where the pen is on the paper, line after line. */
export function penAt(contacts: number[], t: number) {
  const [first, last] = [contacts[0]!, contacts.at(-1)!];
  const k = clamp((t - first) / Math.max(0.1, last - first)) * 2.999;
  const line = Math.floor(k);
  // At the end of a line the hand goes back.
  const along = Math.min(1, (k % 1) / 0.82);
  const back = line < 2 ? ease(((k % 1) - 0.82) / 0.18) : 0;
  return {
    line,
    along,
    x: -0.24 + 0.48 * (along - back),
    y: 0.17 - (line + back) * 0.16 + 0.03 * Math.sin(t * 31),
  };
}

/** What somebody does because of what another does to them. */
function beingDone(acting: Acting, pose: Pose, id: string, d: PlannedDeed, t: number) {
  const figure = acting.shot.cast[id]!;
  const [c] = contactsOf(d);
  if (!c || t < d.at - 0.1 || t > Math.max(c + 1.5, d.at + d.for)) return;
  const own = acting.of(id).find((e) => isHandDeed(e) && t >= e.at && t <= e.at + e.for);
  if (d.do === "give" && !own) {
    const late = { ...d, at: d.at + (c - d.at) * 0.35 };
    const held = acting.things.held(id, c + 0.01);
    const point = meeting(acting, d, c);
    const k = there(t, late, c, 0.05);
    const both = held && isLarge(held.prop) && figure.kind === "person";
    touch(pose, figure, k, both ? sidesOf(pose, point, held.prop) : { right: point });
  }
  if (d.do === "hug" && !own && figure.kind === "person") {
    const on = ease((t - c + 0.15) / 0.35) * (1 - ease((t - d.at - d.for + 0.3) / 0.3));
    return embrace(pose, on, -1);
  }
  if (d.do === "take" && figure.kind === "person") {
    // Empty hands, and how can that be?
    const on = ease((t - c - 0.05) / 0.2) * (1 - ease((t - c - 0.9) / 0.5));
    if (t >= c) arms(pose, 1 - ease((t - c) / 0.2), null, HOLDS);
    arms(pose, on, [-0.7, -0.35, 0.6], [0.7, -0.35, 0.6]);
    pose.lean += 0.16 * on;
    pose.face.open = mix(pose.face.open, 1, on);
    pose.face.lift = mix(pose.face.lift, 0.8, on);
    pose.face.talk = Math.max(pose.face.talk, 0.6 * on);
    return;
  }
  const from = acting.stand(d.who, c);
  const caught = d.do === "throw" && acting.of(id).some((e) => e.do === "catch");
  const isHit = ["hit", "kick", "push"].includes(d.do) || (d.do === "throw" && !caught);
  if (!isHit) return;
  const flight =
    d.do === "throw"
      ? clamp(far([from.x, 0, from.z], [pose.at[0], 0, pose.at[2]]) / 9, 0.25, 1)
      : 0;
  const l = t - c - flight;
  if (l < 0) return;
  // They fly back, and catch themselves.
  const jolt = ease(l / 0.08) * Math.exp(-Math.max(0, l - 0.18) * 3.4);
  const ahead = Math.cos(Math.atan2(from.x - pose.at[0], from.z - pose.at[2]) - pose.yaw);
  pose.lean -= 0.42 * jolt * Math.sign(ahead || 1);
  if (isFourLegged(figure)) pose.bend = (pose.bend ?? 0) - 0.3 * jolt;
  arms(pose, jolt, [-0.8, 0.1, 0.6], [0.8, 0.2, 0.6]);
  pose.head[1] -= 0.25 * jolt;
  pose.legL += 0.4 * jolt;
  pose.legR -= 0.3 * jolt;
  pose.face.open = mix(pose.face.open, 1, jolt);
  pose.face.talk = Math.max(pose.face.talk, 0.8 * jolt);
  pose.face.lift = mix(pose.face.lift, 0.9, jolt);
}

function digging(acting: Acting, pose: Pose, d: PlannedDeed, t: number) {
  const figure = acting.shot.cast[d.who]!;
  const { hole, contacts, size, heap } = digAt(acting, d);
  const [first, last] = [contacts[0]!, contacts.at(-1)!];
  const { u, long, i } = strokeAt(contacts, t);
  if (isFourLegged(figure)) {
    const on = ease((t - d.at) / (first - d.at)) * (1 - ease((t - last - 0.12) / 0.35));
    const { legs, long: body } = ANIMAL_SHAPES[figure.animal];
    pose.lean *= 1 - on;
    // The chest is low, the back end is up, and the front paws go by turns.
    const deep = clamp((t - first) / Math.max(0.3, last - first));
    pose.bend = on * ((legs * 0.55) / body + 0.16 * deep + 0.03 * Math.sin(u * Math.PI * 2));
    const phase = (t - first) / (long * 2);
    const paw = (shift: number) => 0.12 + 0.95 * Math.cos((phase + shift) * Math.PI * 2 + 1.2);
    pose.paws = [paw(0) * on, paw(0.5) * on];
    pose.tilt = 0.07 * Math.sin(phase * Math.PI * 2) * on;
    headTo(pose, on, 0.12 * Math.sin(phase * Math.PI * 2), 0.42 + 0.06 * Math.sin(u * 6.3));
    return;
  }
  const rest = d.at + d.for - last;
  const on =
    ease((t - d.at) / (first - d.at)) * (1 - ease((t - last - rest * 0.55) / (rest * 0.45)));
  const shovel = shovelAt(acting, d.who, t);
  if (!shovel) {
    if (d.do === "bury") {
      // Both hands bring the earth over the hole, and pat it down at the end.
      const pat = t > last + 0.12 ? 0.22 * Math.abs(Math.sin((t - last - 0.12) * 11)) : 0;
      const k = t > last ? 1 : u < 0 ? ease((u + 0.35) / 0.35) : 1 - ease(u / 0.6);
      const from =
        i === 0 && u < 0 ? add(hole, [0, 0.5, 0]) : add(between(hole, heap, 0.7), [0, 0.3, 0]);
      const point = add(between(from, add(hole, [0, 0.16, 0]), k), [0, pat, 0]);
      const both = (middle: Way, s: number) =>
        add(middle, beside([0, 0, 0], pose.yaw, [s * size * 0.32, 0, 0]));
      // The body stays over the hole, and the arms go to and fro.
      touch(pose, figure, on, { left: both(hole, -1), right: both(hole, 1) });
      const [left, right] = [-1, 1].map((s) =>
        armTo(pose, figure, s as -1 | 1, both(point, s)),
      ) as [Way, Way];
      return arms(pose, on, left, right);
    }
    // On their knees, one hand after the other.
    const isLeft = i % 2 === 0;
    const scoop = Math.sin(clamp(u + 0.35) * Math.PI);
    const low = add(hole, [0, -0.12, 0]);
    const side = (s: number, isBusy: boolean): Way =>
      add(
        between(low, heap, isBusy ? 0 : 0.12),
        beside([0, 0, 0], pose.yaw, [s * size * 0.45, isBusy ? 0.3 * (1 - scoop) : 0.35, 0]),
      );
    return touch(pose, figure, on, { left: side(-1, isLeft), right: side(1, !isLeft) });
  }
  // The body pushes it down, and turns with the earth.
  const s = figure.size;
  const press = during(u, -0.12, 0.34, 0.12);
  const toss = during(u, 0.32, 0.3, 0.12);
  pose.lean *= 1 - on;
  pose.tilt *= 1 - on;
  const long1 = Math.hypot(...shovel.way);
  const at = (h: number): Way =>
    add(shovel.at, [
      (shovel.way[0] / long1) * h * s,
      (shovel.way[1] / long1) * h * s,
      (shovel.way[2] / long1) * h * s,
    ]);
  pose.bend = on * (0.34 + 0.3 * press - 0.12 * toss);
  pose.legL = mix(pose.legL, 0.42 + 0.12 * press, on);
  pose.legR = mix(pose.legR, -0.34, on);
  pose.at[1] -= 0.08 * on * s;
  pose.head[1] += 0.18 * on;
  for (const [side, grip] of [
    [-1, 1.85],
    [1, 1.0],
  ] as const) {
    const way = armTo(pose, figure, side, at(grip));
    if (side < 0) arms(pose, on, way, null);
    else arms(pose, on, null, way);
  }
  const strain = on * press;
  pose.face.worry = mix(pose.face.worry, -0.5, strain);
  pose.face.open = mix(pose.face.open, 0.4, strain);
}
/** Which way an arm goes to a point, as the bent chest sees it. */
function armTo(pose: Pose, figure: Figure, side: -1 | 1, point: Way): Way {
  const [x, y, z] = seenBy(shoulderOf(figure, pose, side), pose.yaw, point);
  const b = pose.bend ?? 0;
  const long = Math.hypot(x, y, z) || 1;
  return [
    x / long,
    (y * Math.cos(b) + z * Math.sin(b)) / long,
    (z * Math.cos(b) - y * Math.sin(b)) / long,
  ];
}
/** An arm without length ends at the shoulder. */
const shoulderOf = (figure: Figure, pose: Pose, side: -1 | 1) => handAt(figure, pose, side, -0.98);

function eating(
  acting: Acting,
  pose: Pose,
  id: string,
  d: PlannedDeed,
  t: number,
  contacts: number[],
) {
  const figure = acting.shot.cast[id]!;
  const { size } = figure;
  const taken = d.at + d.for * 0.17;
  const [c, last, end] = [contacts[0]!, contacts.at(-1)!, d.at + d.for];
  const chew = t > c && t < end + 0.4 ? Math.abs(Math.sin((t - c) * 13)) * 0.4 : 0;
  const near = contacts.reduce((m, at) => Math.max(m, 1 - Math.abs(t - at + 0.05) / 0.16), 0);
  const isDrink = d.do === "drink";
  if (isFourLegged(figure)) {
    const name = thingOf(d);
    const one = name && acting.things.all.get(name);
    const lies = one && acting.things.held(id, t) !== one;
    const k = ease((t - d.at) / (c - d.at)) * (1 - ease((t - last - 0.1) / (end - last)));
    if (lies) {
      const spot = add(acting.things.where(one, t).at, [0, gripOf(one.prop) * 0.8, 0]);
      touch(pose, figure, k * (0.88 + 0.12 * near), { right: spot });
    } else pose.head[1] -= 0.2 * k;
    pose.face.talk = Math.max(pose.face.talk, near, chew * k);
    return;
  }
  const held = acting.things.held(id, Math.max(t, taken + 0.01));
  // First they take it, if it lies somewhere.
  if (
    held &&
    acting.things.since(id, taken + 0.01) >= taken - 0.01 &&
    acting.things.since(id, taken + 0.01) > 0
  ) {
    const spot = add(acting.things.where(held, taken - 0.01).at, [0, gripOf(held.prop), 0]);
    const k = ease((t - d.at) / (taken - d.at)) * (1 - ease((t - taken) / ((c - taken) * 0.6)));
    touch(pose, figure, k, { right: spot });
  }
  const up =
    ease((t - taken) / ((c - taken) * 0.85)) * (1 - ease((t - last - 0.12) / (end - last - 0.1)));
  // Between two bites it goes down a little.
  const lift = up * (isDrink ? 1 : 0.8 + 0.2 * near);
  const face = faceOf(figure);
  const isBig = figure.kind === "person" && figure.look === "big-head";
  // A cup is between the hand and the lips.
  const mouth: Way = [
    isDrink ? 0.2 : 0.16,
    face.y - (isBig ? 0.25 : 0.2) - (isDrink ? 0.1 : 0),
    isBig ? 0.85 : 0.72,
  ];
  const own = seenBy(
    shoulderOf(figure, pose, 1),
    pose.yaw,
    beside(pose.at, pose.yaw, times3(mouth, size)),
  );
  arms(pose, lift, null, own);
  pose.head[1] += isDrink ? -0.28 * lift : 0.1 * near * up;
  const wide = isDrink ? 0.25 * lift : clamp(near * 1.1);
  pose.face.talk = Math.max(
    t > c && !isDrink ? 0 : pose.face.talk * (1 - up),
    wide,
    chew * (isDrink ? 0 : 1),
  );
  pose.face.smile = mix(pose.face.smile, 0.5, up * 0.6);
  if (isDrink) pose.face.open = mix(pose.face.open, 0.25, lift);
}
const times3 = (a: Way, k: number): Way => [a[0] * k, a[1] * k, a[2] * k];

/** What the eyes are on while somebody does it. They are there before the hands. */
export function eyesOn(acting: Acting, d: PlannedDeed, t: number): Way | undefined {
  if (!isHandDeed(d)) return;
  const [c] = contactsOf(d, isFourLegged(acting.shot.cast[d.who]));
  const whom = typeof d.to === "string" && acting.shot.cast[d.to] ? d.to : undefined;
  if (whom) return acting.spot(whom, t);
  const name = thingOf(d) ?? (typeof d.to === "string" ? d.to : undefined);
  const one = name ? acting.things.all.get(name) : undefined;
  if (d.do === "dig" || d.do === "bury" || !one) {
    if (d.to === undefined && !["dig", "bury", "put-down", "throw"].includes(d.do)) return;
    return (d.do === "throw" && wallOf(acting, d.to, d.at)?.hit) || aim(acting, d, d.at);
  }
  // Not where it is in their own hand: that follows from where they look.
  const taken = ["eat", "drink"].includes(d.do) ? d.at + d.for * 0.17 : c!;
  const before = Math.min(t, taken - 0.02);
  if (acting.things.held(d.who, before) === one) return;
  return acting.things.where(one, before).at;
}
