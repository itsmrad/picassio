import * as THREE from "three";
import { canDraw, canvasOf } from "./drawn.ts";
import type { Dressed } from "./dress.ts";
import { HEAD } from "./faces.ts";
import { sheet } from "./sculpt.ts";
import { seeded } from "./sums.ts";
import { toy } from "./toy.ts";

/** Hair as one sculpted piece: many pointed locks that lie over each other. Lengths in blocks, from the chin up. */
interface Lock {
  /** Where on the head, in radians. 0 is the front. */
  a: number;
  /** Half its width, in radians. */
  half: number;
  /** How far it hangs below where the head goes straight down. */
  long: number;
  /** How far its end stands off, and how far it turns to one side. */
  off?: number;
  lean?: number;
  over?: number;
  /** It starts here and not at the top of the head. */
  from?: number;
}
const EDGE = 0.6;
const DOME = 0.36;
const ACROSS = [-1, -0.55, 0, 0.55, 1];
const STEPS = 14;

function locks(list: Lock[]): THREE.BufferGeometry {
  const [at, uv, index]: number[][] = [[], [], []];
  for (const { a, half, long, off = 0, lean = 0, over = 0, from } of list) {
    const first = at!.length / 3;
    const dome = from === undefined ? 0.45 : 0;
    for (let i = 0; i <= STEPS; i++) {
      const s = i / STEPS;
      const up = dome && s < dome ? s / dome : 1;
      const down = s <= dome ? 0 : (s - dome) / (1 - dome);
      const phase = (0.1 + 0.9 * up) * (Math.PI / 2);
      // Hair that begins at the side of the head grows out of the skin there, and does not float.
      const root = from === undefined ? 1 : Math.min(1, s * 3.2);
      const r =
        (HEAD.r + 0.035 * root - 0.02 * (1 - root) + over * root) *
          (up < 1 ? Math.sin(phase) ** 0.75 : 1) +
        off * down ** 1.6;
      const y = (from ?? EDGE + (DOME + over) * (up < 1 ? Math.cos(phase) : 0)) - long * down;
      const w = half * (1 - down ** 2.4) * (from === undefined ? 1 : Math.min(1, 0.5 + down * 3));
      for (const u of ACROSS) {
        const turn = a + u * w + lean * s * s;
        const out =
          r +
          (0.02 + 0.055 * root) * (1 - u * u) * (1 - down ** 4) -
          (Math.abs(u) === 1 ? 0.02 * root : 0);
        at!.push(Math.sin(turn) * out, y, Math.cos(turn) * out);
        uv!.push(u * 0.5 + 0.5 + a, s);
      }
    }
    const n = ACROSS.length;
    for (let i = 0; i < STEPS; i++)
      for (let k = 0; k < n - 1; k++) {
        const c = first + i * n + k;
        index!.push(c, c + n, c + 1, c + 1, c + n, c + n + 1);
      }
  }
  const made = new THREE.BufferGeometry();
  made.setAttribute("position", new THREE.Float32BufferAttribute(at!, 3));
  made.setAttribute("uv", new THREE.Float32BufferAttribute(uv!, 2));
  made.setIndex(index!);
  made.computeVertexNormals();
  return made;
}

/** How long a lock may be before the face. No feeling can be read in eyes that hair hides. */
export function clearOfEyes(a: number, lean: number) {
  const round = Math.atan2(Math.sin(a), Math.cos(a));
  const end = round + lean;
  const near = round * end < 0 ? 0 : Math.min(Math.abs(round), Math.abs(end));
  return 0.095 + Math.max(0, near - 0.45) * 1.1;
}

let streaks: THREE.Texture | null = null;
function streaked() {
  if (streaks || !canDraw()) return streaks;
  const { pen, picture } = canvasOf(256, 256);
  const random = seeded("hair");
  pen.fillStyle = "#dcdcdc";
  pen.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 260; i++) {
    pen.fillStyle =
      random() > 0.5 ? `rgba(255,255,255,${random() * 0.16})` : `rgba(0,0,0,${random() * 0.14})`;
    pen.fillRect(random() * 256, 0, 1 + random() * 3, 256);
  }
  picture.wrapS = THREE.RepeatWrapping;
  streaks = picture;
  return picture;
}
const strands = new Map<string, THREE.Material>();
export function hairPaint(colour: string) {
  if (!strands.has(colour))
    strands.set(
      colour,
      toy({ colour, picture: streaked(), gloss: 26, shine: 0.5, edge: 1.3, bothSides: true }),
    );
  return strands.get(colour)!;
}

const solid = (shape: THREE.BufferGeometry, m: THREE.Material) => {
  const made = new THREE.Mesh(shape, m);
  made.castShadow = made.receiveShadow = true;
  return made;
};

/** Under the locks, so that no skin shows between them. */
const hood = (m: THREE.Material) => {
  const it = solid(new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), m);
  it.scale.set(HEAD.r + 0.02, DOME - 0.01, HEAD.r + 0.02);
  it.position.y = EDGE;
  return it;
};

/** Hair that lies close round the sides and the back, from one ear to the other. */
const band = (m: THREE.Material, from: number, low: number, high: number) =>
  solid(
    sheet(
      (u, v) => {
        const a = from + u * (Math.PI * 2 - 2 * from);
        const r = HEAD.r + 0.045 * Math.sin(v * Math.PI) ** 0.5 * Math.min(1, u * 12, (1 - u) * 12);
        return [Math.sin(a) * r, low + (high - low) * v, Math.cos(a) * r];
      },
      [28, 8],
    ),
    m,
  );

export function sculptedHair(p: Dressed): THREE.Object3D[] {
  if (p.hair === "none") return [];
  const m = hairPaint(p.hairColour);
  const random = seeded(`${p.hair}${p.hairColour}`);
  const covered = p.hat !== "none" && p.hat !== "crown";
  const some = (least: number, most: number) => least + random() * (most - least);
  const [fringe, side, back] = {
    ...{ short: [0.13, 0.3, 0.5], fringe: [0.2, 0.46, 0.56], long: [0.14, 0.85, 1.05] },
    ...{ braids: [0.13, 0.3, 0.5], bun: [0.12, 0.26, 0.4], spikes: [0.12, 0.28, 0.44] },
    ...{ curls: [0.06, 0.3, 0.45], sides: [0, 0.3, 0.42] },
  }[p.hair] as [number, number, number];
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
    for (let i = 0; i < 64; i++) {
      // Evenly over the head, but not over the face.
      const h = 1 - (i / 64) * 1.25;
      const a = i * 2.39996;
      const r = Math.sqrt(1 - Math.min(1, Math.max(0, h)) ** 2);
      const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
      if (z > 0.35 && h < 0.35) continue;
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
