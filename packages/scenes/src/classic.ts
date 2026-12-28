import * as THREE from "three";
import { boot, chest, skirtCloth, sleeve, trousers } from "./clothes.ts";
import { drawnBox, mixed } from "./drawn.ts";
import { type Dressed, dressed } from "./dress.ts";
import { drawnFace, HEAD } from "./faces.ts";
import type { Body } from "./figure.ts";
import { sculptedBeard, sculptedHair } from "./hair.ts";
import { hatFor } from "./hats.ts";
import { BEASTS, beastHead, beastTail, fur } from "./heads.ts";
import { group, mesh, paint } from "./parts.ts";
import type { Pose } from "./pose.ts";
import type { Person } from "./schema.ts";
import { sheet, solid, turned } from "./sculpt.ts";
import { clamp, ease, hashOf } from "./sums.ts";

/** Lengths in blocks at size 1. `animals.ts` and `act.ts` count with them too. */
export const CLASSIC = { hips: 1, neck: 2.05, sits: 0.2 };
const [LEG, CHEST, ARM] = [0.54, { w: 1.12, h: 1.08, d: 0.58 }, { w: 0.46, h: 0.86, d: 0.5 }];
const DOWN = new THREE.Vector3(0, -1, 0);
const way = new THREE.Vector3();

const box = (size: number[], at: number[], m: THREE.Material, round?: number) =>
  mesh("box", size, at, m, round);
const put = <T extends THREE.Object3D>(it: T, x: number, y: number, z: number) => {
  it.position.set(x, y, z);
  return it;
};

/** A drum with a soft edge above and below. */
function skull(m: THREE.Material) {
  const { r, high } = HEAD;
  const edge = 0.17;
  const bow = Array.from({ length: 9 }, (_, i) => (i / 8) * (Math.PI / 2));
  const outline = [
    new THREE.Vector2(0, 0),
    ...bow.map((a) => new THREE.Vector2(r - edge * (1 - Math.sin(a)), 0.1 * (1 - Math.cos(a)))),
    ...bow.map(
      (a) => new THREE.Vector2(r - edge * (1 - Math.cos(a)), high - edge * (1 - Math.sin(a))),
    ),
    new THREE.Vector2(0, high),
  ];
  const made = new THREE.Mesh(new THREE.LatheGeometry(outline, 40), m);
  made.castShadow = made.receiveShadow = true;
  return made;
}

