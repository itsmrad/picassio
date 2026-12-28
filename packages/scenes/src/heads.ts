import * as THREE from "three";
import { dark, path } from "./clothes.ts";
import { drawnBox, mixed, type Pen, type Side } from "./drawn.ts";
import {
  drawEyes,
  drawFangs,
  drawMouth,
  type EyePlan,
  line,
  living,
  shiningEyes,
} from "./faces.ts";
import { group, mesh, paint } from "./parts.ts";
import type { Pose } from "./pose.ts";
import type { HEADS } from "./schema.ts";
import { sheet, solid } from "./sculpt.ts";
import { clamp, seeded } from "./sums.ts";

/** Heads of animals and of a robot, on four legs or on two. Lengths in heads, from the neck up. */

export type Kind = Exclude<(typeof HEADS)[number], "human">;
interface Snout {
  wide: number;
  high: number;
  long: number;
  /** A long one opens, so that a word is seen from the side too. */
  jaw?: boolean;
}
interface Beast {
  /** Fur and belly, when nobody chose them. */
  colours: [string, string];
  nose: string;
  snout: Snout;
  ears: { kind: "point" | "round" | "hang" | "tall" | "none"; size: [number, number] };
  tail: [number, number];
  /** How thick a tail is in its middle, and how far it bends up. */
  bush?: number;
  curl?: number;
  tip?: string | "belly";
  /** The colour of feet and hands. */
  socks?: string | "belly";
  fangs?: boolean;
  horns?: boolean;
}
const SHORT = { wide: 0.5, high: 0.4, long: 0.12 };
export const BEASTS: Record<Kind, Beast> = {
  dog: {
    ...{ colours: ["#b87a3e", "#f6e8d2"], nose: "#1d1614", socks: "belly" },
    snout: { wide: 0.5, high: 0.36, long: 0.3, jaw: true },
    ears: { kind: "hang", size: [0.3, 0.62] },
    ...{ tail: [0.17, 0.62], curl: 1.1 },
  },
  cat: {
    ...{ colours: ["#6f7480", "#f0ece6"], nose: "#e08488", socks: "belly" },
    snout: { ...SHORT, wide: 0.44, high: 0.32 },
    ears: { kind: "point", size: [0.44, 0.44] },
    ...{ tail: [0.13, 1.1], curl: 1.4 },
  },
  wolf: {
    ...{ colours: ["#5a6270", "#c9ced6"], nose: "#15161a", socks: "belly", fangs: true },
    snout: { wide: 0.46, high: 0.34, long: 0.42, jaw: true },
    ears: { kind: "point", size: [0.36, 0.46] },
    ...{ tail: [0.24, 0.95], bush: 1.5, curl: -0.15, tip: "belly" },
  },
  fox: {
    ...{ colours: ["#e0702a", "#fbf0e2"], nose: "#1a1414", socks: "#33211c" },
    snout: { wide: 0.38, high: 0.3, long: 0.36, jaw: true },
    ears: { kind: "point", size: [0.44, 0.54] },
    ...{ tail: [0.26, 1.1], bush: 1.7, curl: 0.5, tip: "belly" },
  },
  bear: {
    ...{ colours: ["#7a4a2a", "#dcb88c"], nose: "#1d1614" },
    snout: { ...SHORT, high: 0.42, long: 0.2 },
    ears: { kind: "round", size: [0.36, 0.36] },
    tail: [0.26, 0.1],
  },
  rabbit: {
    ...{ colours: ["#d9cdbf", "#ffffff"], nose: "#e58b94", socks: "belly" },
    snout: { ...SHORT, wide: 0.42, high: 0.34 },
    ears: { kind: "tall", size: [0.27, 0.95] },
    tail: [0.34, 0.1],
  },
  cow: {
    ...{ colours: ["#f4efe6", "#eebfb4"], nose: "#7a4a48", socks: "#3a2c2a", horns: true },
    snout: { wide: 0.76, high: 0.44, long: 0.2 },
    ears: { kind: "round", size: [0.46, 0.24] },
    ...{ tail: [0.09, 0.9], curl: -0.7, tip: "#3a2c2a" },
  },
  pig: {
    ...{ colours: ["#f0a5a8", "#f8c8c4"], nose: "#c2646c", socks: "#b8606a" },
    snout: { wide: 0.46, high: 0.36, long: 0.18 },
    ears: { kind: "point", size: [0.34, 0.3] },
    ...{ tail: [0.09, 0.32], curl: 2.4 },
  },
  horse: {
    ...{ colours: ["#8f5c34", "#e6cba6"], nose: "#3a2a26", socks: "#3a2620" },
    snout: { wide: 0.5, high: 0.4, long: 0.5, jaw: true },
    ears: { kind: "point", size: [0.24, 0.38] },
    ...{ tail: [0.2, 1.05], bush: 1.3, curl: -0.8 },
  },
  mouse: {
    ...{ colours: ["#a59a94", "#ecdfd4"], nose: "#e58b94", socks: "#e8b0a8" },
    snout: { ...SHORT, wide: 0.36, high: 0.3, long: 0.16 },
    ears: { kind: "round", size: [0.62, 0.62] },
    ...{ tail: [0.07, 1], curl: 0.9, tip: "#e8b0a8" },
  },
  bird: {
    ...{ colours: ["#2f8fd8", "#fdf3dc"], nose: "#f2a01e", socks: "#f2a01e" },
    snout: { wide: 0.32, high: 0.2, long: 0.32, jaw: true },
    ears: { kind: "none", size: [0, 0] },
    ...{ tail: [0.3, 0.5], curl: 0.3 },
  },
  monkey: {
    ...{ colours: ["#7a4a2c", "#ecc498"], nose: "#5a3524", socks: "belly" },
    snout: { wide: 0.62, high: 0.44, long: 0.12 },
    ears: { kind: "round", size: [0.42, 0.42] },
    ...{ tail: [0.1, 1.2], curl: 1.9 },
  },
  dinosaur: {
    ...{ colours: ["#4fa04a", "#e6e2a0"], nose: "#2c5c2a", fangs: true },
    snout: { wide: 0.66, high: 0.34, long: 0.44, jaw: true },
    ears: { kind: "none", size: [0, 0] },
    ...{ tail: [0.34, 1.05], bush: 1, curl: -0.1 },
  },
  robot: {
    ...{ colours: ["#b9c4cf", "#5fe3ff"], nose: "#5fe3ff" },
    snout: { wide: 0, high: 0, long: 0 },
    ears: { kind: "none", size: [0, 0] },
    tail: [0, 0],
  },
};

