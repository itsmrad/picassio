import * as THREE from "three";
import type { PlannedShot } from "../plan.ts";
import { buildSet, joined, type StageSet, words } from "../set.ts";
import { hashOf, seeded } from "../sums.ts";
import { SHADOWS } from "../toy.ts";
import { ball, box, foliage, moved, type Piece, tube, type Way } from "../worlds/blocks.ts";
import { pieceMesh } from "../worlds/build.ts";
import { farAway } from "../worlds/far.ts";
import {
  airOf,
  BEAT,
  type Course,
  groundAt,
  hueOf,
  inSight,
  isRunning,
  obstacleAt,
  platformOf,
  SPEED,
  standsOn,
  startOf,
} from "./course.ts";

/** Draws the part of a course that can be seen, second by second. */

const WHITE = "#fff8ea";
/** So deep under the course lies a sea of cloud. */
const DEEP = -13;
const hsl = (hue: number, full: number, light: number) =>
  `#${new THREE.Color().setHSL((((hue % 360) + 360) % 360) / 360, full, light).getHexString()}`;

/** One stretch of ground with its edge, and a column that carries it. */
function ground(name: string, i: number): Piece[] {
  const { from, to, x, up, wide } = platformOf(name, i);
  const [long, z] = [to - from, -(from + to) / 2];
  const hue = hueOf(name, i);
  const [top, side, edge] = [hsl(hue, 0.72, 0.6), hsl(hue + 12, 0.6, 0.44), hsl(hue, 0.85, 0.76)];
  const tiles = Math.max(1, Math.round(long / 2.2));
  return [
    box([wide, 0.5, long], [x, up - 0.27, z], top),
    box([wide + 0.24, 0.34, long + 0.1], [x, up - 0.5, z], side),
    // Light and dark by turns, so that the speed is seen on the ground.
    ...Array.from({ length: tiles }, (_, n) => n)
      .filter((n) => n % 2 === 0)
      .map((n) =>
        box(
          [wide - 0.5, 0.05, (long / tiles) * 0.9],
          [x, up - 0.02, -(from + ((n + 0.5) * long) / tiles)],
          edge,
        ),
      ),
    ...[-1, 1].map((s) => box([0.16, 0.16, long], [x + s * (wide / 2 - 0.08), up + 0.03, z], WHITE)),
    tube([wide * 0.5, 14, wide * 0.5], [x, up - 7.6, z], side),
  ];
}

/** What stands on the way, between the start of an obstacle and its end. */
function obstacle(name: string, i: number): Piece[] {
  const kind = obstacleAt(name, i);
  const { x, up } = groundAt(name, i - 1);
  const z = -(startOf(i) + (airOf(kind) * SPEED) / 2);
  const [red, yellow] = ["#f0483e", "#ffc93c"];
  const posts = (high: number, wide = 2.35) =>
    [-wide, wide].flatMap((s) => [
      tube([0.34, high, 0.34], [x + s, up + high / 2, z], WHITE),
      ball([0.56, 0.56, 0.56], [x + s, up + high + 0.12, z], yellow),
    ]);
  const bar = (y: number, high: number) =>
    Array.from({ length: 8 }, (_, n) =>
      box([0.55, high, 0.42], [x - 1.93 + n * 0.55, up + y, z], n % 2 ? WHITE : red),
    );
  if (kind === "hurdle") return [...posts(1.25), ...bar(0.75, 0.5)];
  if (kind === "slide") return [...posts(3.4), ...bar(2.95, 1.2)];
  if (kind === "hammer") return [...posts(7.2, 2.7), box([5.8, 0.4, 0.5], [x, up + 7.2, z], red)];
  if (kind === "bounce") {
    const at = -(startOf(i) - 0.1);
    return [
      tube([2.3, 0.3, 2.3], [x, up + 0.08, at], "#3a3f63"),
      tube([1.9, 0.34, 1.9], [x, up + 0.1, at], "#53e0c8"),
      tube([0.9, 0.36, 0.9], [x, up + 0.11, at], WHITE),
    ];
  }
  return [];
}

