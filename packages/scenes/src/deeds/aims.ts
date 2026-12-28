import type { Acting } from "../act.ts";
import { ANIMAL_SHAPES, faceOf, isFourLegged } from "../animals.ts";
import { propBounds } from "../camera.ts";
import type { PlannedDeed } from "../plan.ts";
import type { Way } from "../pose.ts";
import type { Figure } from "../schema.ts";
import { ease, mix, radians } from "../sums.ts";
import { peekSide } from "./body.ts";
import { digNear } from "./dig.ts";
import { add, beside, nearOf } from "./limbs.ts";
import { contactsOf, thingOf } from "./table.ts";
import { gripOf, sizeOf, slide } from "./things.ts";

/** Which point a deed is about, and where somebody has to stand for it. */

/** How high the floor, a table, or a box is at a point. */
export function topAt(acting: Acting, x: number, z: number, without?: string): number {
  let top = 0;
  for (const prop of acting.shot.place.props) {
    if (prop.id && (prop.id === without || acting.things.has(prop.id))) continue;
    const { size, middle } = propBounds(prop);
    const s = prop.size;
    const high = prop.at[1] + (middle[1] + size[1] / 2) * s;
    if (high > 1.9 || size[0] * s > 12) continue;
    const turn = radians(prop.turn);
    const [dx, dz] = [x - prop.at[0], z - prop.at[2]];
    const own = [
      dx * Math.cos(turn) - dz * Math.sin(turn) - middle[0] * s,
      dx * Math.sin(turn) + dz * Math.cos(turn) - middle[2] * s,
    ];
    if (Math.abs(own[0]!) < (size[0] * s) / 2 && Math.abs(own[1]!) < (size[2] * s) / 2)
      top = Math.max(top, high);
  }
  return top;
}

const isWhom = (acting: Acting, what: unknown): what is string =>
  typeof what === "string" && !!acting.shot.cast[what];
const chestOf = (figure: Figure) => faceOf(figure).high * figure.size * 0.5;

/**
 * A door, a tree, or a window: nothing stays on top of it. What is thrown hits it in its middle, and falls
 * to its foot.
 */
export function wallOf(acting: Acting, to: PlannedDeed["to"], t: number) {
  const prop = acting.shot.place.props.find((p) => p.id && p.id === to);
  if (!prop) return;
  const { size, middle } = propBounds(prop);
  if (middle[1] + size[1] / 2 < 1.9) return;
  const { at } = acting.prop(prop.id!, t);
  const front = (middle[2] + size[2] / 2) * prop.size;
  const before = (more: number) => beside(at, radians(prop.turn), [0, 0, front + more]);
  const [hit, [x, , z]] = [before(0), before(0.5)];
  hit[1] += Math.min(middle[1] * prop.size, 2);
  return { hit, foot: [x, topAt(acting, x, z), z] as Way };
}

/** The point that a deed goes to. Without one it is on the floor before them. */
export function aim(acting: Acting, d: PlannedDeed, t: number): Way {
  const { to } = d;
  if (Array.isArray(to))
    return to.length === 3 ? [...to] : [to[0], topAt(acting, to[0], to[1]), to[1]];
  if (isWhom(acting, to)) {
    const { x, z, up } = acting.stand(to, t, false);
    return [x, up + chestOf(acting.shot.cast[to]!), z];
  }
  const prop = acting.shot.place.props.find((p) => p.id === to);
  if (prop && (d.do === "put-down" || d.do === "throw" || d.do === "pour" || d.do === "write")) {
    const wall = d.do === "put-down" || d.do === "throw" ? wallOf(acting, to, t) : undefined;
    if (wall) return wall.foot;
    const [x, y, z] = acting.prop(prop.id!, t).at;
    const { size, middle } = propBounds(prop);
    return [x, y + (middle[1] + size[1] / 2) * prop.size, z];
  }
  if (prop) return acting.prop(prop.id!, t).at;
  const { x, z, up, yaw } = acting.stand(d.who, Math.min(t, d.at));
  const { size } = acting.shot.cast[d.who]!;
  const near =
    d.do === "dig" || d.do === "bury"
      ? digNear(acting, d)
      : d.do === "throw" || d.do === "kick"
        ? 5
        : 1.05 * size;
  const point = beside([x, up, z], yaw, [0, 0, near]);
  return [point[0], d.do === "put-down" ? topAt(acting, point[0], point[2]) : up, point[2]];
}