/** A small head, a wide square chest, and square arms and legs, with everything else drawn on them. */
export function classic(
  person: Person,
  stand: (root: THREE.Group, pose: Pose, size: number) => void,
): Body {
  const p = dressed(person);
  const has = (extra: Person["extras"][number]) => p.extras.includes(extra);
  const beast = p.head === "human" ? null : p.head;
  const skin = paint(p.skin, beast === "robot" ? "metal" : beast ? "cloth" : "skin");
  const key = [
    p.outfit,
    p.top,
    p.trim,
    p.legs,
    p.shoes,
    p.hatColour,
    p.skin,
    p.sign,
    p.seed,
    p.head,
    p.hairColour,
  ].join();
  const [root, body, head] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];

  // Clothes are not worn out alike on both sides, and most are not worn out at all.
  const isWorn = p.outfit === "coat" && hashOf(key) % 3 === 0;
  const isBare = p.outfit === "fur";
  // Birds stand on thin legs, and a robot on feet of metal.
  const thin = isBare && beast === "bird" ? 0.45 : 1;
  const leg = (side: number) => {
    const patched = isWorn && side < 0;
    return put(
      group(
        put(
          drawnBox([LEG * thin, 0.76, 0.54 * thin], `leg${patched}${key}`, trousers(p, patched), {
            round: 0.05,
          }),
          0,
          -0.36,
          0,
        ),
        put(
          isBare
            ? paw(p, [LEG + 0.03, 0.3, 0.68])
            : drawnBox([LEG + 0.03, 0.3, 0.64], `boot${key}`, boot(p), { round: 0.07 }),
          0,
          -0.83,
          0.04,
        ),
      ),
      side * 0.28,
      0.98,
      0,
    );
  };
  const [legL, legR] = [leg(-1), leg(1)];

  const arm = (side: number) => {
    const hand = put(new THREE.Group(), 0, -0.98, 0.04);
    const it = group(
      put(
        drawnBox(
          [ARM.w, ARM.h, ARM.d],
          `arm${isWorn && side > 0}${key}`,
          sleeve(p, isWorn && side > 0),
          { round: 0.07 },
        ),
        0,
        -0.3,
        0,
      ),
      beast
        ? put(paw(p, [ARM.w - 0.05, 0.3, ARM.d - 0.05]), 0, -0.83, 0)
        : box([ARM.w - 0.05, 0.3, ARM.d - 0.05], [0, -0.83, 0], skin, 0.08),
      hand,
    );
    return { it: put(it, side * 0.79, 1.9, 0), hand };
  };
  const [armL, armR] = [arm(-1), arm(1)];
  body.add(
    armL.it,
    armR.it,
    put(
      drawnBox([CHEST.w, CHEST.h, CHEST.d], `chest${key}`, chest(p), { round: 0.06 }),
      0,
      0.98 + CHEST.h / 2,
      0,
    ),
  );
  if (!has("scarf")) body.add(...neckOf(p));
  // A hat of straw or steel makes no scarf.
  const isOfCloth = ["none", "beanie", "cap", "hood", "witch", "headband"].includes(p.hat);
  const wool = paint(isOfCloth || person.hatColour ? p.hatColour : p.trim, "cloth");
  if (has("scarf"))
    body.add(
      mesh("ring", [1.02, 0.92, 1.9], [0, 2.1, 0.01], wool).rotateX(Math.PI / 2),
      box([0.24, 0.62, 0.09], [0.22, 1.8, 0.33], wool, 0.04),
    );
  if (has("backpack"))
    body.add(
      box([0.78, 0.86, 0.34], [0, 1.52, -0.46], paint(p.hatColour, "cloth"), 0.12),
      box([0.56, 0.34, 0.12], [0, 1.34, -0.66], paint(p.trim, "cloth"), 0.05),
      ...[-1, 1].map((s) =>
        box([0.1, 0.96, 0.64], [s * 0.36, 1.56, -0.01], paint(p.trim, "cloth"), 0.04),
      ),
    );
  if (p.outfit === "shawl")
    body.add(
      box([1.3, 0.36, 0.76], [0, 1.96, 0], paint(p.trim, "cloth"), 0.16),
      box([1.2, 0.3, 0.7], [0, 1.74, 0.02], paint(p.trim, "cloth"), 0.14),
    );
  const cape = has("cape")
    ? put(group(box([1.2, 1.6, 0.06], [0, -0.8, 0], wool, 0.03)), 0, 2.04, -0.34)
    : null;
  if (cape) body.add(cape);
  const wings = has("wings")
    ? [-1, 1].map((side) =>
        put(
          group(
            box([1, 0.56, 0.06], [side * 0.5, 0.24, 0], paint(p.trim), 0.03),
            box([0.64, 0.44, 0.06], [side * 0.36, -0.2, 0], paint(p.trim), 0.03),
          ),
          ...([side * 0.12, 1.7, -0.34] as const),
        ),
      )
    : [];
  if (wings.length) body.add(...wings);

  const face = drawnFace(p);
  const hat = hatFor(p);
  if (hat.length) {
    const worn = group(...hat);
    // The head of an animal is higher and has corners.
    if (beast) {
      worn.position.y = p.hat === "hood" ? 0.1 : 0.22;
      worn.scale.set(1.14, 1.05, 1.06);
    }
    head.add(worn);
  }
  const animal = beast
    ? beastHead(
        { kind: beast, fur: p.skin, belly: p.hairColour, eyes: p.eyes, extras: p.extras },
        hat.length > 0,
      )
    : null;
  if (animal) {
    animal.root.scale.setScalar(0.92);
    animal.root.position.y = 0.14;
    head.add(animal.root);
  } else {
    if (p.outfit === "ninja") head.add(maskOf(p));
    head.add(skull(skin), ...face.parts, ...sculptedHair(p), ...sculptedBeard(p));
  }
  const tail = beast && beastTail({ kind: beast, fur: p.skin, belly: p.hairColour });
  if (tail) body.add(put(tail, 0, 1.16, -CHEST.d / 2 + 0.03));
  for (const side of [-1, 1]) {
    if (has("pointed-ears") && !beast) {
      const ear = mesh("cone", [0.16, 0.42, 0.1], [side * 0.54, 0.5, -0.02], skin);
      ear.rotation.z = -side * 1.1;
      head.add(ear);
    }
    if (has("earrings") && !beast)
      head.add(
        mesh("sphere", [0.08, 0.08, 0.08], [side * 0.46, 0.28, 0.06], paint("#e8b830", "metal")),
      );
    if (has("horns")) {
      const horn = mesh("cone", [0.18, 0.42, 0.18], [side * 0.33, 1.04, 0.08], paint("#e9dcc0"));
      horn.rotation.z = -side * 0.42;
      head.add(horn);
    }
  }

  const deep = SKIRTS[p.outfit] ?? 0;
  const skirt = deep
    ? put(
        group(
          put(
            drawnBox([1.14, deep, 0.62], `skirt${key}`, skirtCloth(p), { round: 0.04, foot: 1.22 }),
            0,
            -deep / 2,
            0,
          ),
        ),
        ...([0, 1.02, 0] as const),
      )
    : null;
  if (skirt) body.add(skirt);

  const tails = p.hair === "braids" && !beast ? braids(p) : [];
  if (tails.length) head.add(...tails);
  // Whoever leans bends at the hips. Only somebody who lies or falls turns as a whole.
  const upper = put(new THREE.Group(), 0, CLASSIC.hips, 0);
  upper.add(put(group(body, head), 0, -CLASSIC.hips, 0));
  const all = group(legL, legR, upper);
  root.add(all);

  return {
    ...{ root, head, hand: armR.hand, height: 3, reach: 0.85 },
    face: { at: new THREE.Vector3(0, 0.42, HEAD.r), half: [0.36, 0.3] },
    show(pose) {
      const bend = pose.lean * (1 - ease((Math.abs(pose.lean) - 0.5) / 0.5));
      stand(root, { ...pose, lean: pose.lean - bend }, p.size);
      all.position.y = -CLASSIC.sits * clamp(Math.min(pose.legL, pose.legR) / 1.42);
      upper.rotation.x = bend;
      legL.rotation.x = -pose.legL;
      legR.rotation.x = -pose.legR;
      if (skirt) skirt.rotation.x = -Math.min(pose.legL, pose.legR) * 0.8 - bend;
      const rest = pose.squash;
      body.scale.set(1 / Math.sqrt(rest), rest, 1 / Math.sqrt(rest));
      head.position.y = CLASSIC.neck * rest;
      head.rotation.set(pose.head[1], pose.head[0], pose.head[2], "YXZ");
      for (const [{ it }, to] of [
        [armL, pose.armL],
        [armR, pose.armR],
      ] as const)
        it.quaternion.setFromUnitVectors(DOWN, way.set(to[0], to[1], to[2] + 1e-4).normalize());
      if (animal) animal.show(pose);
      else face.show(pose);
      // A glad tail goes fast, and one that is afraid hangs.
      if (tail) {
        const glad = pose.face.smile > 0.4;
        tail.rotation.set(
          clamp(pose.face.worry) * -0.7,
          Math.sin(pose.t * (glad ? 11 : 2.2)) * (glad ? 0.45 : 0.16),
          0,
        );
      }
      for (const b of tails) {
        b.rotation.z =
          Math.sin(pose.t * 1.9) * 0.05 +
          Math.sin(pose.t * 9) * 0.16 * pose.pace -
          pose.head[2] * 0.8;
        b.rotation.x = Math.sin(pose.t * 2.3 + 1) * 0.05;
      }
      if (cape) cape.rotation.x = 0.08 + 0.5 * pose.pace + 0.04 * Math.sin(pose.t * 2.3);
      for (const [i, w] of wings.entries())
        w.rotation.y = (i ? -1 : 1) * (0.35 + 0.25 * Math.sin(pose.t * 5));
    },
  };
}