export const HEAD = { w: 1.12, h: 1, d: 0.92, low: -0.15 };
const EYES: EyePlan = { y: 0.4, apart: 0.215, rx: 0.062, ry: 0.108 };

export interface BeastLooks {
  kind: Kind;
  fur: string;
  belly: string;
  eyes: string;
  extras?: readonly string[];
}

/** Short hair, all one way, and less light at the edges. */
export function fur(pen: Pen, w: number, h: number, colour: string, seed: string) {
  const random = seeded(seed);
  pen.fillStyle = colour;
  pen.fillRect(0, 0, w, h);
  for (let i = 0; i < 420 * w * h; i++) {
    const [x, y, long] = [random() * w, random() * h, 0.025 + random() * 0.04];
    path(
      pen,
      [x, y, x + (random() - 0.5) * 0.02, y + long],
      random() > 0.5 ? "rgba(255,255,255,.12)" : "rgba(20,8,4,.12)",
      0.007,
    );
  }
  const across = pen.createLinearGradient(0, 0, w, 0);
  for (const [k, a] of [
    [0, 0.2],
    [0.13, 0],
    [0.87, 0],
    [1, 0.2],
  ] as const)
    across.addColorStop(k, `rgba(12,4,10,${a})`);
  pen.fillStyle = across;
  pen.fillRect(0, 0, w, h);
}
const blob = (pen: Pen, colour: string, points: number[]) => {
  pen.fillStyle = colour;
  pen.beginPath();
  pen.moveTo(points[0]!, points[1]!);
  for (let i = 2; i < points.length; i += 4)
    pen.quadraticCurveTo(points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!);
  pen.fill();
};
const spot = (pen: Pen, x: number, y: number, rx: number, ry: number, colour: string, turn = 0) => {
  pen.fillStyle = colour;
  pen.beginPath();
  pen.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
  pen.fill();
};

