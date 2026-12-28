import * as THREE from "three";
import { canDraw, canvasOf } from "./drawn.ts";
import { HEAD } from "./faces.ts";
import { sheet, solid } from "./sculpt.ts";
import { seeded } from "./sums.ts";
import { toy } from "./toy.ts";

/** Hair as one sculpted piece: many pointed locks that lie over each other. Lengths in blocks, from the chin up. */
export interface Lock {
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
/** Where the sides of the head end and its round top begins, and how high that top is. */
export const EDGE = 0.6;
export const DOME = 0.36;
const ACROSS = [-1, -0.55, 0, 0.55, 1];
const STEPS = 14;

export function locks(list: Lock[]): THREE.BufferGeometry {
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

/** Under the locks, so that no skin shows between them. */
export const hood = (m: THREE.Material) => {
  const it = solid(new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), m);
  it.scale.set(HEAD.r + 0.02, DOME - 0.01, HEAD.r + 0.02);
  it.position.y = EDGE;
  return it;
};

/** Hair that lies close round the sides and the back, from one ear to the other. */
export const band = (m: THREE.Material, from: number, low: number, high: number) =>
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