/** A hand of fur, with toes and with pads under it, or one of metal. */
function paw(p: Dressed, size: [number, number, number]) {
  if (p.head === "human" || p.head === "robot")
    return box(size, [0, 0, 0], paint(mixed(p.skin, "#0a0a14", 0.45), "metal"), 0.08);
  const { socks } = BEASTS[p.head];
  const colour = !socks ? p.skin : socks === "belly" ? p.hairColour : socks;
  return drawnBox(
    size,
    `paw${colour}`,
    (pen, _side, w, h) => {
      fur(pen, w, h, colour, "paw");
      pen.strokeStyle = mixed(colour, "#140a08", 0.6);
      pen.lineWidth = 0.02;
      pen.lineCap = "round";
      for (const x of [0.33, 0.67]) {
        pen.beginPath();
        pen.moveTo(w * x, h);
        pen.lineTo(w * x, h * 0.62);
        pen.stroke();
      }
    },
    { round: 0.1 },
  );
}

/** The cloth of a mask goes round the head. Its folds are drawn with the face. */
const maskOf = (p: Dressed) =>
  solid(
    turned([
      [0.3, 0],
      [HEAD.r + 0.001, 0.05],
      [HEAD.r + 0.001, 0.34],
    ]),
    paint(mixed(p.top, "#ffffff", 0.06), "cloth"),
  );

