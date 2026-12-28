import type { Acting } from "../act.ts";
import { faceOf } from "../animals.ts";
import { posed, viewAt } from "../camera.ts";
import { isInProp, project } from "../fit.ts";
import type { Way } from "../pose.ts";
import type { Film } from "../schema.ts";
import { SHAPES } from "../shapes.ts";
import type { PlannedEffect } from "./times.ts";

/** Parts of the picture, from its left and its top. x and y are the middle. */
export interface Box {
  x: number;
  y: number;
  wide: number;
  high: number;
}
/** Where nothing of a phone app lies. A word goes under the captions only when a face is above them. */
const FREE = {
  tall: { left: 0.07, right: 0.88, top: 0.125, foot: 0.82 },
  wide: { left: 0.05, right: 0.95, top: 0.07, foot: 0.98 },
};
/** Where captions usually stand. */
const CAPTIONED = {
  tall: { x: 0.5, y: 0.605, wide: 1, high: 0.13 },
  wide: { x: 0.5, y: 0.805, wide: 1, high: 0.16 },
};
const aspectOf = (shape: Film["shape"]) => SHAPES[shape].width / SHAPES[shape].height;

export interface Head extends Box {
  id: string;
  /** From the brows to the mouth. Nothing is ever written there. */
  look: Box;
}
/** The heads that face the lens at a moment, with their hair. */
export function headsAt(acting: Acting, t: number, shape: Film["shape"]): Head[] {
  const view = viewAt(acting, t, shape);
  const aspect = aspectOf(shape);
  return Object.entries(acting.shot.cast).flatMap(([id, figure]) => {
    const { hidden, yaw, head } = posed(acting, id, t, view.eye);
    const { at: face, size: grown } = acting.faceNow(id, t);
    const turned = Math.atan2(view.eye[0] - face[0], view.eye[2] - face[2]) - yaw - head[0];
    if (hidden || view.gone.includes(id) || Math.cos(turned) < -0.2) return [];
    const { x, y, away, size } = project(view, aspect, face);
    if (away < 0.2) return [];
    const half = faceOf(figure).face * figure.size * grown * size;
    if (x + half / aspect < 0 || x - half / aspect > 1 || y + half < 0 || y - half > 1) return [];
    const look = { x, y, wide: (half * 1.7) / aspect, high: half * 1.5 };
    return [{ id, x, y: y - half * 0.25, wide: (half * 2.3) / aspect, high: half * 2.7, look }];
  });
}

const shared = (a: number, long: number, b: number, other: number) =>
  Math.max(0, Math.min(a + long / 2, b + other / 2) - Math.max(a - long / 2, b - other / 2));
/** How much of a face lies under a box, 0 to 1. */
export const covers = (box: Box, face: Box) =>
  (shared(box.x, box.wide, face.x, face.wide) * shared(box.y, box.high, face.y, face.high)) /
  (face.wide * face.high);

/** The height of the letters, as a part of the picture, and how wide a letter is for that. */
const LETTERS = { word: 0.058, sign: 0.042 };
const LETTER = 0.66;
const MOMENTS = [0.02, 0.2, 0.4, 0.6, 0.8, 0.98];

export interface Lettering extends Box {
  /** The height of its letters. */
  letters: number;
  tilt: number;
}
/**
 * Where a word or a sign goes: beside the head that it belongs to, or at the top, and never on a
 * face. It gets smaller before it hides one.
 */