/** What nature drew on each face. */
function markings(
  { kind, fur: own, belly }: BeastLooks,
  pen: Pen,
  side: Side,
  w: number,
  h: number,
) {
  const mid = w / 2;
  const deep = dark(own, 0.45);
  const both = (one: (s: number) => void) => [-1, 1].forEach(one);
  if (side === "front")
    switch (kind) {
      case "fox":
      case "wolf":
        // White cheeks that run up beside the nose.
        both((s) =>
          blob(pen, belly, [
            ...[mid, h, mid + s * 0.02, 0.62, mid + s * 0.1, 0.62],
            ...[mid + s * 0.34, 0.6, mid + s * 0.57, 0.52, mid + s * 0.5, h * 0.9, mid, h],
          ]),
        );
        if (kind === "wolf") {
          blob(pen, deep, [mid - 0.1, 0, mid, 0.5, mid + 0.1, 0, mid, 0, mid - 0.1, 0]);
          both((s) => spot(pen, mid + s * 0.22, 0.2, 0.07, 0.035, belly, s * 0.3));
        }
        return;
      case "dog":
        blob(pen, belly, [
          ...[mid - 0.07, 0, mid - 0.05, 0.4, mid - 0.32, 0.66],
          ...[mid - 0.3, h, mid, h, mid + 0.3, h, mid + 0.32, 0.66],
          ...[mid + 0.05, 0.4, mid + 0.07, 0],
        ]);
        return spot(pen, mid + 0.24, 0.4, 0.18, 0.2, deep, 0.2);
      case "cat":
        blob(pen, belly, [
          ...[mid, 0.5, mid - 0.32, 0.6, mid - 0.3, h, mid, h, mid + 0.3, h],
          ...[mid + 0.32, 0.6, mid, 0.5],
        ]);
        for (const x of [-0.13, 0, 0.13])
          line(pen, 0.045, deep, [mid + x, 0, mid + x * 0.8, x ? 0.15 : 0.2]);
        both((s) => {
          for (const y of [0.6, 0.7])
            line(pen, 0.035, deep, [mid + s * 0.56, y, mid + s * 0.4, y + 0.02]);
          for (const y of [-0.04, 0.03, 0.1])
            line(pen, 0.009, "rgba(255,255,255,.85)", [
              ...[mid + s * 0.26, 0.72 + y * 0.5, mid + s * 0.52, 0.7 + y * 1.4],
            ]);
        });
        return;
      case "monkey":
        both((s) => spot(pen, mid + s * 0.19, 0.42, 0.25, 0.27, belly));
        return spot(pen, mid, 0.72, 0.4, 0.27, belly);
      case "bear":
      case "mouse":
        both((s) => spot(pen, mid + s * 0.34, 0.64, 0.11, 0.07, mixed(own, "#e0605a", 0.28)));
        return;
      case "rabbit":
        spot(pen, mid, 0.86, 0.42, 0.28, belly);
        both((s) => spot(pen, mid + s * 0.36, 0.62, 0.1, 0.06, "#f3b3b4"));
        return;
      case "cow":
        blob(pen, "#3a2c2a", [mid + 0.12, 0, mid + 0.06, 0.6, mid + 0.5, 0.62, w, 0.5, w, 0]);
        return;
      case "pig":
        both((s) => spot(pen, mid + s * 0.38, 0.62, 0.1, 0.065, mixed(own, "#e0405a", 0.4)));
        return;
      case "horse":
        return blob(pen, belly, [
          mid - 0.09,
          0.08,
          mid,
          0,
          mid + 0.09,
          0.08,
          mid + 0.12,
          0.6,
          mid,
          h,
          mid - 0.12,
          0.6,
          mid - 0.09,
          0.08,
        ]);
      case "bird":
        both((s) => spot(pen, mid + s * 0.23, 0.5, 0.25, 0.3, belly));
        spot(pen, mid, 0.86, 0.36, 0.2, belly);
        both((s) => spot(pen, mid + s * 0.4, 0.68, 0.08, 0.055, "#f08a5a"));
        return;
      case "dinosaur":
        for (const [x, y, r] of [
          [-0.4, 0.14, 0.06],
          [-0.27, 0.07, 0.04],
          [0.38, 0.1, 0.05],
          [0.44, 0.24, 0.035],
          [-0.47, 0.6, 0.05],
          [0.46, 0.62, 0.06],
        ])
          spot(pen, mid + x!, y!, r!, r! * 0.8, deep);
        return;
    }
  if (kind === "cat" && side !== "front")
    for (const y of [0.2, 0.38, 0.56])
      line(pen, 0.05, deep, [w * 0.2, y, w / 2, y + 0.05, w * 0.8, y]);
  if (kind === "cow" && side === "side") spot(pen, w * 0.6, 0.35, 0.25, 0.28, "#3a2c2a", 0.4);
  if ((kind === "fox" || kind === "wolf" || kind === "rabbit") && side === "side") {
    pen.fillStyle = belly;
    pen.beginPath();
    pen.moveTo(0, h);
    pen.quadraticCurveTo(w / 2, h * 0.72, w, h);
    pen.fill();
  }
  if (kind === "dinosaur")
    for (const [x, y, r] of [
      [0.2, 0.2, 0.07],
      [0.5, 0.35, 0.05],
      [0.72, 0.16, 0.06],
      [0.35, 0.62, 0.05],
    ])
      spot(pen, x! * w, y! * h, r!, r! * 0.8, deep);
}

