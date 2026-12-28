import type { Acting } from "../act.ts";
import { ANIMAL_SHAPES, isFourLegged } from "../animals.ts";
import type { PlannedDeed } from "../plan.ts";
import type { Way } from "../pose.ts";
import { clamp, ease } from "../sums.ts";
import { aim } from "./aims.ts";
import { beside, between } from "./limbs.ts";
import { contactsOf } from "./table.ts";
import type { Ground } from "./things.ts";

/** Digging: strokes, what the shovel does in each, and how hole and heap grow with them. */

/** Where a hand holds a shovel of size 1 that is only carried. */
export const SHOVEL_GRIP = 1.25;
/** How far the hole is before whoever digs it. */
export const digNear = (acting: Acting, d: PlannedDeed) => {
  const figure = acting.shot.cast[d.who]!;
  if (!isFourLegged(figure))
    return (
      (figure.kind === "person" && d.do === "dig" && d.thing !== "hands" ? 1.2 : 0.95) * figure.size
    );
  return (ANIMAL_SHAPES[figure.animal].long / 2 + 0.22) * figure.size;
};

export function digAt(acting: Acting, d: PlannedDeed) {
  const figure = acting.shot.cast[d.who]!;
  const near = digNear(acting, d);
  const isAnimal = isFourLegged(figure);
  const long = isAnimal ? ANIMAL_SHAPES[figure.animal].long : 0;
  const { x, z, up, yaw } = acting.stand(d.who, d.at + 0.01);
  const heap: Way = isAnimal
    ? [0.3 * figure.size, 0, -(long / 2 + 0.75) * figure.size]
    : [-1.35 * figure.size, 0, near * 0.85];
  return {
    hole: aim(acting, d, d.at),
    size: (isAnimal ? clamp(long * 0.4, 0.32, 0.8) : 0.6) * figure.size,
    heap: beside([x, up, z], yaw, heap),
    contacts: contactsOf(d, isAnimal),
    isAnimal,
  };
}

/** How much of the work is done: a step with each stroke. */
export function workDone(contacts: number[], t: number, soft = 0.2) {
  return contacts.reduce((sum, c) => sum + ease((t - c) / soft), 0) / contacts.length;
}

/** All holes that are dug or closed in this shot, on top of those that were there. */
export function digsFrom(acting: Acting, t: number, before: Ground[] = []): Ground[] {
  const all = before.map((one) => ({ ...one }));
  for (const d of acting.shot.does) {
    if ((d.do !== "dig" && d.do !== "bury") || !acting.shot.cast[d.who]) continue;
    const { hole, size, heap, contacts, isAnimal } = digAt(acting, d);
    let one = all.find((g) => Math.hypot(g.at[0] - hole[0], g.at[2] - hole[2]) < 0.7);
    if (d.do === "dig") {
      if (t < contacts[0]!) continue;
      if (!one) {
        one = { at: hole, size, heap, deep: 0, high: 0, closed: 0 };
        all.push(one);
      }
      // Where one was closed, a new one begins at the top.
      if (one.closed > 0.5) one.deep = 0;
      one.deep += (1 - one.deep) * (0.12 + 0.88 * workDone(contacts, t));
      one.high += (1 - one.high) * workDone(contacts, t - (isAnimal ? 0.3 : 0.55));
      one.closed = 0;
    } else {
      // Without one, the hole is there from the start of the shot.
      if (!one) {
        one = { at: hole, size, heap, deep: 1, high: 1, closed: 0 };
        all.push(one);
      }
      const push = contacts[1]! - contacts[0]!;
      const done = workDone(contacts.slice(1), t, Math.min(0.2, push * 0.9));
      one.closed = done;
      one.high *= 1 - 0.85 * done;
    }
  }
  return all;
}

/** The stroke that a moment belongs to: 0 is when the blade is in, and it goes from -0.35 to 0.65. */
export function strokeAt(contacts: number[], t: number) {
  const long = contacts.length > 1 ? contacts[1]! - contacts[0]! : 1;
  const i = clamp(Math.round((t - contacts[0]!) / long - 0.15), 0, contacts.length - 1);
  return { i, u: (t - contacts[i]!) / long, long };
}

/** Tip and shaft of the shovel through one stroke, seen from the hole. */
const STROKE: { u: number; tip: Way; way: Way }[] = [
  { u: -0.35, tip: [0, 0.42, -0.02], way: [0, 1, -0.2] },
  { u: 0, tip: [0, -0.32, 0], way: [0, 1, -0.38] },
  { u: 0.14, tip: [0, -0.3, 0.06], way: [0, 1, -0.75] },
  { u: 0.34, tip: [-0.1, 0.55, 0.05], way: [0.1, 0.8, -0.95] },
  { u: 0.5, tip: [-0.95, 0.95, -0.1], way: [0.75, 0.75, -0.6] },
  { u: 0.65, tip: [0, 0.42, -0.02], way: [0, 1, -0.2] },
];
/** Where the shovel of somebody who digs is, or nothing while they only hold it. */
export function shovelAt(
  acting: Acting,
  who: string,
  t: number,
): { at: Way; way: Way; on: number } | undefined {
  const d = acting.of(who).find((e) => e.do === "dig" && t >= e.at && t <= e.at + e.for);
  if (!d || d.thing === "hands") return;
  const contacts = contactsOf(d);
  const { u } = strokeAt(contacts, t);
  const i = Math.max(
    1,
    STROKE.findIndex((key) => key.u >= u),
  );
  const [a, b] = [STROKE[i - 1]!, STROKE[i]!];
  const k = ease((u - a.u) / (b.u - a.u));
  const { size } = acting.shot.cast[who]!;
  const { x, z, up, yaw } = acting.stand(who, t);
  const tip = between(a.tip, b.tip, k);
  const near = digNear(acting, d) / size;
  const last = contacts.at(-1)!;
  return {
    // It comes from the hand that carried it, and goes back there.
    on: ease((t - d.at) / (contacts[0]! - d.at) / 0.6) * (1 - ease((t - last - 0.6) / 0.3)),
    at: beside([x, up, z], yaw, [tip[0] * size, tip[1] * size, (near + tip[2]) * size]),
    way: beside([0, 0, 0], yaw, between(a.way, b.way, k)),
  };
}
