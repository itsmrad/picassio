import * as THREE from "three";
import type { Dressed } from "./dress.ts";
import { HEAD } from "./faces.ts";
import { clearOfEyes, DOME, EDGE, hairPaint, type Lock, locks } from "./locks.ts";
import { box, mesh, paint, put } from "./parts.ts";
import { sheet, solid } from "./sculpt.ts";
import { mix } from "./sums.ts";

/** Haircuts that are one smooth shape, and hair that hangs and swings. The ones of many locks are in `hair.ts`. */

const farOf = (a: number) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
const soft = (from: number, to: number, n: number) => {
  const k = Math.min(1, Math.max(0, (n - from) / (to - from)));
  return k * k * (3 - 2 * k);
};
type Hem = (a: number) => number;
/** How far down the hair comes: over the face, before the ears, and behind. */
const hem =
  (front: number, side: number, back: number, from = 0.8, to = 1.1): Hem =>
  (a) => {
    const far = farOf(a);
    return mix(mix(front, side, soft(from, to, far)), back, soft(1.5, 2.2, far));
  };

/** How far hair stands off at an angle and a height. `away` is 0 at the top of the head, where all angles meet. */
type Out = (a: number, y: number, away: number) => number;

/** One surface over the head down to the hem. */
function shell(m: THREE.Material, low: Hem, out: Out) {
  const bow = 0.62; // the way from the top of the head to where it goes straight down
  return solid(
    sheet(
      (u, v) => {
        const a = u * Math.PI * 2;
        const end = low(a);
        const share = end > EDGE ? Math.acos(Math.min(1, (end - EDGE) / DOME)) / (Math.PI / 2) : 1;
        const s = v * (bow * share + Math.max(0, EDGE - end));
        const phase = Math.min(s / bow, share) * (Math.PI / 2);
        const y = EDGE + (s < bow * share ? DOME * Math.cos(phase) : bow * share - s);
        // The hem is round and ends in the skin.
        const thick = Math.sqrt(Math.min(1, (1 - v) * 9));
        const off = out(a, y, soft(0, 0.7, phase)) * thick - 0.015 * (1 - thick);
        const r = HEAD.r * Math.sin(phase) ** 0.75 + off * Math.sin(phase);
        return [Math.sin(a) * r, y + off * Math.cos(phase), Math.cos(a) * r];
      },
      [96, 34],
    ),
    m,
  );
}

/** A rope of hair along a path, as thick as it says. */
function rope(
  m: THREE.Material,
  path: (k: number) => [number, number, number],
  thick: (k: number) => number,
  [across, steps]: [number, number] = [12, 20],
) {
  const [here, next, along, one, two] = Array.from({ length: 5 }, () => new THREE.Vector3());
  return solid(
    sheet(
      (u, k) => {
        here!.set(...path(k));
        next!.set(...path(k + 0.01));
        along!.subVectors(next!, here!).normalize();
        one!.set(1, 0, 0).addScaledVector(along!, -along!.x).normalize();
        two!.crossVectors(along!, one!);
        const [a, r] = [u * Math.PI * 2, thick(k)];
        here!.addScaledVector(one!, Math.cos(a) * r).addScaledVector(two!, Math.sin(a) * r);
        return [here!.x, here!.y, here!.z];
      },
      [across, steps],
    ),
    m,
  );
}

/** Thick in the middle, and a point at the end. */
const tapered = (r: number) => (k: number) =>
  r * (0.45 + 0.55 * Math.sin(Math.min(1, k * 1.6 + 0.1) * (Math.PI / 2))) * (1 - k ** 3) ** 0.7;

/** Locks before the forehead that all go to one side. */
function swept(from: number, to: number, many: number, lean: number, over: number): Lock[] {
  return Array.from({ length: many }, (_, i) => {
    const a = mix(from, to, i / (many - 1));
    return {
      ...{ a, lean, half: (Math.abs(to - from) / many) * 1.3, off: 0.03 },
      ...{ long: Math.min(0.2, clearOfEyes(a, lean)), over: over + (i % 2) * 0.02 },
    };
  });
}