/** A robot is a box of metal with a screen, and its face is light on the screen. */
function robotHead({ fur: metal, belly: ink, eyes }: BeastLooks) {
  const steel = paint(metal, "metal");
  const second = paint(dark(metal, 0.45), "metal");
  const head = drawnBox(
    [HEAD.w, HEAD.h, HEAD.d],
    `robot${metal}`,
    (pen, side, w, h) => {
      pen.fillStyle = metal;
      pen.fillRect(0, 0, w, h);
      const shade = pen.createLinearGradient(0, 0, 0, h);
      shade.addColorStop(0, "rgba(255,255,255,.3)");
      shade.addColorStop(0.5, "rgba(255,255,255,0)");
      shade.addColorStop(1, "rgba(10,10,30,.25)");
      pen.fillStyle = shade;
      pen.fillRect(0, 0, w, h);
      if (side === "front") return;
      path(
        pen,
        [0.1, 0.12, w - 0.1, 0.12, w - 0.1, h - 0.12, 0.1, h - 0.12, 0.1, 0.12],
        dark(metal, 0.4),
        0.014,
      );
      for (const x of [0.16, w - 0.16])
        for (const y of [0.18, h - 0.18]) spot(pen, x, y, 0.024, 0.024, dark(metal, 0.5));
      for (const y of [0.4, 0.48, 0.56])
        path(pen, [w * 0.32, y, w * 0.68, y], dark(metal, 0.6), 0.03);
    },
    { round: 0.13 },
  );
  head.position.y = HEAD.low + HEAD.h / 2;
  const looks = { skin: "#10202c", eyes, hairColour: ink, ink };
  const screen = living(new THREE.PlaneGeometry(0.98, 0.8), [0.98, 0.8], (pen, pose) => {
    pen.fillStyle = "#0b161f";
    pen.beginPath();
    pen.roundRect(-0.48, 0.01, 0.96, 0.78, 0.15);
    pen.fill();
    pen.fillStyle = "rgba(120,220,255,.07)";
    for (let y = 0.03; y < 0.78; y += 0.03) pen.fillRect(-0.47, y, 0.94, 0.011);
    drawEyes(pen, looks, pose, { y: 0.32, apart: 0.2, rx: 0.07, ry: 0.105 });
    drawMouth(pen, pose.face, 0.58, 1.6, ink);
  });
  screen.plate.position.set(0, HEAD.low + HEAD.h / 2, HEAD.d / 2 + 0.004);
  const bulb = mesh("sphere", [0.15, 0.15, 0.15], [0, 1.2, 0], paint(ink, "glow"));
  const root = group(
    head,
    screen.plate,
    mesh("cylinder", [0.045, 0.3, 0.045], [0, 1, 0], second),
    mesh("cylinder", [0.2, 0.06, 0.2], [0, 0.88, 0], second),
    bulb,
    ...[-1, 1].flatMap((s) => {
      const ear = mesh("cylinder", [0.34, 0.12, 0.34], [s * 0.6, 0.35, 0], second);
      const cap = mesh("cylinder", [0.2, 0.1, 0.2], [s * 0.67, 0.35, 0], steel);
      ear.rotation.z = cap.rotation.z = Math.PI / 2;
      return [ear, cap];
    }),
  );
  return {
    root,
    show(pose: Pose) {
      screen.show(pose);
      bulb.scale.setScalar(1 + 0.25 * pose.face.talk);
    },
    hand: put(new THREE.Group(), 0, 0, 0.6),
  };
}

