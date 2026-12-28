import * as THREE from "three";
import type { Dressed } from "./dress.ts";
import { haircut } from "./haircuts.ts";
import { band, clearOfEyes, DOME, EDGE, hairPaint, hood, type Lock, locks } from "./locks.ts";
import { solid } from "./sculpt.ts";
import { seeded } from "./sums.ts";

/** Hair of many locks: how long it is over the face, before the ears, and behind. */
const LENGTHS: Partial<Record<Dressed["hair"], [number, number, number]>> = {
  ...{ short: [0.13, 0.3, 0.5], fringe: [0.2, 0.46, 0.56], long: [0.14, 0.85, 1.05] },
  ...{ braids: [0.13, 0.3, 0.5], bun: [0.12, 0.26, 0.4], spikes: [0.12, 0.28, 0.44] },
  ...{ curls: [0.03, 0.3, 0.45], sides: [0, 0.3, 0.42] },
};

export function sculptedHair(p: Dressed): THREE.Object3D[] {
  if (p.hair === "none") return [];
  const m = hairPaint(p.hairColour);
  const random = seeded(`${p.hair}${p.hairColour}`);
  const covered = p.hat !== "none" && p.hat !== "crown";
  // Only what is round the face shows in a hood, and long hair would come through it.
  const lengths = LENGTHS[p.hat === "hood" && p.hair !== "sides" ? "short" : p.hair];
  if (!lengths) return haircut(p.hair, m, random, covered);
  const some = (least: number, most: number) => least + random() * (most - least);
  const [fringe, side, back] = lengths;
  const lengthAt = (a: number) => {
    const far = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    // Short over the eyes, a lock before each ear, and longer behind.
    return far < 0.95
      ? fringe * (1 + far * 0.35)
      : far < 1.45
        ? side
        : far < 1.9
          ? side * 0.85
          : back;
  };
  const spiky = p.hair === "spikes" && !covered;
  const list: Lock[] = [];
  for (const [layer, many] of [26, 19].entries())
    for (let i = 0; i < many; i++) {
      const a = ((i + layer * 0.5) / many) * Math.PI * 2 + some(-0.05, 0.05);
      const far = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      if (p.hair === "sides" && far < 1.25) continue;
      const half = (Math.PI / many) * some(0.95, 1.45);
      const lean = some(-0.3, 0.3) + (far < 0.95 ? 0.2 : 0);
      const long = lengthAt(a) * some(0.6, 1.25) * (layer ? 0.8 : 1);
      list.push({
        ...{ a, half, lean },
        long: Math.min(long, clearOfEyes(a, lean)),
        off:
          p.hair === "sides"
            ? some(0, 0.03)
            : spiky
              ? some(0.1, 0.22)
              : some(0.01, 0.07) + layer * 0.03,
        over: covered ? -0.02 : layer * 0.02 + some(0, 0.045),
        ...(p.hair === "sides" && { from: some(0.55, 0.65) }),
      });
    }
  const made: THREE.Object3D[] = [solid(locks(list), m)];
  made.push(p.hair === "sides" ? band(m, 1.2, 0.3, 0.62) : hood(m));
  if (covered) return made;
  const tuft = (x: number, z: number, high: number, wide: number, lean: number) => {
    const it = solid(new THREE.ConeGeometry(wide, high, 7), m);
    it.position.set(x, EDGE + DOME + high * 0.28 - (x * x + z * z) * 0.9, z);
    it.rotation.set(z * 1.6, 0, -x * 1.9 + lean);
    return it;
  };
  if (p.hair === "short" || p.hair === "fringe")
    made.push(tuft(0.03, 0.02, 0.2, 0.05, -0.5), tuft(-0.05, -0.04, 0.16, 0.045, 0.5));
  if (spiky)
    for (let i = 0; i < 15; i++) {
      const [a, r] = [i * 2.4, 0.08 + 0.022 * i];
      made.push(tuft(Math.sin(a) * r, Math.cos(a) * r, some(0.3, 0.42), 0.1, some(-0.2, 0.2)));
    }
  if (p.hair === "curls") {
    const ball = new THREE.SphereGeometry(1, 14, 10);
    for (let i = 0; i < 74; i++) {
      // Evenly over the head, but not over the face.
      const h = 1 - (i / 74) * 1.25;
      const a = i * 2.39996;
      const r = Math.sqrt(1 - Math.min(1, Math.max(0, h)) ** 2);
      const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
      if (z > 0.35 && h < 0.14) continue;
      const it = solid(ball, m);
      it.scale.setScalar(some(0.09, 0.13));
      it.position.set(x * 0.47, EDGE - 0.02 + h * 0.42, z * 0.47);
      made.push(it);
    }
  }
  if (p.hair === "bun") {
    const knot: Lock[] = Array.from({ length: 12 }, (_, i) => ({
      ...{ a: (i / 12) * Math.PI * 2, half: 0.36, long: 0.3, off: -0.36, lean: 0.8 },
    }));
    const it = new THREE.Group();
    it.add(solid(locks(knot), m));
    it.scale.setScalar(0.5);
    it.position.set(0, 0.68, -0.2);
    made.push(it);
  }
  return made;
}

/** A beard is the same locks, hanging from the cheeks. The moustache is drawn on the face. */
export function sculptedBeard(p: Dressed): THREE.Object3D[] {
  if (p.beard === "none" || p.beard === "moustache") return [];
  const random = seeded(`beard${p.hairColour}`);
  const wide = p.beard === "goatee" ? 0.35 : 1.5;
  const many = p.beard === "goatee" ? 5 : 15;
  const long = { full: 0.32, long: 0.75, goatee: 0.24 }[p.beard];
  const layers = p.beard === "goatee" ? [0, 1] : [0, 1, 2];
  const list = layers.flatMap((layer) =>
    Array.from({ length: many }, (_, i): Lock => {
      const a = ((i + 0.5) / many) * 2 * wide - wide;
      const near = 1 - Math.abs(a) / 1.6;
      return {
        a,
        half: (wide / many) * 1.7,
        long: long * (0.5 + 0.6 * near) * (0.85 + random() * 0.3) * (1 - layer * 0.24),
        ...{ off: 0.03 + layer * 0.03, lean: random() * 0.2 - 0.1, over: layer * 0.02 },
        // Under the mouth in the middle, and up to the ears.
        from: 0.16 - 0.03 * layer + 0.32 * Math.min(1, Math.abs(a) / 1.25) ** 1.6,
      };
    }),
  );
  return [solid(locks(list), hairPaint(p.hairColour))];
}