export function haircut(
  hair: Dressed["hair"],
  m: THREE.Material,
  random: () => number,
  covered: boolean,
): THREE.Object3D[] {
  // Under a hat hair lies flat.
  const over = (low: Hem, out: Out) =>
    shell(m, low, (a, y, away) => {
      const own = out(a, y, away);
      return covered ? Math.min(own, mix(own, 0.045, soft(0.15, 0.5, y))) : own;
    });
  const combed =
    (thick: number, deep: number, many: number): Out =>
    (a, _y, away) =>
      thick + deep * away * Math.abs(Math.sin(a * many));
  const fringe = (...own: Parameters<typeof swept>) =>
    solid(locks(swept(...own).map((l) => (covered ? { ...l, over: -0.02 } : l))), m);

  switch (hair) {
    case "buzz":
      return [over(hem(0.68, 0.42, 0.26), () => 0.02)];
    case "slicked":
      return [
        // Highest over the forehead, from where it is combed back.
        over(hem(0.64, 0.4, 0.14), (a, y, away) => {
          const high = 0.11 * Math.max(0, Math.cos(a)) * soft(0.6, 0.8, y) * away;
          return combed(0.04, 0.022, 13)(a, y, away) + high;
        }),
      ];
    case "afro":
      return [
        over(hem(0.62, 0.22, 0.08, 0.75, 1.3), (a, y, away) => {
          // A ball round the head, with curls all over.
          const ball =
            Math.sqrt(0.47 - (Math.min(y, EDGE) - 0.62) ** 2) - HEAD.r + (1 - away) * 0.06;
          const curls = Math.sin(a * 15) * Math.sin(y * 30) + 0.6 * Math.sin(a * 23 + y * 41);
          return ball + 0.022 * away * curls;
        }),
      ];
    case "bowl":
      return [over(hem(0.52, 0.42, 0.36, 0.9, 1.3), combed(0.065, 0.012, 16))];
    case "bob":
      return [
        over(
          hem(0.52, 0.02, -0.02, 0.86, 1.02),
          (a, y, away) =>
            combed(0.06, 0.014, 15)(a, y, away) + 0.05 * Math.sin(soft(0, 0.6, y) * Math.PI),
        ),
      ];
    case "side-part": {
      const part = 0.6;
      const groove = (a: number) =>
        Math.exp(-(((a > Math.PI ? a - Math.PI * 2 : a) - part) ** 2) * 60);
      return [
        over(hem(0.62, 0.4, 0.2), (a, y, away) => {
          const high = 0.06 * Math.max(0, Math.cos(a + 0.6)) * soft(0.55, 0.8, y) * away;
          return (
            combed(0.05, 0.016, 12)(a, y, away) +
            high -
            0.05 * groove(a) * soft(0.55, 0.65, y) * away
          );
        }),
        fringe(part - 0.15, -0.85, 9, -0.55, 0.05),
      ];
    }
    case "wavy":
      return [
        over(hem(0.6, -0.34, -0.5, 0.82, 1.0), (a, y, away) => {
          const down = soft(0.6, -0.4, y);
          return (
            combed(0.05, 0.02, 14)(a, y, away) +
            down * 0.07 +
            (0.012 + 0.03 * down) * Math.sin(y * 19 + a * 2)
          );
        }),
        fringe(-0.1, -0.85, 5, -0.45, 0.04),
        fringe(0.1, 0.85, 5, 0.45, 0.04),
      ];
    case "dreads":
      return [
        over(hem(0.64, 0.4, 0.2), combed(0.03, 0.02, 12)),
        ...Array.from({ length: 30 }, (_, i) => {
          const layer = i % 2;
          // From one temple round the back to the other. None before the face.
          const a = mix(0.95, Math.PI * 2 - 0.95, i / 29);
          const [low, off] = [-0.12 - random() * 0.24, 0.05 + layer * 0.05];
          const top = covered ? 1 : 0.3 + layer * 0.25;
          return rope(
            m,
            (k) => {
              const phase = Math.min(1, top + k * 1.9) * (Math.PI / 2);
              const straight = Math.max(0, k - (1 - top) / 1.9) / (1 - (1 - top) / 1.9);
              const r = HEAD.r * Math.sin(phase) ** 0.75 + off + 0.05 * straight ** 2;
              const y = EDGE + (DOME + off) * Math.cos(phase) - straight * (EDGE - low);
              return [Math.sin(a) * r, y, Math.cos(a) * r];
            },
            (k) => 0.052 * (1 + 0.13 * Math.sin(k * 46 + i)) * Math.min(1, Math.sqrt((1 - k) * 12)),
            [8, 26],
          );
        }),
      ];
    case "mohawk":
      return [
        over(hem(0.68, 0.42, 0.26), () => 0.026),
        ...(covered
          ? []
          : Array.from({ length: 12 }, (_, i) => {
              const t = mix(-0.8, 1.7, i / 11);
              const high = 0.3 + 0.2 * Math.sin(((i + 2) / 14) * Math.PI);
              const it = solid(new THREE.ConeGeometry(0.21, high, 10), m);
              const r = HEAD.r * Math.abs(Math.sin(t)) ** 0.75 * Math.sign(-t);
              it.scale.x = 0.55;
              it.rotation.x = -t;
              it.position.set(0, EDGE + DOME * Math.cos(t), r);
              it.translateY(high * 0.42);
              return it;
            })),
      ];
    case "topknot":
      return [
        over(hem(0.66, 0.4, 0.24), combed(0.022, 0.02, 14)),
        ...(covered
          ? []
          : [
              solid(new THREE.SphereGeometry(0.17, 18, 12), m).translateY(EDGE + DOME + 0.14),
              solid(new THREE.TorusGeometry(0.1, 0.035, 8, 20), m)
                .translateY(EDGE + DOME + 0.03)
                .rotateX(Math.PI / 2),
            ]),
      ];
    case "side-braid": {
      // Full and smooth, parted at one side, with one wave that falls past each cheek.
      const part = 0.35;
      return [
        over(hem(0.6, 0.12, 0.06, 0.74, 1.0), (a, y, away) => {
          const own = a > Math.PI ? a - Math.PI * 2 : a;
          const groove = Math.exp(-((own - part) ** 2) * 70) * soft(0.55, 0.7, y) * away;
          const full = 0.075 * Math.sin(soft(0.02, 0.75, y) * Math.PI) ** 0.7;
          return combed(0.075, 0.01, 7)(a, y, away) + full - 0.05 * groove;
        }),
        fringe(part - 0.1, -0.9, 6, -0.5, 0.075),
        fringe(part + 0.1, 0.95, 4, 0.35, 0.07),
      ];
    }
    case "ponytail":
      return [
        over(hem(0.62, 0.36, 0.3), combed(0.035, 0.02, 14)),
        fringe(0.5, -0.8, 7, -0.4, 0.02),
      ];
    case "pigtails":
      return [
        over(hem(0.6, 0.38, 0.26), combed(0.035, 0.02, 14)),
        fringe(-0.05, -0.8, 5, -0.3, 0.02),
        fringe(0.05, 0.8, 5, 0.3, 0.02),
      ];
    default:
      return [];
  }
}