/** How far a skirt or a long coat comes down. */
const SKIRTS: Partial<Record<Dressed["outfit"], number>> = {
  ...{ robe: 0.8, shawl: 0.8, dress: 0.58, king: 0.84, grandma: 0.62, doctor: 0.46 },
};

/** What is round the neck: a collar, a hood that hangs down behind, or the fur of a king. */
function neckOf(p: Dressed): THREE.Object3D[] {
  if (p.outfit === "hoodie") {
    const m = paint(p.top, "cloth");
    const roll = (r: number, y: number, thick: number, back: number, front = 0.55) =>
      solid(
        sheet(
          (u, v) => {
            const [a, b] = [u * Math.PI * 2, v * Math.PI * 2];
            // Thin before the throat, and thick where the hood lies.
            const behind = 0.5 - 0.5 * Math.cos(a);
            const t = thick * (front + (1.3 - front) * behind);
            const far = r + Math.cos(b) * t;
            return [
              Math.sin(a) * far,
              y + 0.06 * behind - 0.05 * (1 - behind) + Math.sin(b) * t * 0.9,
              Math.cos(a) * far * 0.85 - back * behind,
            ];
          },
          [36, 10],
        ),
        m,
      );
    return [roll(0.4, 2.06, 0.1, 0.1), roll(0.26, 2, 0.15, 0.26, 0.1)];
  }
  if (p.outfit === "king")
    return [
      mesh("ring", [1.12, 0.96, 1.7], [0, 2.07, 0], paint("#f6f2ea", "cloth")).rotateX(Math.PI / 2),
    ];
  const isOpen = p.outfit === "apron" || p.outfit === "suit" || p.outfit === "doctor";
  const colour = isOpen ? p.trim : p.outfit === "ninja" ? p.top : mixed(p.top, p.trim, 0.55);
  return [box([0.66, 0.1, 0.52], [0, 2.07, 0], paint(colour, "cloth"), 0.05)];
}

/** They hang in front of the shoulders, and swing a little later than the head. */
function braids(p: Dressed) {
  const hair = paint(p.hairColour, "cloth");
  return [-1, 1].map((side) => {
    const it = put(new THREE.Group(), side * 0.42, 0.24, 0.12);
    for (let i = 0; i < 5; i++) {
      const knot = mesh("sphere", [0.2, 0.19, 0.18], [side * i * 0.02, -i * 0.13, i * 0.03], hair);
      knot.rotation.z = (i % 2 ? 1 : -1) * 0.5;
      it.add(knot);
    }
    it.add(
      box([0.15, 0.07, 0.15], [side * 0.1, -0.64, 0.15], paint(p.trim, "cloth"), 0.03),
      mesh("cone", [0.17, 0.2, 0.15], [side * 0.11, -0.74, 0.15], hair),
    );
    return it;
  });
}