const put = <T extends THREE.Object3D>(it: T, x: number, y: number, z: number) => {
  it.position.set(x, y, z);
  return it;
};

export function beastHead(looks: BeastLooks, hasHat = false) {
  if (looks.kind === "robot") return robotHead(looks);
  const { kind, fur: own, belly } = looks;
  const s = BEASTS[kind];
  const [coat, pale, deep] = [own, belly, dark(own, 0.45)].map((c) => paint(c, "cloth")) as [
    THREE.Material,
    THREE.Material,
    THREE.Material,
  ];
  const head = drawnBox(
    [HEAD.w, HEAD.h, HEAD.d],
    `head${kind}${own}${belly}`,
    (pen, side, w, h) => {
      fur(pen, w, h, own, `${kind}${side}`);
      markings(looks, pen, side, w, h);
    },
    { round: 0.2 },
  );
  head.position.y = HEAD.low + HEAD.h / 2;
  const root = group(head);

  const plan = kind === "bird" ? { ...EYES, y: 0.42, apart: 0.235 } : EYES;
  const eyes = living(new THREE.PlaneGeometry(1, HEAD.h), [1, HEAD.h], (pen, pose) =>
    drawEyes(pen, { ...looks, skin: own, hairColour: dark(own, 0.7) }, pose, plan),
  );
  eyes.plate.position.set(0, HEAD.low + HEAD.h / 2, HEAD.d / 2 + 0.004);
  const top = HEAD.low + HEAD.h;
  const lights = shiningEyes(
    (side) => new THREE.Vector3(side * plan.apart, top - plan.y, HEAD.d / 2),
    0.085,
  );
  root.add(eyes.plate, ...lights.both);

  // The snout, a nose on its end, and a mouth that is drawn, or a jaw that opens.
  const { wide, high, long, jaw } = s.snout;
  const drawn: { show(pose: Pose): void }[] = [];
  const isBeak = kind === "bird";
  const isPale = !["horse", "dinosaur", "bird", "pig"].includes(kind);
  const skin = isBeak
    ? paint(s.nose)
    : isPale
      ? pale
      : kind === "pig"
        ? paint(mixed(own, s.nose, 0.3), "cloth")
        : coat;
  const y = kind === "monkey" ? 0.1 : 0.09;
  const front = HEAD.d / 2;
  const chin = new THREE.Group();
  if (isBeak) {
    const beak = (up: number) =>
      solid(
        sheet(
          (u, v) => {
            const a = u * Math.PI * 2;
            const r = (1 - v ** 1.5) * 0.5;
            const flat = Math.sin(a) * up > 0 ? 1 : 0.12;
            return [
              Math.cos(a) * r * wide * 1.3,
              Math.sin(a) * r * high * (up > 0 ? 1.7 : 1.1) * flat - v * v * 0.05 * up,
              v * long * (up > 0 ? 1.12 : 0.92),
            ];
          },
          [20, 10],
        ),
        paint(up > 0 ? s.nose : dark(s.nose, 0.18)),
      );
    root.add(put(beak(1), 0, y, front - 0.03));
    chin.add(beak(-1));
    put(chin, 0, y, front - 0.03);
    chin.add(
      mesh("box", [wide * 0.5, 0.03, long * 0.5], [0, 0.01, long * 0.3], paint("#d9525a"), 0.01),
    );
    root.add(chin);
  } else {
    const upper = jaw ? high * 0.68 : high;
    const at = jaw ? y + high * 0.16 : y;
    root.add(
      mesh(
        "box",
        [wide, upper, long + 0.1],
        [0, at, front + long / 2 - 0.05],
        skin,
        Math.min(0.13, upper * 0.45),
      ),
    );
    if (jaw) {
      // Dark inside, with a tongue, seen only when it opens.
      const low = [wide * 0.86, high * 0.32, long * 0.92 + 0.1] as const;
      chin.add(
        mesh(
          "box",
          low,
          [0, -low[1] / 2, low[2] / 2 - 0.05],
          isPale
            ? paint(dark(belly, 0.06), "cloth")
            : paint(kind === "dinosaur" ? belly : dark(own, 0.12), "cloth"),
          0.05,
        ),
        mesh(
          "box",
          [low[0] * 0.72, 0.02, low[2] * 0.8],
          [0, 0.003, low[2] / 2 - 0.04],
          paint("#5a1218"),
          0.008,
        ),
        mesh(
          "box",
          [low[0] * 0.5, 0.035, low[2] * 0.7],
          [0, 0.016, low[2] / 2 - 0.02],
          paint("#e0606a"),
          0.016,
        ),
      );
      put(chin, 0, y + high * 0.16 - upper / 2 + 0.005, front - 0.05);
      root.add(chin);
      if (s.fangs) {
        const tooth = paint("#fffaf0");
        const many = kind === "dinosaur" ? 4 : 1;
        for (const side of [-1, 1])
          for (let i = 0; i < many; i++) {
            const it = mesh(
              "cone",
              [0.055, 0.1, 0.055],
              [side * wide * 0.4, at - upper / 2 - 0.03, front + long * (0.85 - i * 0.22)],
              tooth,
            );
            it.rotation.x = Math.PI;
            root.add(it);
          }
      }
    }
    const tip = front + long;
    const noseAt: [number, number, number] = [
      0,
      at + upper * (kind === "pig" ? 0 : 0.36),
      tip + 0.005,
    ];
    if (kind === "pig" || kind === "cow" || kind === "horse" || kind === "dinosaur")
      for (const side of [-1, 1])
        root.add(
          mesh(
            "sphere",
            [0.075, kind === "pig" ? 0.12 : 0.07, 0.03],
            [side * wide * 0.24, at + upper * (kind === "pig" ? 0.12 : 0.2), tip + 0.002],
            paint(s.nose),
          ),
        );
    else if (kind === "monkey")
      for (const side of [-1, 1])
        root.add(
          mesh(
            "sphere",
            [0.05, 0.035, 0.03],
            [side * 0.05, at + upper * 0.3, tip + 0.002],
            paint(s.nose),
          ),
        );
    else root.add(mesh("sphere", [wide * 0.44, wide * 0.3, 0.13], noseAt, paint(s.nose)));

    // The mouth on the end of the snout.
    const [w, h] = [Math.max(wide, 0.4), Math.max(high, 0.4)];
    const size = jaw ? 1.25 : kind === "monkey" || kind === "cow" ? 1.9 : 1.45;
    const lipsAt = h * (kind === "pig" ? 0.76 : jaw ? 0.6 : 0.56);
    const lips = living(new THREE.PlaneGeometry(w, h), [w, h], (pen, { face }) => {
      const ink = isPale ? undefined : dark(own, 0.7);
      if (!jaw && !["monkey", "cow", "pig"].includes(kind))
        line(pen, 0.018, ink ?? "#1c1214", [0, h * 0.32, 0, lipsAt - 0.01]);
      // With a jaw only the smile is drawn, and the jaw does the talking.
      const only = jaw && face.talk > 0.12 && !((face.teeth ?? 0) > 0.5);
      drawMouth(pen, only ? { ...face, talk: 0 } : face, lipsAt, size, ink);
      if (s.fangs && !jaw) drawFangs(pen, lipsAt, size);
    });
    put(lips.plate, 0, y, tip + 0.052);
    lips.plate.position.z = tip + 0.004;
    root.add(lips.plate);
    drawn.push(lips);
  }

  const ears = [-1, 1].map((side) => {
    const it = new THREE.Group();
    const [w, tall] = s.ears.size;
    const inner = paint(
      kind === "cat" || kind === "rabbit" || kind === "mouse"
        ? "#f0b0ae"
        : kind === "monkey"
          ? belly
          : mixed(belly, "#c98a7a", 0.2),
      "cloth",
    );
    if (s.ears.kind === "point") {
      const cone = (k: number, z: number, m: THREE.Material) =>
        solid(
          sheet(
            (u, v) => {
              const a = u * Math.PI * 2;
              const r = (1 - v) ** 0.72 * 0.5;
              const thick = Math.cos(a) > 0 ? 0.18 : 0.5;
              return [Math.sin(a) * r * w * k, v * tall * k, Math.cos(a) * r * thick * k * 0.8 + z];
            },
            [24, 8],
          ),
          m,
        );
      it.add(cone(1, 0, coat), cone(0.68, 0.035, inner));
      if (kind === "fox" || kind === "wolf") {
        const end = cone(0.42, 0.012, paint(kind === "fox" ? "#33211c" : dark(own, 0.5), "cloth"));
        end.position.y = tall * 0.6;
        it.add(end);
      }
      put(it, side * (hasHat ? 0.5 : 0.36), top - 0.1, 0);
      it.rotation.z = -side * (hasHat ? 0.75 : 0.18);
    } else if (s.ears.kind === "round") {
      const disc = (k: number, z: number, m: THREE.Material) =>
        mesh("sphere", [w * k, tall * k, 0.2], [side * w * 0.12, tall * 0.3, z], m);
      it.add(disc(1, 0, coat), disc(0.66, 0.045, inner));
      const low = kind === "monkey" || kind === "cow";
      put(it, side * (low ? 0.6 : 0.42), low ? 0.36 : top - 0.08, low ? 0 : 0.02);
      if (kind === "cow") it.rotation.z = -side * 0.35;
    } else if (s.ears.kind === "hang") {
      it.add(mesh("box", [0.14, tall, w], [side * 0.04, -tall * 0.42, 0], deep, 0.065));
      put(it, side * 0.55, top - 0.1, 0.04);
      it.rotation.z = side * 0.2;
    } else if (s.ears.kind === "tall") {
      const half = tall / 2;
      const lobe = (from: number) =>
        group(
          mesh("box", [w, half + 0.08, 0.14], [0, from + half / 2, 0], coat, 0.065),
          mesh("box", [w * 0.55, half + 0.02, 0.03], [0, from + half / 2, 0.065], inner, 0.012),
        );
      const upper = lobe(0);
      upper.position.y = half;
      // One of them hangs over, so that a rabbit is not a fork.
      if (side > 0) upper.rotation.x = 1.5;
      it.add(lobe(0), upper);
      put(it, side * 0.25, top - 0.06, -0.02);
      it.rotation.z = -side * 0.12;
    }
    return it;
  });
  root.add(...ears);
  if (s.horns)
    for (const side of [-1, 1]) {
      const horn = mesh("cone", [0.16, 0.36, 0.16], [side * 0.34, top + 0.1, 0], paint("#efe3c8"));
      horn.rotation.z = -side * 0.5;
      root.add(horn);
    }
  if (kind === "dinosaur")
    root.add(
      ...[0.3, 0.05, -0.2].map((z, i) => put(spike(0.2 + i * 0.04, pale), 0, top - 0.02, z)),
    );
  if (kind === "bird")
    root.add(
      ...[-0.5, 0, 0.5].map((a, i) => {
        const feather = mesh(
          "cone",
          [0.13, 0.36, 0.08],
          [a * 0.16, top + 0.12, -0.02],
          i === 1 ? coat : deep,
        );
        feather.rotation.set(-0.35, 0, -a);
        return feather;
      }),
    );
  if (kind === "horse") {
    // A mane from the forehead down the neck.
    const mane = paint(dark(own, 0.6), "cloth");
    root.add(
      mesh("box", [0.24, 0.26, 0.24], [0, top - 0.02, 0.32], mane, 0.09),
      ...[0, 1, 2, 3].map((i) =>
        mesh(
          "box",
          [0.2, 0.36, 0.24],
          [0, top - 0.08 - i * 0.24, -0.42 - (i % 2) * 0.03],
          mane,
          0.09,
        ),
      ),
    );
  }
  return {
    root,
    hand: put(new THREE.Group(), 0, -0.05, front + long + 0.05),
    show(pose: Pose) {
      eyes.show(pose);
      lights.show(pose);
      for (const it of drawn) it.show(pose);
      // Shut in rest: the jaw lies against the snout.
      chin.rotation.x = clamp(pose.face.talk * 0.62, 0, 0.62) * (jaw ? 1 : 0);
      const sad = pose.face.worry > 0.6 || pose.face.smile < -0.6;
      for (const [i, ear] of ears.entries()) {
        const flick = Math.max(0, Math.sin(pose.t * 1.3 + i * 2)) ** 12 * 0.35;
        ear.rotation.x =
          s.ears.kind === "hang"
            ? Math.sin(pose.t * 9) * 0.18 * pose.pace
            : (sad ? -0.55 : 0) + flick;
      }
    },
  };
}

