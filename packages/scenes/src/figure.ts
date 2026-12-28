import * as THREE from "three";
import { ANIMAL_SHAPES, isUpright } from "./animals.ts";
import { classic } from "./classic.ts";
import { bendOf, HEAD_BOWS, trunkOf } from "./deeds/limbs.ts";
import { drawnBox, type Pen, type Side } from "./drawn.ts";
import { type Dressed, dressed } from "./dress.ts";
import { drawEyes, drawMouth, living } from "./faces.ts";
import { BEASTS, beastHead, beastTail, fur } from "./heads.ts";
import { group, mesh, paint, partMesh } from "./parts.ts";
import type { Pose, Way } from "./pose.ts";
import type { Animal, Built, Figure, Person } from "./schema.ts";
import { clamp, mix } from "./sums.ts";
import { toy } from "./toy.ts";

/** A figure that stands on the stage. */
export interface Body {
  root: THREE.Group;
  head: THREE.Group;
  hand: THREE.Group;
  /** The middle of the face, seen from the head, and half its width and height. */
  face: { at: THREE.Vector3; half: [number, number] };
  /** How high it is, and half its width, at size 1. */
  height: number;
  reach: number;
  show(pose: Pose): void;
}

const box = (w: number, h: number, d: number, at: Way, m: THREE.Material, round?: number) =>
  mesh("box", [w, h, d], at, m, round);
const at = <T extends THREE.Object3D>(it: T, x: number, y: number, z: number) => {
  it.position.set(x, y, z);
  return it;
};
/** How high the hips of a person of size 1 are. `act.ts` counts with it too. */
const HIPS = 0.78;
const DOWN = new THREE.Vector3(0, -1, 0);
const way = new THREE.Vector3();
/** Points a limb that hangs down. */
const aim = (limb: THREE.Object3D, [x, y, z]: Way) =>
  limb.quaternion.setFromUnitVectors(DOWN, way.set(x, y, z + 1e-4).normalize());
const darker = (colour: string, by: number) =>
  `#${new THREE.Color(colour).multiplyScalar(by).getHexString()}`;

export function buildFigure(figure: Figure): Body {
  if (figure.kind === "person")
    return figure.look === "big-head" ? person(dressed(figure)) : classic(figure, stand);
  if (figure.kind === "built") return built(figure);
  if (!isUpright(figure)) return animal(figure);
  const { animal: head, colour: skin, belly: hairColour, ...own } = figure;
  const { size, eyes, name, collar } = own;
  return classic(
    {
      ...{ kind: "person", look: "classic", outfit: "fur", beard: "none" },
      ...{ head, size, eyes, name, skin, hairColour, hatColour: collar },
      extras: collar ? ["scarf"] : [],
    },
    stand,
  );
}

const WHITE = toy({ colour: "#f6f2e8", gloss: 160, shine: 0.7, edge: 0.4 });
const BLACK = new THREE.MeshBasicMaterial({ color: "#070505" });
const SHINE = new THREE.MeshBasicMaterial({ color: "#ffffff" });
const ball = (r: number, m: THREE.Material, flat: number, z = 0) => {
  const made = mesh("sphere", [2 * r, 2 * r, 2 * r], [0, 0, z], m);
  made.scale.z = flat;
  made.castShadow = false;
  return made;
};