/** Hair that swings a little later than the head. */
export function hanging(p: Dressed): THREE.Object3D[] {
  const m = hairPaint(p.hairColour);
  const covered = p.hat !== "none" && p.hat !== "crown";
  const tie = (r: number) =>
    solid(new THREE.TorusGeometry(r, 0.032, 8, 20), paint(p.trim, "cloth"));
  if (p.hair === "braids") return braids(p);
  if (p.hair === "side-braid") return p.hat === "hood" ? [] : [sideBraid(p)];
  if (p.hat === "hood") return [];
  if (p.hair === "ponytail") {
    const it = put(new THREE.Group(), 0, covered ? 0.4 : 0.78, covered ? -0.44 : -0.4);
    it.add(
      rope(
        m,
        (k) => [0, 0.1 * Math.sin(k * 3) - 0.85 * k * k, -0.32 * Math.sin(k * 2)],
        tapered(0.16),
      ),
      put(tie(0.085), 0, 0.02, -0.03),
    );
    return [it];
  }
  if (p.hair === "pigtails")
    return [-1, 1].map((side) => {
      const it = put(new THREE.Group(), side * 0.43, covered ? 0.38 : 0.66, -0.1);
      it.add(
        rope(
          m,
          (k) => [
            side * 0.26 * Math.sin(k * 2.2),
            0.08 * Math.sin(k * 3) - 0.62 * k * k,
            -0.04 * k,
          ],
          tapered(0.15),
        ),
        put(tie(0.08), side * 0.035, 0.02, 0).rotateY(Math.PI / 2),
      );
      return it;
    });
  return [];
}

/** One thick braid that comes forward over the left shoulder. */
function sideBraid(p: Dressed) {
  const m = hairPaint(p.hairColour);
  const it = put(new THREE.Group(), 0.34, 0.2, 0.02);
  const many = 8;
  for (let i = 0; i < many; i++) {
    const k = i / (many - 1);
    const r = 0.17 * (1 - 0.42 * k);
    for (const side of [-1, 1]) {
      const knot = mesh(
        "sphere",
        [r * 1.35, r * 1.75, r * 1.5],
        [
          0.1 + 0.05 * k + side * r * 0.36,
          -i * 0.118,
          0.12 + 0.24 * Math.sin(Math.min(1, k * 2) * 1.57),
        ],
        m,
      );
      knot.rotation.z = -side * 0.75;
      it.add(knot);
    }
  }
  const [x, y, z] = [0.15, -many * 0.118, 0.36];
  it.add(
    box([0.15, 0.07, 0.15], [x, y + 0.01, z], paint(p.trim, "metal"), 0.03),
    mesh("cone", [0.17, 0.24, 0.15], [x, y - 0.13, z], m).rotateX(Math.PI),
  );
  return it;
}

/** They hang in front of the shoulders, and swing a little later than the head. */
function braids(p: Dressed) {
  const hair = paint(p.hairColour, "cloth");
  return [-1, 1].map((side) => {
    const it = put(new THREE.Group(), side * 0.42, 0.24, 0.12);
    for (let i = 0; i < 5; i++) {
      const knot = mesh(
        "sphere",
        [0.2, 0.19, 0.18],
        [side * i * 0.02, -i * 0.13, Math.min(0.24, i * 0.1)],
        hair,
      );
      knot.rotation.z = (i % 2 ? 1 : -1) * 0.5;
      it.add(knot);
    }
    it.add(
      box([0.15, 0.07, 0.15], [side * 0.1, -0.64, 0.25], paint(p.trim, "cloth"), 0.03),
      mesh("cone", [0.17, 0.2, 0.15], [side * 0.11, -0.74, 0.25], hair),
    );
    return it;
  });
}