/** Islands and houses beside the course. They change every eight seconds. */
const KINDS = ["orchard", "town", "toys", "woods"] as const;
function beside(name: string, i: number): Piece[] {
  const random = seeded(`${name}/beside/${i}`);
  const z = -(startOf(i) + (random() * BEAT * SPEED) / 2);
  const kind = KINDS[Math.floor(i / 8 + 400 + (hashOf(name) % 4)) % 4]!;
  return [-1, 1].flatMap((s): Piece[] => {
    const far = 8.5 + random() * 5;
    const size = 0.8 + random() * 0.5;
    const at: Way = [s * far, -1.5 - random() * 2.5, z - random() * 3];
    const further: Way = [s * (20 + random() * 16), -6 + random() * 5, z];
    const hue = hueOf(name, i) + 150 + s * 40;
    return [
      ...moved(island(kind, size, random, hue), at),
      ...moved(tower(4 + random() * 9, hsl(hue + 30, 0.42, 0.68), random), further),
    ];
  });
}
function island(
  kind: (typeof KINDS)[number],
  s: number,
  random: () => number,
  hue: number,
): Piece[] {
  const grass = kind === "toys" ? hsl(hue, 0.6, 0.66) : "#7cc45a";
  const land = [
    box([6 * s, 0.7, 5.2 * s], [0, -0.35, 0], grass, kind === "toys" ? "plastic" : "grass"),
    box([5 * s, 1.3, 4.2 * s], [0, -1.3, 0], "#b98a5a"),
    box([3.2 * s, 1.5, 2.6 * s], [0, -2.6, 0], "#9a6f47"),
  ];
  const spots: Way[] = [
    [-1.5 * s, 0, -0.9 * s],
    [1.3 * s, 0, 0.5 * s],
    [0.2 * s, 0, -1.6 * s],
  ];
  const leaves = ["#4fa03c", "#66b04a", "#f29ab8", "#ffb347"];
  const tree = (at: Way) => {
    const [high, tone] = [1.4 + random() * 0.8, leaves[Math.floor(random() * 4)]!];
    return moved(
      [
        tube([0.34, high, 0.34], [0, high / 2, 0], "#7a5232", "wood"),
        foliage([2.1, 2, 2.1], [0, high + 0.8, 0], tone, "leaves"),
      ],
      at,
    );
  };
  const pine = (at: Way) =>
    moved(
      [
        tube([0.3, 0.9, 0.3], [0, 0.45, 0], "#6b4a2c", "wood"),
        ...[0, 1, 2].map(
          (n): Piece => ({
            ...{ shape: "cone", size: [2 - n * 0.5, 1.4, 2 - n * 0.5], at: [0, 1.4 + n * 0.8, 0] },
            ...{ colour: ["#2f7d4f", "#3b9160", "#4aa56f"][n]!, material: "plastic" },
          }),
        ),
      ],
      at,
    );
  const house = (at: Way, n: number) => {
    const [w, h] = [2.1, 2 + random() * 1.4];
    const wall = hsl(hue + n * 70, 0.5, 0.74);
    return moved(
      [
        box([w, h, 2], [0, h / 2, 0], wall),
        {
          ...{ shape: "roof", size: [w + 0.5, 1.2, 2.5], at: [0, h + 0.6, 0] },
          ...{ colour: "#d8553f", material: "shingles" },
        },
        box([0.5, 0.95, 0.06], [0.4, 0.48, 1.02], "#6b4a2c"),
        box([0.5, 0.5, 0.06], [-0.45, h * 0.6, 1.02], "#ffe39a", "glow"),
      ],
      at,
    );
  };
  const toyOf = (at: Way, n: number) => {
    const tone = hsl(hue + 60 + n * 100, 0.75, 0.6);
    return moved(
      n % 2
        ? [
            ball([2, 2, 2], [0, 1, 0], tone),
            { shape: "ring", size: [2.1, 2.1, 0.3], at: [0, 1, 0], colour: WHITE, material: "plastic" },
          ]
        : [
            box([1.7, 1.7, 1.7], [0, 0.85, 0], tone),
            box([1.1, 1.1, 1.1], [0.1, 2.25, 0], hsl(hue + 200, 0.75, 0.62)),
          ],
      at,
    );
  };
  const make = { orchard: tree, woods: pine, town: house, toys: toyOf }[kind];
  return [...land, ...spots.flatMap((at, n) => make(at, n))];
}
function tower(high: number, tone: string, random: () => number): Piece[] {
  const wide = 3 + random() * 3;
  return [
    box([wide, high + 8, wide], [0, high / 2 - 4, 0], tone),
    box([wide + 0.5, 0.5, wide + 0.5], [0, high, 0], WHITE),
    ...[0.35, 0.62, 0.86].map((k) =>
      box([wide + 0.06, 0.5, wide * 0.7], [0, high * k, 0], "#dff3ff"),
    ),
  ];
}