/** Where a thing that is pushed or kicked goes, as high as it is now. */
export function slidesTo(acting: Acting, d: PlannedDeed, from: Way): Way {
  if (d.thing !== undefined && d.to !== undefined && typeof d.to !== "number") {
    const goal = aim(acting, d, d.at);
    return [goal[0], from[1], goal[2]];
  }
  const { x, z } = acting.stand(d.who, d.at);
  const [dx, dz] = [from[0] - x, from[2] - z];
  const long = Math.hypot(dx, dz) || 1;
  const far = (d.do === "pull" ? -1.6 : d.do === "kick" ? 5 : 1.8) / long;
  return [from[0] + dx * far, from[1], from[2] + dz * far];
}

/** What somebody writes or types on: its middle, and which way is right and up on it. */
export function sheetAt(acting: Acting, d: PlannedDeed): { at: Way; right: Way; up: Way } {
  // When they have come to it.
  const t = d.at + 0.13;
  const { x, z, up, yaw } = acting.stand(d.who, t);
  const { size } = acting.shot.cast[d.who]!;
  const [right, ahead] = [beside([0, 0, 0], yaw, [-1, 0, 0]), beside([0, 0, 0], yaw, [0, 0, 1])];
  const isSeated = acting.isSeated(d.who, t);
  // A little to the side of the hand that writes.
  const aside = d.do === "write" ? 0.25 * size : 0;
  const near = beside([x, up, z], yaw, [aside, 0, (isSeated ? 1.05 : 0.95) * size]);
  const board = acting.shot.place.props.find((p) => p.id === d.to);
  if (board) {
    const { size: whole, middle } = propBounds(board);
    const top = board.at[1] + (middle[1] + whole[1] / 2) * board.size;
    if (top > 2) {
      // On a wall or a board, as high as the eyes.
      const deep = (Math.min(whole[0], whole[2]) / 2) * board.size;
      const far = Math.hypot(board.at[0] - x, board.at[2] - z) - deep - 0.04;
      return {
        at: beside([x, up + 1.95 * size, z], yaw, [0.35 * size, 0, far]),
        right,
        up: [0, 1, 0],
      };
    }
  }
  // On the table before them, or on a block of paper on the arm.
  const top = Array.isArray(d.to) ? aim(acting, d, t)[1] : topAt(acting, near[0], near[2]);
  const high = top > 0.6 ? top + 0.03 : up + (isSeated ? 1.05 : 1.3) * size;
  return { at: [near[0], high, near[2]], right, up: ahead };
}

export interface Spot {
  x: number;
  z: number;
  yaw: number;
}
const spotBefore = (
  [tx, , tz]: Way,
  x: number,
  z: number,
  near: number,
  /** How far the point is beside them, for the hand that takes it. */
  side = 0,
): Spot => {
  const [dx, dz] = [tx - x, tz - z];
  const long = Math.hypot(dx, dz);
  const [ux, uz] = long < 0.01 ? [0, -1] : [dx / long, dz / long];
  const way = Math.hypot(near, side);
  return {
    x: tx - ux * way,
    z: tz - uz * way,
    yaw: Math.atan2(ux, uz) - Math.atan2(side, near),
  };
};