/** A flat pointed plate, as on the back of a dinosaur. */
export function spike(size: number, m: THREE.Material) {
  const it = mesh("cone", [size * 0.45, size, size * 1.1], [0, size * 0.42, 0], m);
  it.castShadow = true;
  return group(it);
}

/** A tail along a bow. Its foot is at 0, and it goes back from there. */
export function beastTail({ kind, fur: own, belly }: Pick<BeastLooks, "kind" | "fur" | "belly">) {
  const s = BEASTS[kind];
  const [thick, long] = s.tail;
  if (!long) return null;
  const coat = paint(own, "cloth");
  if (long < 0.2)
    return group(
      mesh(
        "sphere",
        [thick, thick, thick],
        [0, 0, -thick * 0.25],
        paint(kind === "rabbit" ? belly : own, "cloth"),
      ),
    );
  const turn = s.curl ?? 0.4;
  // Each step goes on from the last one, turned a little more.
  const steps = 22;
  const spots: [number, number, number][] = [[0, 0, 0]];
  for (let i = 1; i <= steps; i++) {
    const a = turn * (i / steps) * 1.6;
    const [, y, z] = spots[i - 1]!;
    spots.push([0, y + Math.sin(a) * (long / steps), z - Math.cos(a) * (long / steps)]);
  }
  const radius = (k: number) =>
    s.bush
      ? kind === "dinosaur"
        ? thick * 0.62 * (1 - k) ** 0.8 + 0.02
        : (thick / 2) *
          (0.45 + s.bush * Math.sin(Math.min(1, k * 1.08) * Math.PI) ** 0.8) *
          Math.min(1, Math.sqrt((1 - k) * 4))
      : (thick / 2) * (k > 0.98 ? 0.3 : 1);
  const tube = (from: number, to: number, more: number) =>
    sheet(
      (u, v) => {
        const k = from + (to - from) * v;
        const at = Math.min(steps - 1e-6, k * steps);
        const [a, b] = [spots[Math.floor(at)]!, spots[Math.floor(at) + 1]!];
        const f = at % 1;
        const angle = -u * Math.PI * 2;
        const lean = turn * k * 1.6;
        const r = radius(k) + more;
        return [
          Math.cos(angle) * r,
          a[1] + (b[1] - a[1]) * f + Math.sin(angle) * r * Math.cos(lean),
          a[2] + (b[2] - a[2]) * f + Math.sin(angle) * r * Math.sin(lean),
        ];
      },
      [16, 22],
    );
  const it = group(solid(tube(0, 1, 0), coat));
  if (s.tip)
    it.add(
      solid(
        tube(kind === "cow" ? 0.8 : 0.66, 1, kind === "cow" ? 0.05 : 0.008),
        paint(s.tip === "belly" ? belly : s.tip, "cloth"),
      ),
    );
  if (kind === "dinosaur")
    for (let i = 0; i < 4; i++) {
      const [, y, z] = spots[3 + i * 5]!;
      it.add(
        put(
          spike(0.24 - i * 0.04, paint(belly, "cloth")),
          0,
          y + radius((3 + i * 5) / steps) - 0.02,
          z,
        ),
      );
    }
  if (kind === "bird") {
    it.clear();
    for (const a of [-0.3, 0, 0.3]) {
      const feather = mesh(
        "box",
        [0.16, 0.05, long],
        [a * 0.3, 0, -long / 2],
        paint(a ? own : dark(own, 0.3), "cloth"),
        0.02,
      );
      feather.rotation.y = -a;
      it.add(feather);
    }
  }
  return it;
}