type Stretch = { root: THREE.Group; ball?: THREE.Object3D };
/** Building takes longer than drawing, and the next shot sees most of the same course. */
const known = new Map<string, Stretch>();
const MOST_KNOWN = 60;
function stretch(name: string, i: number): Stretch {
  const key = `${name}/${i}`;
  const old = known.get(key);
  if (old) return old;
  if (known.size >= MOST_KNOWN) {
    const [first, { root }] = known.entries().next().value!;
    root.traverse((it) => it instanceof THREE.Mesh && it.geometry.dispose());
    known.delete(first);
  }
  const root = new THREE.Group();
  const near = new THREE.Group();
  near.add(...[...ground(name, i), ...obstacle(name, i)].map((piece) => pieceMesh(piece)));
  root.add(joined(near));
  const away = new THREE.Group();
  away.add(...farAway(beside(name, i)));
  away.traverse((it) => (it.castShadow = false));
  root.add(away);
  const made: Stretch = { root };
  if (obstacleAt(name, i) === "hammer") {
    const { x, up } = groundAt(name, i - 1);
    const swing = new THREE.Group();
    const hung = new THREE.Group();
    hung.add(
      ...[
        tube([0.16, 4.6, 0.16], [0, -2.3, 0], "#8790a0", "metal"),
        ball([1.9, 1.9, 1.9], [0, -5, 0], "#5b4fd6"),
        ball([1, 1, 2.1], [0, -5, 0], "#ffc93c"),
      ].map((piece) => pieceMesh(piece)),
    );
    swing.add(joined(hung));
    swing.position.set(x, up + 7, -(startOf(i) + (airOf("hammer") * SPEED) / 2));
    root.add(swing);
    made.ball = swing;
  }
  root.traverse((it) => it instanceof THREE.Mesh && it.castShadow && it.layers.enable(SHADOWS));
  known.set(key, made);
  return made;
}

/** The ball is far to the side when the runner comes through, and swings back right after them. */
const swingAt = (i: number, time: number) => {
  const passes = startOf(i) / SPEED + airOf("hammer") / 2;
  return (i % 2 ? 1 : -1) * 0.95 * Math.cos((time - passes) * Math.PI * 1.1);
};

/** A board over the course with a few words, which the runner comes under. */
const GATE = { ahead: 15, high: 6.6 };
function gate(text: string, tone: string) {
  const root = new THREE.Group();
  const pieces = [
    ...[-3.3, 3.3].map((s) => tube([0.4, 12, 0.4], [s, 1.4, 0], WHITE)),
    box([7.4, 2.3, 0.4], [0, GATE.high, 0], tone),
    box([7, 1.9, 0.44], [0, GATE.high, 0.02], "#fffdf5"),
  ];
  root.add(joined(new THREE.Group().add(...pieces.map((piece) => pieceMesh(piece)))));
  const written = words(text.toUpperCase(), 6.4, "#1c1a2b", 1.6);
  written.position.set(0, GATE.high, 0.27);
  root.add(written);
  return root;
}

/** The world of a shot on a course. It moves towards the runner, who stays where they are. */
export function buildCourse(shot: PlannedShot): StageSet {
  const { name, start } = shot.course as Course;
  // An open place without its floor.
  const set = buildSet(
    { ...shot.place, from: undefined, inside: false, scatter: [], props: [], ground: "paving" },
    shot.placeId,
  );
  for (const it of set.root.children) if (it.userData.isFloor) it.visible = false;
  const course = new THREE.Group();
  set.root.add(course);
  const cloud = new THREE.Mesh(
    new THREE.CircleGeometry(69, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color("#eaf6ff"), fog: true }),
  );
  cloud.position.y = DEEP;
  set.root.add(cloud);
  const signs = (shot.effects ?? [])
    .filter(({ show }) => show === "sign")
    .map(({ text = "", at }) => {
      const z = -((start + at) * SPEED + GATE.ahead);
      const up = groundAt(name, Math.floor(-z / SPEED / BEAT)).up;
      const root = gate(text, hsl(hueOf(name, Math.round(start)) + 180, 0.7, 0.55));
      root.position.set(0, up, z);
      return root;
    });
  const blocks = Object.keys(shot.cast)
    .filter((id) => !isRunning(shot.people[id]))
    .map((id) => {
      const { x, z, up } = standsOn(shot, id, 0);
      const tone = hsl(hueOf(name, Math.round(start)) + 60, 0.6, 0.62);
      const pieces = [
        box([2.3, 0.5, 2.3], [0, -0.27, 0], WHITE),
        box([2.1, 14, 2.1], [0, -7.4, 0], tone),
      ];
      const root = joined(new THREE.Group().add(...pieces.map((piece) => pieceMesh(piece))));
      root.position.set(x, up, z - start * SPEED);
      return root;
    });
  const before = set.root.userData.live;
  set.root.userData.live = (t: number, eye: THREE.Vector3, look: THREE.Vector3, scene: unknown) => {
    before?.(t, eye, look, scene);
    course.position.z = t * SPEED;
    course.clear();
    for (const i of inSight(t)) {
      const { root, ball: hammer } = stretch(name, i);
      if (hammer) hammer.rotation.z = swingAt(i, t);
      course.add(root);
    }
    course.add(...signs, ...blocks);
  };
  return set;
}