/** Where somebody at a point has to go for a deed, or nothing when they can stay. */
export function spotFor(acting: Acting, d: PlannedDeed, x: number, z: number): Spot | undefined {
  const { cast, place } = acting.shot;
  const figure = cast[d.who]!;
  const { size } = figure;
  const isAnimal = isFourLegged(figure);
  const front = isAnimal ? ANIMAL_SHAPES[figure.animal].long / 2 : 0;
  const name = thingOf(d);
  const whom = isWhom(acting, d.to) ? d.to : undefined;
  const target = name ?? (typeof d.to === "string" && !whom ? d.to : undefined);
  const lying = (): Way | undefined => {
    const one =
      (target && (acting.things.all.get(target) ?? acting.things.all.get(`${d.who}/${target}`))) ||
      undefined;
    if (one) {
      if (acting.things.held(d.who, d.at) === one) return;
      return add(acting.things.where(one, d.at).at, [0, gripOf(one.prop), 0]);
    }
    const prop = place.props.find((p) => p.id === target || (!p.id && p.prop === target));
    return prop && add(prop.id ? acting.still(prop.id, d.at).at : prop.at, [0, gripOf(prop), 0]);
  };
  const halfOf = () => {
    const prop =
      (target && acting.things.all.get(target)?.prop) ?? place.props.find((p) => p.id === target);
    if (!prop) return 0;
    const { wide, deep } = sizeOf(prop);
    return (wide + deep) / 4;
  };
  const person = (id: string, near: number, side = 0) => {
    const own = acting.stand(id, d.at, false);
    const their = cast[id]!;
    const theirFront = isFourLegged(their) ? faceOf(their).z * their.size * 0.8 : 0;
    return spotBefore([own.x, 0, own.z], x, z, near + theirFront, side);
  };
  const [mine, theirs] = [size, whom ? cast[whom]!.size : 1];
  const stays = acting.isSeated(d.who, d.at) || acting.isLying(d.who, d.at);
  if (stays && !["climb", "hide", "sneak", "carry"].includes(d.do)) return;
  switch (d.do) {
    case "hide":
    case "peek": {
      const prop = place.props.find((p) => p.id === d.to);
      const spot = whom ? acting.stand(whom, d.at, false) : undefined;
      if (!prop && !spot) return;
      const { wide, deep } = prop ? sizeOf(prop) : { wide: 1.2, deep: 0.6 };
      const turn = prop ? Math.abs(Math.sin(radians(prop.turn))) : 0;
      const [px, pz] = spot ? [spot.x, spot.z] : [prop!.at[0], prop!.at[2]];
      const room = isAnimal ? front + 0.2 : d.do === "hide" ? 1 : 0.55;
      const back = mix(deep, wide, turn) / 2 + room * size;
      const half = mix(wide, deep, turn) / 2;
      // Behind it, seen by the viewer. Whoever peeks stands near its edge.
      const side = d.do === "peek" ? peekSide(acting, d) * Math.max(0, half - 1.15 * size) : 0;
      return { x: px + side, z: pz - back, yaw: 0 };
    }
    case "climb": {
      const at = lying();
      return at && spotBefore(at, x, z, halfOf() + (isAnimal ? front + 0.2 : 0.55) * size);
    }
    case "trip": {
      const at = lying();
      return at && spotBefore(at, x, z, halfOf() + 0.75 * size + front * size);
    }
    case "write":
    case "type": {
      if (d.to === undefined) return;
      const board = place.props.find((p) => p.id === d.to);
      const at = aim(acting, d, d.at);
      return spotBefore(at, x, z, board ? halfOf() + 0.5 * size : 0.95 * size);
    }
    case "dig":
      return d.to === undefined
        ? undefined
        : spotBefore(aim(acting, d, d.at), x, z, digNear(acting, d));
    case "bury":
      return d.to === undefined
        ? undefined
        : spotBefore(aim(acting, d, d.at), x, z, digNear(acting, d));
    case "give":
    case "take":
      if (whom) return person(whom, 0.78 * (mine + theirs) + front * size);
      if (d.do === "give") return;
      break;
    case "hug":
      return whom
        ? person(
            whom,
            (cast[whom]!.kind === "animal" ? 0.65 : 0.39) * (mine + theirs) + front * size,
            isAnimal ? 0 : 0.36 * size,
          )
        : undefined;
    case "hit":
    case "kick": {
      const near = (d.do === "hit" ? 0.95 : 0.75) * size + front * size;
      if (whom) return person(whom, near + 0.3 * theirs, isAnimal ? 0 : 0.4 * size);
      const at = lying();
      return at && spotBefore(at, x, z, near + halfOf() * 0.8, isAnimal ? 0 : 0.3 * size);
    }
    case "push":
    case "pull": {
      if (whom) return person(whom, 0.95 * size + 0.3 * theirs + front * size);
      const at = lying();
      if (!at) return;
      const near = halfOf() + (isAnimal ? front + 0.55 : 0.92) * size;
      if (d.to === undefined || d.thing === undefined) return spotBefore(at, x, z, near);
      // From the side that lets it go where it has to.
      const goal = aim(acting, d, d.at);
      const sign = d.do === "push" ? 1 : -1;
      const [bx, bz] = [at[0] - sign * (goal[0] - at[0]), at[2] - sign * (goal[2] - at[2])];
      return spotBefore(at, bx, bz, near);
    }
    case "put-down":
    case "pour": {
      if (d.to === undefined) return;
      const goal = aim(acting, d, d.at);
      if (isAnimal) return spotBefore(goal, x, z, nearOf(figure, goal[1] + 0.1));
      return spotBefore(goal, x, z, (d.do === "pour" ? 1.25 : 0.95) * size, 0.3 * size);
    }
    case "throw":
      return undefined;
  }
  if (!["pick-up", "carry", "take", "eat", "drink"].includes(d.do)) return;
  const at = lying();
  if (!at) return;
  if (isAnimal) return spotBefore(at, x, z, nearOf(figure, at[1]));
  const one =
    target && (acting.things.all.get(target)?.prop ?? place.props.find((p) => p.id === target));
  const isWide = one && sizeOf(one).wide > 0.66;
  return spotBefore(
    at,
    x,
    z,
    (isWide ? 0.95 + sizeOf(one).deep * 0.2 : 0.95) * size,
    isWide ? 0 : 0.42 * size,
  );
}