export function roomFor(
  effect: PlannedEffect,
  acting: Acting,
  shape: Film["shape"],
  /** Where something else is written at the same time. */
  taken: Box[] = [],
  number = 0,
): Lettering {
  const aspect = aspectOf(shape);
  const format = aspect < 1 ? "tall" : "wide";
  const free = FREE[format];
  const words = [CAPTIONED[format], ...taken];
  const heads = MOMENTS.map((k) => headsAt(acting, effect.at + k * effect.for, shape));
  const isSign = effect.show === "sign";
  const own = !isSign && typeof effect.to === "string" ? spotOn(effect.to) : undefined;
  function spotOn(id: string): Box | undefined {
    const head = heads[1]!.find((one) => one.id === id);
    if (head) return head;
    const at = acting.spot(id, effect.at);
    if (!at) return undefined;
    const { x, y } = project(viewAt(acting, effect.at, shape), aspect, at);
    return { x, y, wide: 0.1, high: 0.1 };
  }
  const lines = linesOf(effect);
  // The first of two lines is half as large.
  const longest = Math.max(
    2,
    ...lines.map((line, n) => line.length * (lines.length > 1 && !n ? 0.5 : 1)),
  );
  let best: (Lettering & { cost: number }) | undefined;
  for (const smaller of [1, 0.8, 0.62]) {
    const usual = LETTERS[isSign ? "sign" : "word"] * (longest <= 4 && !isSign ? 1.5 : 1);
    const most = ((free.right - free.left) * 0.86 * aspect) / (longest * LETTER);
    const letters = Math.min(usual * smaller, most);
    const wide = (longest * LETTER * letters) / aspect + (isSign ? 0.09 : 0.03);
    const high = letters * (lines.length > 1 ? 2.2 : 1.6) + (isSign ? 0.012 : 0);
    const [left, right] = [free.left + wide / 2, free.right - wide / 2];
    const [top, foot] = [free.top + high / 2, free.foot - high / 2];
    for (let y = top; y <= foot + 1e-6; y += 0.02)
      for (const k of isSign ? [0.5] : [0, 0.25, 0.5, 0.75, 1]) {
        const x = left + (right - left) * k;
        const box = { x, y, wide, high };
        const hidden = Math.max(0, ...heads.flat().map((one) => covers(box, one)));
        const onLook = Math.max(0, ...heads.flat().map((one) => covers(one.look, box)));
        const mixed = Math.max(0, ...words.map((one) => covers(one, box)));
        const far = own
          ? Math.hypot((x - own.x) * aspect, y - (own.y - own.high * 0.45)) + (y > own.y ? 0.12 : 0)
          : Math.abs(y - top) + Math.abs(x - 0.45) * 0.1;
        // The tip of the hair may go under it, and nothing of the face.
        const cost =
          Math.max(0, hidden - 0.12) * 20 +
          (mixed + onLook) * 20 +
          far +
          (y > CAPTIONED[format].y ? 0.6 : 0) +
          (1 - smaller) * 1.2;
        if (!best || cost < best.cost - 1e-6)
          best = { ...box, letters, tilt: isSign ? 0 : [-7, 5, -4][number % 3]!, cost };
      }
    if (best!.cost < 1) break;
  }
  const { cost: _, ...box } = best!;
  return box;
}

/** Every word and sign that the effects of a shot write, each clear of the others. */
export function letteringOf(acting: Acting, shape: Film["shape"]) {
  const all: { effect: PlannedEffect; box: Lettering }[] = [];
  for (const [i, effect] of (acting.shot.effects ?? []).entries()) {
    if (effect.show !== "word" && effect.show !== "sign") continue;
    // There it is a board over the way.
    if (effect.show === "sign" && acting.shot.course) continue;
    const taken = all.filter((one) => isWith(one.effect, effect)).map(({ box }) => box);
    all.push({ effect, box: roomFor(effect, acting, shape, taken, i) });
  }
  return all;
}
type Span = Pick<PlannedEffect, "at" | "for">;
export const isWith = (a: Span, b: Span) => a.at < b.at + b.for && b.at < a.at + a.for;

/** A sign such as DAY: 12 has a small line and a large one. */
export const linesOf = ({ show, text = "" }: Pick<PlannedEffect, "show" | "text">) =>
  show === "sign" ? text.toUpperCase().split(/:\s+/).slice(0, 2) : [text];

/** Where earth, smoke, and the like come from: what it belongs to, or what somebody does just then. */
export function spotOf({ show, to, at }: PlannedEffect, acting: Acting, t = at): Way {
  const { shot } = acting;
  if (Array.isArray(to)) return to;
  const deed = shot.does
    .filter((d) => d.at <= at + 0.6)
    .toSorted((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
  const name = to ?? (typeof deed?.to === "string" && deed.to !== "camera" ? deed.to : deed?.who);
  const isOnFloor = show === "earth" || show === "splash";
  if (name !== undefined && shot.cast[name]) {
    const { x, z, up, yaw } = acting.stand(name, t);
    if (show === "smoke") return acting.face(name, t);
    const [far, high] = [
      (show === "earth" ? 0.5 : 0.95) * shot.cast[name].size,
      isOnFloor ? 0 : 1.2 * shot.cast[name].size,
    ];
    return [x + Math.sin(yaw) * far, up + high, z + Math.cos(yaw) * far];
  }
  const prop = shot.place.props.find((p) => p.id === name);
  if (!prop) {
    const spot = acting.spot(deed?.to, at);
    return spot ? [spot[0], isOnFloor ? 0 : spot[1], spot[2]] : [0, isOnFloor ? 0 : 1, 0];
  }
  const now = acting.prop(prop.id!, t);
  if (isOnFloor) return [now.at[0], now.at[1], now.at[2]];
  // From the top of it, wherever that is.
  let y = now.at[1] + 0.1;
  for (let up = 0; up < 6; up += 0.1)
    if (isInProp(prop, [prop.at[0], prop.at[1] + up, prop.at[2]], 0.02)) y = now.at[1] + up;
  return [now.at[0], show === "sparks" ? mixed(now.at[1], y) : y, now.at[2]];
}
const mixed = (a: number, b: number) => a + (b - a) * 0.75;
