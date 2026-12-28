import { ANIMAL_SHAPES, type FourLegged, isFourLegged } from "../animals.ts";
import { BEASTS, HEAD } from "../heads.ts";
import type { Pose, Way } from "../pose.ts";
import type { Figure } from "../schema.ts";
import { clamp, ease, mix } from "../sums.ts";

/**
 * Where hands, paws, and mouths are, worked out without drawing, so that a thing is in the hand and not
 * near it. The lengths are those of `classic.ts` and `figure.ts`: a test compares both.
 */

export const add = (a: Way, b: Way): Way => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const less = (a: Way, b: Way): Way => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const times = (a: Way, k: number): Way => [a[0] * k, a[1] * k, a[2] * k];
export const between = (a: Way, b: Way, k: number): Way => [
  mix(a[0], b[0], k),
  mix(a[1], b[1], k),
  mix(a[2], b[2], k),
];
export const far = (a: Way, b: Way = [0, 0, 0]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unit = (a: Way): Way => times(a, 1 / (far(a) || 1));

const turnX = ([x, y, z]: Way, a: number): Way => [
  x,
  y * Math.cos(a) - z * Math.sin(a),
  y * Math.sin(a) + z * Math.cos(a),
];
const turnY = ([x, y, z]: Way, a: number): Way => [
  x * Math.cos(a) + z * Math.sin(a),
  y,
  z * Math.cos(a) - x * Math.sin(a),
];
const turnZ = ([x, y, z]: Way, a: number): Way => [
  x * Math.cos(a) - y * Math.sin(a),
  x * Math.sin(a) + y * Math.cos(a),
  z,
];
/** A point beside a figure, seen from it: to its right in the picture, up, and forward. */
export const beside = (at: Way, yaw: number, own: Way): Way => add(at, turnY(own, yaw));
export const seenBy = (at: Way, yaw: number, point: Way): Way => turnY(less(point, at), -yaw);

/** An arm between two ways. From down to up it goes round in front, and not through the shoulder. */
export function swung(from: Way, to: Way, k: number, side: -1 | 1): Way {
  const [a, b] = [unit(from), unit(to)];
  const against = clamp((0.2 - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) / 0.8);
  const round = 4 * k * (1 - k) * against;
  return add(between(from, to, k), [side * 0.4 * round, 0, 0.8 * round]);
}

/** Turns what hangs straight down so that it points along `way`, as three.js does it. */
function hang([x, y, z]: Way, way: Way): Way {
  const [wx, wy, wz] = unit([way[0], way[1], way[2] + 1e-4]);
  // Around the line that stands on both, which is (0,-1,0) times the way.
  const [ax, az] = [-wz, wx];
  const s = Math.hypot(ax, az);
  const c = -wy;
  if (s < 1e-6) return c > 0 ? [x, y, z] : [x, -y, -z];
  const [kx, kz] = [ax / s, az / s];
  const dot = (kx * x + kz * z) * (1 - c);
  const cross: Way = [-kz * y, kz * x - kx * z, kx * y];
  return [x * c + cross[0] * s + kx * dot, y * c + cross[1] * s, z * c + cross[2] * s + kz * dot];
}

const CLASSIC = {
  hips: 1,
  wide: 0.79,
  shoulder: 1.9,
  arm: 0.98,
  ahead: 0.04,
  sits: 0.2,
  leg: 0.98,
  /** How far a shoe goes to the front and to the back. */
  ...{ toe: 0.36, heel: 0.28 },
};
const BIG = {
  ...{ hips: 0.78, wide: 0.66, shoulder: 1.58, arm: 0.8, ahead: 0.04, sits: 0 },
  ...{ leg: 0.72, toe: 0.34, heel: 0.24 },
};
export const bonesOf = (figure: Figure) =>
  figure.kind === "person" && figure.look === "big-head" ? BIG : CLASSIC;

/** How far the hips can come down with the legs like this before a shoe is in the floor, at size 1. */
export function roomBelow(figure: Figure, ...legs: number[]) {
  const { leg, toe, heel } = bonesOf(figure);
  const down = legs.map((a) => leg * Math.cos(a) + (a > 0 ? heel : toe) * Math.abs(Math.sin(a)));
  return Math.max(0, leg - Math.max(...down));
}

/** What a pose bends at the hips, and what it leans as a whole. */
export function bendOf({ lean, bend = 0 }: Pose) {
  const own = lean * (1 - ease((Math.abs(lean) - 0.5) / 0.5));
  return { bend: own + bend, lean: lean - own };
}
const place = (pose: Pose, lean: number, size: number, own: Way): Way =>
  add(pose.at, turnY(turnX(turnZ(times(own, size * pose.size), pose.tilt), lean), pose.yaw));

/** Where a hand is, or a point `out` beyond it. An animal has its mouth for it. */
export const shoulderOf = (figure: Figure) =>
  (figure.kind === "person" ? bonesOf(figure).shoulder : 1.6) * figure.size;

export function handAt(figure: Figure, pose: Pose, side: -1 | 1 = 1, out = 0): Way {
  if (isFourLegged(figure)) return mouthAt(figure, pose);
  if (figure.kind === "built") {
    const right = Math.max(...figure.parts.map((p) => p.at[0] + p.size[0] / 2));
    const top = Math.max(...figure.parts.map((p) => p.at[1] + p.size[1] / 2));
    return place(pose, pose.lean, figure.size, [side * right, top * 0.45, right * 0.6]);
  }
  const b = bonesOf(figure);
  const { bend, lean } = bendOf(pose);
  const [y, w] = [pose.squash, 1 / Math.sqrt(pose.squash)];
  const down = hang([0, -b.arm - out, b.ahead], side > 0 ? pose.armR : pose.armL);
  const own = add([side * b.wide, b.shoulder, 0], down);
  const body: Way = [own[0] * w, own[1] * y - b.hips, own[2] * w];
  const sits = b.sits * clamp(Math.min(pose.legL, pose.legR) / 1.42);
  return place(pose, lean, figure.size, add(turnX(body, bend), [0, b.hips - sits, 0]));
}

/** Around which point the body of an animal bows down, sits, or stands up: above its hind feet. */
const hindOf = ({ animal }: FourLegged): Way => {
  const s = ANIMAL_SHAPES[animal];
  return [0, s.legs, -s.long / 2 + s.thick / 2];
};
/** How the trunk of an animal lies: turned round its hind legs, and lower. */
export function trunkOf({ animal }: FourLegged, pose: Pose) {
  const { legs, thick } = ANIMAL_SHAPES[animal];
  const sits = clamp((pose.legL + pose.legR) / 2 / 1.35);
  // Hands that a feeling only lifts a little stay on the ground. Those that reach are paws.
  const up = ([x, y, z]: Way) =>
    pose.paws ? 0 : clamp((y / (Math.hypot(x, y, z) || 1) + 0.42) / 0.5) * clamp(1 - pose.pace * 3);
  const [left, right] = [up(pose.armL), up(pose.armR)];
  const rears = Math.min(left, right) * (1 - sits) * 0.5;
  return {
    ...{ left, right },
    turn: (pose.bend ?? 0) - sits * 0.42 - rears,
    down: sits * (legs - thick * 0.6),
  };
}
export const HEAD_BOWS = 0.6;
export function mouthAt(figure: FourLegged, pose: Pose): Way {
  const s = ANIMAL_SHAPES[figure.animal];
  const { turn: tilt, down } = trunkOf(figure, pose);
  const hind = hindOf(figure);
  const neck: Way = [
    0,
    (s.high * 0.8 + s.neck) * pose.squash,
    s.long / 2 + s.head * 0.18 + s.neck * 0.35 - hind[2],
  ];
  const [turn, nod, over] = pose.head;
  const snout = turnZ(
    [0, s.head * -0.05, s.head * (HEAD.d / 2 + BEASTS[figure.animal].snout.long + 0.05)],
    over,
  );
  const head = turnY(turnX(snout, nod + (pose.bend ?? 0) * HEAD_BOWS), turn);
  // A body that is squashed takes its head along.
  const [x, y, z] = turnX(head, -tilt);
  const own = turnX(add(neck, [x, y * pose.squash, z]), tilt);
  return place(pose, pose.lean, figure.size, add(add(own, hind), [0, -down, 0]));
}

/** How a body gets a hand to a point: how far it bends, how low it kneels, and where the arms go. */
export interface Reach {
  bend: number;
  /** The one leg goes forward and the other back by this much, which lowers the hips. */
  kneel: number;
  drop: number;
  left: Way;
  right: Way;
  /** Of an animal: how far the head goes down on its neck. */
  nod: number;
}
/** `left` and `right` are seen from the body, at size 1. A hand that is not needed can be left out. */
export function reachFor(
  figure: Figure,
  { left, right }: { left?: Way; right?: Way },
  /** Whoever sits stays on the chair. */
  isSeated = false,
): Reach {
  const none: Reach = {
    ...{ bend: 0, kneel: 0, drop: 0, nod: 0 },
    left: [-0.2, -1, 0.1],
    right: [0.2, -1, 0.1],
  };
  const goal = right ?? left;
  if (!goal || figure.kind === "built")
    return { ...none, bend: goal && goal[1] < 0.8 ? 0.4 : 0.15 };
  if (isFourLegged(figure)) {
    // The head goes down first, and the front of the body after it.
    for (let i = 0; i <= 40; i++) {
      const [nod, bend] = [Math.min(0.75, i * 0.045), clamp((i - 8) / 32) * 0.62];
      const y = mouthAt(figure, restOf({ nod, bend }))[1] / figure.size;
      if (y <= goal[1] || i === 40) return { ...none, nod, bend };
    }
  }
  const b = bonesOf(figure);
  const hands = [
    ...(left ? [{ at: left, side: -1 }] : []),
    ...(right ? [{ at: right, side: 1 }] : []),
  ];
  const isLow = !isSeated && goal[1] < b.shoulder * 0.6;
  let [best, least] = [none, Number.POSITIVE_INFINITY];
  for (let i = 0; i <= 50; i++) {
    const s = i / 50;
    const [bend, kneel] = [1.05 * s, isLow ? 1.5 * ease(s * 1.2) : 0];
    const drop = isSeated ? b.sits : roomBelow(figure, kneel, -kneel);
    let missing = 0;
    const ways = hands.map(({ at, side }) => {
      const shoulder = add(turnX([side * b.wide, b.shoulder - b.hips, 0], bend), [
        0,
        b.hips - drop,
        0,
      ]);
      const to = less(at, shoulder);
      missing = Math.max(missing, far(to) - b.arm);
      return turnX(unit(to), -bend);
    });
    // What is too far away is pointed at, and nobody folds up for it.
    if (missing >= least - 0.001 && missing > 0) continue;
    least = missing;
    best = {
      ...{ bend, kneel, drop, nod: 0 },
      left: left ? ways[0]! : none.left,
      right: right ? ways.at(-1)! : none.right,
    };
    if (missing <= 0) break;
  }
  return best;
}

/** How far before a point an animal stops, so that its mouth is there. */
export function nearOf(figure: FourLegged, high: number) {
  const { nod, bend } = reachFor(figure, { right: [0, high / figure.size, 1] });
  return mouthAt(figure, restOf({ nod, bend }))[2];
}

const restOf = ({ nod = 0, bend = 0 }): Pose => ({
  ...{ at: [0, 0, 0], yaw: 0, lean: 0, tilt: 0, size: 1, squash: 1, bend },
  ...{ armL: [0, -1, 0], armR: [0, -1, 0], legL: 0, legR: 0, head: [0, nod, 0], eyes: [0, 0] },
  face: { open: 1, worry: 0, lift: 0, pupil: 1, smile: 0, talk: 0, doubt: 0 },
  ...{ glow: 0, glowColour: "#ffffff", hidden: false, t: 0, pace: 0 },
});