/** How far somebody has gone with what they push or pull: from 0 to 1, and along which way. */
export function goesAlong(acting: Acting, d: PlannedDeed, t: number): Way | undefined {
  if (d.do !== "push" && d.do !== "pull") return;
  const [c] = contactsOf(d);
  if (t <= c! || isWhom(acting, d.to)) return;
  const name = thingOf(d) ?? (typeof d.to === "string" ? d.to : undefined);
  const one = name ? acting.things.all.get(name) : undefined;
  const state = one?.states.find((s) => s.t === c && s.way);
  if (!state?.way) return;
  const { from, to, until } = state.way;
  // What stands on a table is pushed with the arm alone.
  if (from[1] - (acting.shot.people[d.who]?.up ?? 0) > 0.5) return;
  const k = slide(Math.min(1, (t - c!) / (until - c!)));
  return [(to[0] - from[0]) * k, 0, (to[2] - from[2]) * k];
}

/** How what they hold is turned over while they drink or pour, seen from them. */
export function tilts(acting: Acting, who: string, t: number) {
  for (const d of acting.of(who)) {
    if (d.do !== "drink" && d.do !== "pour") continue;
    if (t < d.at || t > d.at + d.for) continue;
    const [c] = contactsOf(d);
    const k = ease((t - c! + 0.25) / 0.3) * (1 - ease((t - d.at - d.for * 0.82) / (d.for * 0.18)));
    // A cup goes over towards the mouth, a jug away from the hand.
    const over = k * (d.do === "drink" ? 1.15 : 1.75);
    const ahead = Math.sin(over);
    return d.do === "drink"
      ? {
          ...{ side: -ahead * 0.35, up: Math.cos(over), ahead: -ahead },
          near: [-0.26 * k, 0.08 * k, 0.04 * k] as Way,
        }
      : { side: 0, up: Math.cos(over), ahead, near: undefined };
  }
  return undefined;
}

/** The place on top of what somebody climbs. */
export function goesUp(acting: Acting, d: PlannedDeed): Way | undefined {
  const name = d.thing ?? d.to;
  const prop = acting.shot.place.props.find((p) => p.id === name);
  if (!prop) return;
  const { size, middle } = propBounds(prop);
  const [x, y, z] = acting.prop(prop.id!, d.at).at;
  return [x, y + (middle[1] + size[1] / 2) * prop.size, z];
}