/** Two large eyes with lids and brows, `r` in size and `apart` between their middles. */
function eyes(colour: string, skin: string, r: number, apart: number, brow: string | null) {
  const lid = toy({ colour: darker(skin, 0.84), gloss: 30, shine: 0.3, bothSides: true });
  const half = new THREE.SphereGeometry(r * 1.09, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const own = new THREE.Color(colour);
  const both = [-1, 1].map((side) => {
    const root = at(new THREE.Group(), (side * apart) / 2, 0, 0);
    const iris = toy({ colour, gloss: 120, shine: 0.6, edge: 0.2 });
    const white = ball(r, WHITE, 0.42);
    white.scale.y = 1.12;
    const pupil = ball(r * 0.35, BLACK, 0.3, r * 0.47);
    const shine = ball(r * 0.15, SHINE, 0.4, r * 0.57);
    shine.position.set(r * 0.22, r * 0.27, r * 0.57);
    const look = group(ball(r * 0.6, iris, 0.3, r * 0.35), pupil, shine);
    const cap = (down: boolean) => {
      const m = new THREE.Mesh(half, lid);
      m.receiveShadow = true;
      if (down) m.rotation.x = Math.PI;
      const turn = group(m);
      const flat = group(turn);
      flat.scale.set(1, 1.12, 0.66);
      root.add(flat);
      return turn;
    };
    root.add(white, look);
    const [top, low] = [cap(false), cap(true)];
    const hair = brow
      ? box(r * 1.8, r * 0.4, r * 0.42, [0, r * 1.45, r * 0.45], paint(brow), r * 0.16)
      : null;
    if (hair) root.add(hair);
    return { root, look, pupil, top, low, hair, iris, side };
  });
  const glow = new THREE.Color();
  return {
    root: group(...both.map((e) => e.root)),
    show({ face, eyes: [x, y], glow: on, glowColour }: Pose) {
      for (const e of both) {
        e.look.position.set(x * r * 0.36, y * r * 0.33, 0);
        e.pupil.scale.set(face.pupil, face.pupil, 0.3);
        e.top.rotation.x = -mix(-0.35, 1.3, face.open);
        e.low.rotation.x = mix(0.35, 1.32, face.open);
        if (e.hair) {
          const lift = face.lift + (e.side > 0 ? face.doubt : -face.doubt * 0.4);
          e.hair.position.y = r * mix(1.12, 1.62, clamp(face.open * 0.8 + lift * 0.6, 0, 1.4));
          e.hair.rotation.z = e.side * -0.34 * face.worry;
        }
        glow.set(glowColour);
        const { paint: tone, shines } = e.iris.own;
        tone.value.copy(own).lerp(glow, on);
        shines.value.copy(tone.value).multiplyScalar(mix(0.14, 2.4, on));
      }
    },
  };
}

/** A mouth of blocks: a hole that opens, teeth, and two corners that go up and down. */
function mouth(w: number, fangs: boolean) {
  const dark = toy({ colour: "#3a0d0d", shine: 0 });
  const tooth = paint("#fff7ea");
  const hole = box(w, 1, 0.05, [0, 0, 0], dark, 0.02);
  const teeth = box(w * 0.8, 0.055, 0.05, [0, 0, 0.012], tooth, 0.015);
  const tongue = box(w * 0.5, 0.06, 0.04, [0, 0, 0.012], paint("#c4504a"), 0.02);
  const corners = [-1, 1].map((side) =>
    box(w * 0.3, 0.05, 0.055, [side * w * 0.58, 0, 0], dark, 0.02),
  );
  const root = group(hole, teeth, tongue, ...corners);
  const points = fangs
    ? [-1, 1].map((side) => mesh("cone", [0.07, 0.15, 0.05], [side * w * 0.3, 0, 0.03], tooth))
    : [];
  for (const p of points) p.rotation.x = Math.PI;
  if (points.length) root.add(...points);
  for (const m of root.children) m.castShadow = false;
  return {
    root,
    show({ face: { talk, smile } }: Pose) {
      const open = 0.04 + 0.23 * talk;
      hole.scale.y = open;
      hole.scale.x = 1 + 0.25 * Math.max(0, smile) - 0.18 * talk * (1 - Math.max(0, smile));
      teeth.position.y = open / 2 - 0.03;
      teeth.visible = talk > 0.22;
      tongue.position.y = -open / 2 + 0.03;
      tongue.visible = talk > 0.45;
      for (const [i, c] of corners.entries()) {
        const side = i ? 1 : -1;
        c.position.set(
          side * w * 0.6 * hole.scale.x,
          smile * 0.055 + (smile > 0 ? open * 0.3 : 0),
          0,
        );
        c.rotation.z = side * smile * 0.75;
        c.visible = Math.abs(smile) > 0.08;
      }
      for (const p of points) p.position.y = open / 2 - 0.07;
    },
  };
}

function person(p: Dressed): Body {
  const [skin, hair] = [paint(p.skin), paint(p.hairColour, "plastic")];
  const soft = p.outfit === "robe" || p.outfit === "shawl" || p.outfit === "dress";
  const [top, trim, legs, shoes] = [
    paint(p.top, soft ? "cloth" : "plastic"),
    paint(p.trim),
    paint(p.legs),
    paint(p.shoes),
  ];
  const has = (extra: Person["extras"][number]) => p.extras.includes(extra);
  const [root, body, head] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  const leg = (x: number) =>
    at(
      group(
        box(0.4, 0.68, 0.44, [0, -0.34, 0], legs),
        box(0.42, 0.19, 0.58, [0, -0.625, 0.05], shoes, 0.08),
      ),
      x,
      0.72,
      0,
    );
  const [legL, legR] = [leg(-0.23), leg(0.23)];
  const sleeve =
    p.outfit === "apron" || p.outfit === "suit" ? paint(p.outfit === "suit" ? p.top : p.trim) : top;
  const arm = (x: number) => {
    const hand = at(new THREE.Group(), 0, -0.8, 0.04);
    const it = at(
      group(
        box(0.3, 0.74, 0.36, [0, -0.3, 0], sleeve, 0.1),
        box(0.33, 0.11, 0.39, [0, -0.62, 0], trim, 0.04),
        box(0.25, 0.25, 0.29, [0, -0.77, 0], skin, 0.09),
        box(0.09, 0.15, 0.1, [Math.sign(-x) * 0.13, -0.72, 0.1], skin, 0.04),
        hand,
      ),
      ...([x, 1.58, 0] as Way),
    );
    return { it, hand };
  };
  const [armL, armR] = [arm(-0.66), arm(0.66)];
  body.add(armL.it, armR.it, ...clothes(p, top, trim));
  if (has("scarf"))
    body.add(
      box(0.98, 0.24, 0.78, [0, 1.76, 0], paint(p.hatColour, "cloth"), 0.1),
      box(0.24, 0.66, 0.13, [0.24, 1.42, 0.35], paint(p.hatColour, "cloth"), 0.05),
    );
  if (has("backpack"))
    body.add(
      box(0.78, 0.86, 0.38, [0, 1.28, -0.46], paint(p.hatColour), 0.12),
      box(0.56, 0.32, 0.14, [0, 1.08, -0.68], trim, 0.06),
    );
  const cape = has("cape")
    ? at(
        group(box(1.14, 1.4, 0.08, [0, -0.7, 0], paint(p.hatColour, "cloth"), 0.03)),
        0,
        1.74,
        -0.33,
      )
    : null;
  if (cape) body.add(cape);
  const wings = has("wings")
    ? [-1, 1].map((side) =>
        at(
          group(
            box(0.9, 0.5, 0.07, [side * 0.45, 0.2, 0], trim, 0.03),
            box(0.56, 0.4, 0.07, [side * 0.34, -0.18, 0], trim, 0.03),
          ),
          side * 0.12,
          1.5,
          -0.34,
        ),
      )
    : [];
  if (wings.length) body.add(...wings);

  // The head is large, because a face is what people watch.
  head.position.set(0, 1.76, 0);
  head.add(box(1.34, 1.2, 1.16, [0, 0.6, 0], skin, 0.24));
  for (const side of [-1, 1]) {
    const ear = box(0.12, 0.26, 0.26, [side * 0.7, 0.52, 0], skin, 0.06);
    if (has("pointed-ears")) {
      ear.scale.set(1.2, 1.7, 0.8);
      ear.position.set(side * 0.78, 0.64, -0.04);
      ear.rotation.z = -side * 0.5;
    }
    head.add(ear);
    if (has("earrings"))
      head.add(
        mesh("sphere", [0.12, 0.12, 0.12], [side * 0.74, 0.32, 0.04], paint("#e8b830", "metal")),
      );
    if (has("blush"))
      head.add(
        flat(mesh("sphere", [0.24, 0.15, 0.03], [side * 0.45, 0.27, 0.578], paint("#e8756a"))),
      );
    if (has("freckles"))
      for (const [x, y] of [
        [0.36, 0.3],
        [0.46, 0.33],
        [0.42, 0.25],
      ])
        head.add(
          flat(
            mesh(
              "sphere",
              [0.045, 0.045, 0.02],
              [side * x!, y!, 0.585],
              paint(darker(p.skin, 0.6)),
            ),
          ),
        );
    if (has("horns")) {
      const horn = group(
        mesh("cone", [0.26, 0.5, 0.26], [0, 0.2, 0], paint("#e9dcc0")),
        box(0.32, 0.12, 0.32, [0, 0, 0], paint("#b9a57e"), 0.05),
      );
      horn.rotation.z = -side * 0.42;
      head.add(at(horn, side * 0.5, 1.26, 0.12));
    }
    if (has("glasses")) {
      const ring = mesh(
        "ring",
        [0.66, 0.66, 0.5],
        [side * 0.3, 0.56, 0.7],
        paint("#23201f", "metal"),
      );
      head.add(
        flat(ring),
        flat(box(0.05, 0.05, 0.6, [side * 0.64, 0.6, 0.42], paint("#23201f", "metal"), 0.02)),
      );
    }
  }
  if (has("glasses"))
    head.add(flat(box(0.12, 0.05, 0.05, [0, 0.6, 0.71], paint("#23201f", "metal"), 0.02)));
  if (has("scar")) {
    const scar = flat(box(0.05, 0.5, 0.03, [0.45, 0.42, 0.58], paint(darker(p.skin, 0.62)), 0.01));
    scar.rotation.z = 0.35;
    head.add(scar);
  }
  const look = eyes(
    p.eyes,
    p.skin,
    0.225,
    0.6,
    p.hair === "none" && p.beard === "none" ? darker(p.skin, 0.5) : p.hairColour,
  );
  at(look.root, 0, 0.56, 0.545);
  const nose = box(0.16, 0.14, 0.14, [0, 0.4, 0.6], skin, 0.055);
  const lips = mouth(0.3, has("fangs"));
  at(lips.root, 0, 0.17, 0.575);
  head.add(look.root, nose, lips.root, ...hairOf(p, hair), ...beardOf(p), ...hatOf(p));
  const long = soft ? skirt(p, top, trim) : null;
  if (long) body.add(long);
  // Whoever leans bends at the hips. Only somebody who lies or falls turns as a whole.
  const upper = at(new THREE.Group(), 0, HIPS, 0);
  const above = at(group(body, head), 0, -HIPS, 0);
  upper.add(above);
  root.add(legL, legR, upper);
  const tail = hairTails(p, hair);
  if (tail) head.add(tail.root);

  return {
    ...{ root, head, hand: armR.hand, height: 3, reach: 0.72 },
    face: { at: new THREE.Vector3(0, 0.5, 0.58), half: [0.56, 0.45] },
    show(pose) {
      const { bend, lean } = bendOf(pose);
      stand(root, { ...pose, lean }, p.size);
      upper.rotation.x = bend;
      legL.rotation.x = -pose.legL;
      legR.rotation.x = -pose.legR;
      if (long) long.rotation.x = -Math.max(0, Math.min(pose.legL, pose.legR)) * 0.8 - bend;
      const rest = pose.squash;
      body.scale.set(1 / Math.sqrt(rest), rest, 1 / Math.sqrt(rest));
      head.position.y = 1.76 * rest;
      head.rotation.set(pose.head[1], pose.head[0], pose.head[2], "YXZ");
      aim(armL.it, pose.armL);
      aim(armR.it, pose.armR);
      look.show(pose);
      lips.show(pose);
      tail?.swing(pose);
      if (cape) cape.rotation.x = 0.1 + 0.5 * pose.pace + 0.04 * Math.sin(pose.t * 2.3);
      for (const [i, w] of wings.entries())
        w.rotation.y = (i ? -1 : 1) * (0.35 + 0.25 * Math.sin(pose.t * 5));
    },
  };
}

function flat<T extends THREE.Mesh>(it: T): T {
  it.castShadow = false;
  return it;
}

function stand(root: THREE.Group, pose: Pose, size: number) {
  root.position.set(...pose.at);
  root.rotation.set(pose.lean, pose.yaw, pose.tilt, "YXZ");
  root.scale.setScalar(Math.max(0.001, size * pose.size));
  root.visible = !pose.hidden;
}

function clothes(p: Dressed, top: THREE.Material, trim: THREE.Material): THREE.Object3D[] {
  const chest = box(1.0, 1.0, 0.56, [0, 1.2, 0], top, 0.1);
  const buttons = (m: THREE.Material) =>
    [0, 1, 2].map((i) => box(0.09, 0.09, 0.05, [0, 1.02 + i * 0.22, 0.29], m, 0.03));
  const belt = box(1.05, 0.13, 0.61, [0, 0.82, 0], trim, 0.04);
  const collar = box(0.86, 0.17, 0.66, [0, 1.7, 0], trim, 0.08);
  switch (p.outfit) {
    case "shirt":
      return [
        chest,
        collar,
        box(1.02, 0.16, 0.58, [0, 1.22, 0], trim, 0.03),
        box(1.02, 0.16, 0.58, [0, 0.92, 0], trim, 0.03),
      ];
    case "suit":
      return [
        chest,
        box(0.42, 0.72, 0.05, [0, 1.38, 0.28], trim, 0.02),
        box(0.13, 0.6, 0.05, [0, 1.38, 0.315], paint(p.hatColour), 0.03),
        box(0.24, 0.13, 0.08, [0, 1.68, 0.32], paint(p.hatColour), 0.04),
        ...[-1, 1].map((s) => {
          const lapel = box(0.2, 0.74, 0.07, [s * 0.25, 1.38, 0.29], top, 0.03);
          lapel.rotation.z = s * -0.22;
          return lapel;
        }),
      ];
    case "apron":
      return [
        box(1.0, 1.0, 0.56, [0, 1.2, 0], trim, 0.1),
        box(0.8, 1.0, 0.08, [0, 1.12, 0.28], top, 0.04),
        box(0.44, 0.24, 0.05, [0, 0.98, 0.33], trim, 0.03),
        collar,
      ];
    case "shawl":
      return [
        chest,
        box(1.24, 0.52, 0.86, [0, 1.56, 0], trim, 0.2),
        box(1.12, 0.4, 0.78, [0, 1.3, 0.02], trim, 0.16),
      ];
    case "dress":
      return [chest, collar, belt];
    case "robe":
      return [chest, belt, box(0.2, 1.0, 0.05, [0, 1.2, 0.28], trim, 0.02), collar];
    default:
      return [chest, belt, collar, ...buttons(trim)];
  }
}

/** Cloth over the legs, in rows that get wider. */
function skirt(p: Dressed, top: THREE.Material, trim: THREE.Material) {
  const low = p.outfit === "dress" ? 2 : 3;
  const it = at(new THREE.Group(), 0, 0.8, 0);
  for (let i = 0; i < low; i++)
    it.add(
      box(
        1.06 + i * 0.1,
        0.26,
        0.64 + i * 0.09,
        [0, -0.08 - i * 0.21, 0],
        i === low - 1 ? trim : top,
        0.08,
      ),
    );
  return it;
}

/** shortcut: large heads have few haircuts, so each new one is the nearest old one there, until they are sculpted too. */
const LIKE: Partial<Record<Dressed["hair"], Dressed["hair"]>> = {
  ...({ ponytail: "bun", topknot: "bun", pigtails: "braids", bob: "long", wavy: "long" } as const),
  ...({
    dreads: "long",
    afro: "curls",
    mohawk: "spikes",
    buzz: "short",
    slicked: "short",
  } as const),
};

function hairOf({ hair, hat }: Dressed, m: THREE.Material): THREE.Object3D[] {
  if (hair === "none") return [];
  const covered = !["none", "crown", "headband"].includes(hat);
  const back = box(1.42, 0.95, 0.34, [0, 0.72, -0.5], m, 0.12);
  const crown = covered ? [] : [box(1.42, 0.34, 1.2, [0, 1.16, -0.04], m, 0.14)];
  const fringe = (list: number[][]) =>
    list.map(([x, h, turn]) => {
      const b = box(0.33, h!, 0.16, [x!, covered ? 0.98 : 1.1, 0.56], m, 0.06);
      b.rotation.z = turn!;
      return b;
    });
  const many = fringe([
    [-0.5, 0.3, 0.12],
    [-0.2, 0.22, -0.08],
    [0.12, 0.27, 0.1],
    [0.44, 0.33, -0.14],
  ]);
  const sides = (h: number, y: number) =>
    [-1, 1].map((s) => box(0.2, h, 0.62, [s * 0.7, y, -0.26], m, 0.08));
  switch (LIKE[hair] ?? hair) {
    case "sides":
      return [...sides(0.42, 0.56), box(1.36, 0.42, 0.3, [0, 0.56, -0.5], m, 0.1)];
    case "short":
      return [
        back,
        ...crown,
        ...fringe([
          [-0.42, 0.2, 0.06],
          [-0.06, 0.24, -0.05],
          [0.34, 0.18, 0.1],
        ]),
      ];
    case "spikes":
      return [
        back,
        ...crown,
        ...(covered
          ? []
          : [-0.5, -0.17, 0.17, 0.5].flatMap((x, i) =>
              [0.34, -0.1].map((z, k) => {
                const s = mesh(
                  "cone",
                  [0.38, 0.56, 0.38],
                  [x, 1.46 + (i % 2) * 0.05, z - k * 0.1],
                  m,
                );
                s.rotation.set(k ? -0.35 : 0.4, 0, -x * 0.7);
                return s;
              }),
            )),
      ];
    case "curls":
      return [
        back,
        ...(covered
          ? []
          : Array.from({ length: 13 }, (_, i) =>
              mesh(
                "sphere",
                [0.52, 0.5, 0.52],
                [
                  Math.cos(i * 0.5 + 0.1) * 0.62,
                  1.12 + (i % 3) * 0.12,
                  Math.sin(i * 0.5 + 0.1) * 0.5 - 0.02,
                ],
                m,
              ),
            )),
        ...(covered ? [] : [mesh("sphere", [1.1, 0.7, 1.0], [0, 1.3, -0.05], m)]),
        ...[-1, 1].flatMap((s) =>
          [0.86, 0.5].map((y) => mesh("sphere", [0.42, 0.44, 0.5], [s * 0.72, y, -0.2], m)),
        ),
      ];
    case "bun":
      return [
        back,
        ...crown,
        ...many,
        ...(covered ? [] : [box(0.62, 0.52, 0.6, [0, 1.52, -0.22], m, 0.22)]),
      ];
    case "long":
      return [
        back,
        ...crown,
        ...many,
        ...sides(1.3, 0.34),
        box(1.36, 1.0, 0.26, [0, 0.02, -0.52], m, 0.1),
      ];
    default:
      return [back, ...crown, ...many];
  }
}

/** Braids hang, and swing a little later than the head. */
function hairTails({ hair, trim }: Dressed, m: THREE.Material) {
  if ((LIKE[hair] ?? hair) !== "braids") return null;
  const braids = [-1, 1].map((side) => {
    const it = at(new THREE.Group(), side * 0.74, 0.42, -0.2);
    for (let i = 0; i < 4; i++)
      it.add(
        box(
          0.27 - i * 0.03,
          0.23,
          0.27 - i * 0.03,
          [side * i * 0.04, -i * 0.2, 0],
          i === 3 ? paint(trim) : m,
          0.08,
        ),
      );
    return it;
  });
  return {
    root: group(...braids),
    swing: ({ t, pace, head }: Pose) => {
      for (const b of braids) {
        b.rotation.z = Math.sin(t * 1.9) * 0.05 + Math.sin(t * 9) * 0.16 * pace - head[2] * 0.8;
        b.rotation.x = Math.sin(t * 2.3 + 1) * 0.05;
      }
    },
  };
}

function beardOf({ beard, hairColour }: Dressed): THREE.Object3D[] {
  if (beard === "none") return [];
  const m = paint(hairColour);
  const lip = [-0.14, 0.14].map((x) => box(0.3, 0.1, 0.12, [x, 0.29, 0.62], m, 0.045));
  if (beard === "moustache") return lip;
  const chin = [[0, -0.06, 0.34, 0.24, 0.56]];
  const full = [
    [-0.56, 0.16, 0.26, 0.5, 0.47],
    [0.56, 0.16, 0.26, 0.5, 0.47],
    [-0.32, -0.05, 0.36, 0.28, 0.5],
    [0.32, -0.05, 0.36, 0.28, 0.5],
    [0, -0.08, 0.36, 0.26, 0.55],
    [-0.15, -0.26, 0.28, 0.24, 0.52],
    [0.15, -0.26, 0.28, 0.24, 0.52],
  ];
  const long = [...full, [0, -0.46, 0.4, 0.3, 0.5], [0, -0.7, 0.28, 0.3, 0.48]];
  const list = beard === "goatee" ? chin : beard === "long" ? long : full;
  return [...lip, ...list.map(([x, y, w, h, z]) => box(w!, h!, 0.24, [x!, y!, z!], m, 0.09))];
}

function hatOf({ hat, hatColour, trim }: Dressed): THREE.Object3D[] {
  const m = paint(hatColour, hat === "crown" || hat === "helmet" ? "metal" : "cloth");
  const T = paint(trim);
  switch (hat) {
    case "beanie":
      return [
        box(1.5, 0.27, 1.32, [0, 1.13, 0], m, 0.12),
        box(1.32, 0.3, 1.14, [0, 1.36, 0], m, 0.14),
        box(0.92, 0.22, 0.8, [0, 1.56, 0], m, 0.1),
        box(0.27, 0.27, 0.27, [0, 1.76, 0], T, 0.12),
        ...[-3, -2, -1, 0, 1, 2, 3].map((i) =>
          box(0.06, 0.24, 0.04, [i * 0.2, 1.13, 0.665], T, 0.015),
        ),
      ];
    case "cap":
      return [
        box(1.46, 0.4, 1.28, [0, 1.24, -0.02], m, 0.16),
        box(1.1, 0.1, 0.62, [0, 1.1, 0.84], m, 0.05),
        box(0.3, 0.2, 0.05, [0, 1.28, 0.63], T, 0.03),
      ];
    case "witch":
      return [
        mesh("cylinder", [2.3, 0.1, 2.1], [0, 1.12, 0], m),
        box(1.36, 0.36, 1.2, [0, 1.3, 0], m, 0.12),
        box(1.42, 0.16, 1.26, [0, 1.24, 0], T, 0.05),
        box(1.0, 0.36, 0.9, [0.04, 1.6, -0.04], m, 0.12),
        box(0.66, 0.36, 0.6, [0.12, 1.9, -0.1], m, 0.1),
        box(0.34, 0.36, 0.32, [0.26, 2.18, -0.16], m, 0.08),
      ];
    case "top":
      return [
        mesh("cylinder", [1.9, 0.1, 1.75], [0, 1.16, 0], m),
        mesh("cylinder", [1.24, 0.95, 1.12], [0, 1.64, 0], m),
        mesh("cylinder", [1.28, 0.18, 1.16], [0, 1.3, 0], T),
      ];
    case "crown":
      return [
        box(1.44, 0.26, 1.26, [0, 1.28, 0], m, 0.05),
        ...[-0.56, -0.19, 0.19, 0.56].flatMap((x) =>
          [0.54, -0.54].map((z) => mesh("cone", [0.26, 0.36, 0.2], [x, 1.55, z], m)),
        ),
        box(0.16, 0.16, 0.06, [0, 1.28, 0.64], paint("#d02a3a", "glass"), 0.05),
      ];
    case "straw":
      return [
        mesh("cylinder", [2.3, 0.1, 2.1], [0, 1.14, 0], paint(hatColour, "cloth")),
        box(1.3, 0.42, 1.14, [0, 1.36, 0], m, 0.18),
        box(1.35, 0.13, 1.19, [0, 1.24, 0], T, 0.04),
      ];
    case "hood":
      return [
        box(1.56, 0.4, 1.36, [0, 1.2, -0.06], m, 0.18),
        box(1.56, 1.25, 0.36, [0, 0.66, -0.6], m, 0.16),
        ...[-1, 1].map((s) => box(0.24, 1.2, 1.12, [s * 0.74, 0.6, -0.06], m, 0.1)),
      ];
    case "helmet":
      return [
        box(1.52, 0.62, 1.36, [0, 1.16, -0.03], m, 0.24),
        box(1.56, 0.14, 1.4, [0, 0.94, -0.03], T, 0.05),
        box(0.16, 0.7, 1.42, [0, 1.2, -0.03], T, 0.06),
      ];
    case "chef":
      return [
        box(1.48, 0.34, 1.3, [0, 1.16, 0], m, 0.06),
        ...[-0.42, 0, 0.42].flatMap((x) =>
          [-0.32, 0.32].map((z) => mesh("sphere", [0.8, 0.7, 0.8], [x, 1.62, z], m)),
        ),
      ];
    case "peaked":
      return [
        box(1.46, 0.24, 1.28, [0, 1.12, 0], m, 0.06),
        box(1.72, 0.24, 1.52, [0, 1.36, 0], m, 0.12),
        box(1.1, 0.08, 0.42, [0, 1.04, 0.78], paint("#15161c", "tiles"), 0.04),
        box(0.26, 0.24, 0.06, [0, 1.32, 0.77], T, 0.05),
      ];
    case "hard-hat": {
      const hard = paint(hatColour, "plastic");
      return [
        box(1.5, 0.5, 1.34, [0, 1.26, 0], hard, 0.24),
        box(1.66, 0.08, 1.72, [0, 1.04, 0.1], hard, 0.04),
        ...[-0.26, 0, 0.26].map((x) => box(0.1, 0.12, 1.2, [x, 1.52, 0], hard, 0.05)),
      ];
    }
    case "headband":
      return [
        box(1.5, 0.2, 1.36, [0, 0.98, 0], m, 0.05),
        ...[-1, 1].map((s) => {
          const tail = box(0.16, 0.5, 0.05, [s * 0.13, 0.76, -0.74], m, 0.02);
          tail.rotation.z = s * 0.25;
          return tail;
        }),
      ];
    default:
      return [];
  }
}

function animal(a: Animal): Body {
  const s = ANIMAL_SHAPES[a.animal];
  const { colours, socks } = BEASTS[a.animal];
  const [own, belly] = [a.colour ?? colours[0], a.belly ?? colours[1]];
  const looks = { kind: a.animal, fur: own, belly, eyes: a.eyes };
  const [root, body, trunk] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  const { long, wide, high, legs, neck, head: h } = s;
  const y = legs + high / 2;
  const key = [a.animal, own, belly].join();
  trunk.add(
    at(
      drawnBox(
        [wide, high, long],
        `body${key}`,
        (pen, side, w, tall) => {
          fur(pen, w, tall, own, side);
          bodyMarks(pen, a.animal, side, w, tall, own, belly);
        },
        { round: Math.min(0.2, high * 0.3) },
      ),
      0,
      y,
      0,
    ),
  );
  const foot = !socks ? own : socks === "belly" ? belly : socks;
  const limbs = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ].map(([sx, sz]) => {
    const w = s.thick;
    const leg = drawnBox(
      [w, legs + 0.16, w],
      `leg${key}`,
      (pen, side, wide, tall) => {
        fur(pen, wide, tall, own, `leg${side}`);
        // Its socks end in points.
        pen.fillStyle = foot;
        pen.beginPath();
        pen.moveTo(0, tall);
        for (let i = 0; i <= 6; i++) pen.lineTo((i / 6) * wide, tall * (i % 2 ? 0.52 : 0.64));
        pen.lineTo(wide, tall);
        pen.fill();
      },
      { round: 0.07 },
    );
    const paw = drawnBox(
      [w * 1.16, 0.17, w * 1.4],
      `foot${key}`,
      (pen, side, wide, tall) => {
        fur(pen, wide, tall, foot, "foot");
        if (side !== "front") return;
        pen.strokeStyle = darker(foot, 0.25);
        pen.lineWidth = 0.016;
        for (const k of s.hooves ? [0.5] : [0.33, 0.67]) {
          pen.beginPath();
          pen.moveTo(wide * k, tall);
          pen.lineTo(wide * k, tall * 0.35);
          pen.stroke();
        }
      },
      { round: 0.06 },
    );
    return at(
      group(at(leg, 0, -legs / 2 + 0.05, 0), at(paw, 0, -legs + 0.085, w * 0.12)),
      sx! * (wide / 2 - w / 2),
      legs,
      sz! * (long / 2 - w / 2 - 0.02),
    );
  });
  const [hx, hy, hz] = [0, y + high * 0.3 + neck, long / 2 + h * 0.18 + neck * 0.35];
  const [coat, pale] = [paint(own, "cloth"), paint(belly, "cloth")];
  if (neck > 0.12) {
    const n = box(
      wide * 0.6,
      neck + high * 0.7,
      wide * 0.6,
      [0, y + high * 0.25 + neck * 0.4, long / 2 + neck * 0.1],
      coat,
      0.12,
    );
    n.rotation.x = 0.35;
    trunk.add(n);
  }
  const face = beastHead(looks);
  face.root.scale.setScalar(h);
  const head = at(group(face.root), hx, hy, hz);
  if (a.collar) {
    const ring = box(wide * 0.74, 0.12, wide * 0.74, [0, 0, 0], paint(a.collar, "cloth"), 0.05);
    const tag = mesh(
      "cylinder",
      [0.16, 0.05, 0.16],
      [0, -0.1, wide * 0.38],
      paint("#e8b73a", "metal"),
    );
    tag.rotation.x = Math.PI / 2;
    const it = at(group(ring, tag), 0, hy - h * 0.2, long / 2 + neck * 0.12);
    it.rotation.x = 0.2;
    trunk.add(it);
  }
  if (a.animal === "fox" || a.animal === "wolf") {
    // The light fur of the breast.
    const breast = mesh(
      "sphere",
      [wide * 0.72, high * 0.95, 0.3],
      [0, y + high * 0.02, long / 2 - 0.02],
      pale,
    );
    trunk.add(breast);
  }
  const tail = beastTail(looks) ?? new THREE.Group();
  const tailAt = y + high * 0.26;
  at(tail, 0, tailAt, -long / 2 + 0.04);
  const [front, back] = [limbs.slice(0, 2), limbs.slice(2)];
  // On its hind legs it turns round them, and the front with the head comes up.
  const hind = at(new THREE.Group(), 0, legs, -long / 2 + s.thick / 2);
  hind.add(at(group(trunk, head, tail, ...front), 0, -legs, long / 2 - s.thick / 2));
  body.add(hind, ...back);
  root.add(body);
  const level = new THREE.Euler();
  face.hand.position.multiplyScalar(h);
  head.add(face.hand);
  return {
    ...{ root, head, hand: face.hand, height: hy + h * 0.9, reach: wide / 2 + 0.1 },
    face: { at: new THREE.Vector3(0, h * 0.4, h * 0.6), half: [h * 0.5, h * 0.42] },
    show(pose) {
      stand(root, pose, a.size);
      const both = (pose.legL + pose.legR) / 2;
      const swing = pose.legL - both;
      const sits = clamp(both / 1.35);
      const { left, right, turn, down } = trunkOf(a, pose);
      const [bow, { paws }] = [pose.bend ?? 0, pose];
      hind.rotation.x = turn;
      for (const [i, leg] of front.entries()) {
        const to = i ? pose.armR : pose.armL;
        const up = i ? right : left;
        // As far as the arm of a person points, and straight down while the trunk is tilted.
        const reach = Math.atan2(to[2], -to[1]);
        leg.rotation.x = mix((i ? -1 : 1) * swing + sits * 0.42, -Math.max(0, reach), up) - bow;
        if (paws) leg.rotation.x = -paws[i]! - turn;
        leg.rotation.z = Math.sin(Math.atan2(to[0], 1.2)) * up * 0.8;
      }
      for (const [i, leg] of back.entries())
        leg.rotation.x = (i ? 1 : -1) * swing * (1 - sits) - sits * 1.25;
      body.position.y = -down;
      hind.scale.y = pose.squash;
      // The head looks where it wants, however the trunk is tilted.
      level.set(pose.head[1] + bow * HEAD_BOWS, pose.head[0], pose.head[2], "YXZ");
      head.quaternion.setFromEuler(level).premultiply(hind.quaternion.clone().invert());
      const glad = pose.face.smile > 0.4;
      tail.rotation.set(
        clamp(pose.face.worry) * -0.8 - hind.rotation.x * 0.8,
        Math.sin(pose.t * (glad ? 12 : 2.4)) * (glad ? 0.6 : 0.2),
        0,
      );
      face.show(pose);
    },
  };
}

function bodyMarks(
  pen: Pen,
  kind: Animal["animal"],
  side: Side,
  w: number,
  h: number,
  own: string,
  belly: string,
) {
  const mark = (x: number, y: number, rx: number, ry: number, colour: string) => {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.ellipse(x * w, y * h, rx * w, ry * h, 0.3, 0, Math.PI * 2);
    pen.fill();
  };
  if (side === "side" || kind === "dog" || kind === "cat" || kind === "rabbit") {
    pen.fillStyle = belly;
    pen.beginPath();
    pen.moveTo(0, h);
    pen.lineTo(0, h * 0.72);
    pen.quadraticCurveTo(w / 2, h * 0.92, w, h * 0.74);
    pen.lineTo(w, h);
    pen.fill();
  }
  const deep = darker(own, 0.4);
  if (kind === "cow") {
    mark(0.3, 0.3, 0.2, 0.3, "#3a2c2a");
    if (side === "side") mark(0.8, 0.5, 0.13, 0.26, "#3a2c2a");
  }
  if (kind === "cat" && side === "side")
    for (const x of [0.2, 0.4, 0.6, 0.8]) mark(x, 0.15, 0.028, 0.32, deep);
  if (kind === "dog" && side === "side") mark(0.42, 0.2, 0.22, 0.36, deep);
}

/** How far to the front the parts come at a point, so that a face lies on them and does not float. */
function frontOf(parts: Built["parts"], x: number, y: number): number | undefined {
  const fronts = parts.flatMap(({ shape, size: [w, h, d], at: [px, py, pz], turn }) => {
    if (turn?.some(Boolean)) return [];
    const [u, v] = [(x - px) / (w / 2), (y - py) / (h / 2)];
    if (Math.abs(u) >= 1 || Math.abs(v) >= 1) return [];
    const wide = shape === "sphere" ? 1 - v * v : shape === "cone" ? ((1 - v) / 2) ** 2 : 1;
    const isRound = shape !== "box";
    if (isRound && u * u >= wide) return [];
    return [pz + (d / 2) * (isRound ? Math.sqrt(wide - u * u) : 1)];
  });
  return fronts.length ? Math.max(...fronts) : undefined;
}

function built(b: Built): Body {
  const [root, head] = [new THREE.Group(), new THREE.Group()];
  head.add(...b.parts.map(partMesh));
  const size = new THREE.Box3().setFromObject(head);
  const [middle, whole] = [size.getCenter(new THREE.Vector3()), size.getSize(new THREE.Vector3())];
  const { face } = b;
  const skin = b.parts[0]!.colour;
  const look = face && flatFace(b, face, skin);
  if (look) head.add(look.plate);
  root.add(head);
  const hand = at(new THREE.Group(), size.max.x, middle.y, size.max.z);
  head.add(hand);
  const around = face
    ? new THREE.Vector3(face.at[0], face.at[1] - face.eye * 0.6, face.at[2])
    : middle;
  const half: [number, number] = face
    ? [face.apart / 2 + face.eye, face.eye * 2]
    : [whole.x / 2, whole.y / 2];
  return {
    ...{
      root,
      head,
      hand,
      height: Math.max(0.1, size.max.y),
      reach: whole.x / 2,
      face: { at: around, half },
    },
    show(pose) {
      stand(root, pose, b.size);
      head.scale.set(1 / Math.sqrt(pose.squash), pose.squash, 1 / Math.sqrt(pose.squash));
      // It has no neck, so all of it turns a little.
      head.rotation.set(
        pose.head[1] * 0.4,
        pose.head[0] * 0.4,
        pose.head[2] + Math.sin(pose.t * 9) * 0.05 * pose.pace,
        "YXZ",
      );
      look?.show(pose);
    },
  };
}

/** The same drawn face as everybody has, laid over whatever shape is there. */
function flatFace(
  b: Built,
  { at: [x, y, z], eye, apart }: NonNullable<Built["face"]>,
  skin: string,
) {
  const plan = { y: eye * 1.7, apart: apart / 2, rx: eye * 0.42, ry: eye * 0.74 };
  const [w, h] = [apart + eye * 3.4, eye * 5.4];
  const shape = new THREE.PlaneGeometry(w, h, 24, 20);
  const spots = shape.getAttribute("position")!;
  for (let i = 0; i < spots.count; i++) {
    const [px, py] = [x + spots.getX(i), y + plan.y - h / 2 + spots.getY(i)];
    spots.setXYZ(i, px, py, (frontOf(b.parts, px, py) ?? z) + 0.012);
  }
  shape.computeVertexNormals();
  const looks = { skin, eyes: b.eyes, hairColour: darker(skin, 0.35) };
  return living(shape, [w, h], (pen, pose) => {
    drawEyes(pen, looks, pose, plan);
    drawMouth(pen, pose.face, plan.y + eye * 2, plan.ry / 0.06);
  });
}
