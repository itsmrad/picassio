import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { MATERIALS, Part } from "./schema.ts";
import { seeded } from "./sums.ts";
import { toy } from "./toy.ts";

/** Skin is only for people, and nobody asks for it by name. */
export type Material = (typeof MATERIALS)[number] | "skin";

/** Blocks that one picture of a surface covers. */
const COVERS = 3;
const SIDE = 512;

type Pen = CanvasRenderingContext2D;
/** Surfaces are drawn in greys, and the colour of the part is laid over them. */
const SURFACES: Partial<Record<Material, (pen: Pen, random: () => number) => void>> = {
  wood(pen, random) {
    const planks = 5;
    const h = SIDE / planks;
    for (let i = 0; i < planks; i++) {
      const y = i * h;
      const light = 205 + random() * 50;
      pen.fillStyle = grey(light);
      pen.fillRect(0, y, SIDE, h);
      pen.lineWidth = 1.5;
      for (let k = 0; k < 9; k++) {
        const at = y + 4 + random() * (h - 8);
        const bend = random() * 12 - 6;
        pen.strokeStyle = `rgba(40,20,8,${0.12 + random() * 0.22})`;
        pen.beginPath();
        pen.moveTo(0, at);
        pen.bezierCurveTo(SIDE * 0.3, at + bend, SIDE * 0.7, at - bend, SIDE, at);
        pen.stroke();
      }
      pen.fillStyle = "rgba(20,8,2,.62)";
      pen.fillRect(0, y, SIDE, 4);
      pen.fillStyle = "rgba(255,255,255,.28)";
      pen.fillRect(0, y + 4, SIDE, 2);
      const joint = random() * SIDE;
      pen.fillStyle = "rgba(20,8,2,.5)";
      pen.fillRect(joint, y, 3, h);
    }
  },
  brick(pen, random) {
    rows(pen, random, 8, 4, 6);
  },
  stone(pen, random) {
    rows(pen, random, 4, 3, 7);
    speckle(pen, random, 900, 0.16);
  },
  tiles(pen, random) {
    pen.fillStyle = grey(120);
    pen.fillRect(0, 0, SIDE, SIDE);
    const one = SIDE / 4;
    for (let x = 0; x < 4; x++)
      for (let y = 0; y < 4; y++) {
        pen.fillStyle = grey((x + y) % 2 ? 250 : 205 + random() * 12);
        pen.fillRect(x * one + 3, y * one + 3, one - 6, one - 6);
      }
  },
  cloth(pen, random) {
    pen.fillStyle = grey(236);
    pen.fillRect(0, 0, SIDE, SIDE);
    for (let i = 0; i < 9000; i++) {
      pen.fillStyle = random() > 0.5 ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.09)";
      const long = 3 + random() * 8;
      const [x, y] = [random() * SIDE, random() * SIDE];
      if (i % 2) pen.fillRect(x, y, 1.5, long);
      else pen.fillRect(x, y, long, 1.5);
    }
  },
  plaster(pen, random) {
    pen.fillStyle = grey(242);
    pen.fillRect(0, 0, SIDE, SIDE);
    speckle(pen, random, 500, 0.05);
  },
  snow(pen, random) {
    pen.fillStyle = grey(250);
    pen.fillRect(0, 0, SIDE, SIDE);
    speckle(pen, random, 700, 0.05);
  },
  grass(pen, random) {
    pen.fillStyle = grey(215);
    pen.fillRect(0, 0, SIDE, SIDE);
    for (let i = 0; i < 1500; i++) {
      pen.fillStyle = random() > 0.5 ? "rgba(255,255,255,.22)" : "rgba(0,20,0,.2)";
      pen.fillRect(random() * SIDE, random() * SIDE, 4, 8 + random() * 10);
    }
  },
};
const grey = (n: number) => `rgb(${Math.round(n)},${Math.round(n)},${Math.round(n)})`;
function speckle(pen: Pen, random: () => number, count: number, strength: number) {
  for (let i = 0; i < count; i++) {
    pen.fillStyle = `rgba(0,0,0,${random() * strength})`;
    const s = 2 + random() * 7;
    pen.fillRect(random() * SIDE, random() * SIDE, s, s);
  }
}
function rows(pen: Pen, random: () => number, down: number, across: number, gap: number) {
  pen.fillStyle = grey(110);
  pen.fillRect(0, 0, SIDE, SIDE);
  const [w, h] = [SIDE / across, SIDE / down];
  for (let y = 0; y < down; y++)
    for (let x = -1; x < across; x++) {
      const [left, top] = [x * w + (y % 2 ? w / 2 : 0) + gap / 2, y * h + gap / 2];
      // The one over the edge has to go on at the other side.
      pen.fillStyle = grey(200 + ((x + across) % across === across - 1 ? 30 : random() * 52));
      pen.fillRect(left, top, w - gap, h - gap);
    }
}

const pictures = new Map<Material, THREE.Texture | null>();
function surface(material: Material): THREE.Texture | null {
  // Checks run where nothing can be drawn, and need only the shapes.
  if (typeof document === "undefined") return null;
  if (!pictures.has(material)) {
    const draw = SURFACES[material];
    let texture: THREE.Texture | null = null;
    if (draw) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = SIDE;
      draw(canvas.getContext("2d")!, seeded(material));
      texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearMipmapNearestFilter;
    }
    pictures.set(material, texture);
  }
  return pictures.get(material)!;
}

const FEEL: Record<Material, { gloss: number; shine: number }> = {
  plastic: { gloss: 46, shine: 0.6 },
  skin: { gloss: 14, shine: 0.1 },
  wood: { gloss: 20, shine: 0.25 },
  cloth: { gloss: 6, shine: 0.05 },
  metal: { gloss: 70, shine: 1.5 },
  glass: { gloss: 200, shine: 1.6 },
  glow: { gloss: 1, shine: 0 },
  snow: { gloss: 10, shine: 0.2 },
  stone: { gloss: 9, shine: 0.12 },
  brick: { gloss: 9, shine: 0.12 },
  grass: { gloss: 5, shine: 0 },
  tiles: { gloss: 80, shine: 0.7 },
  plaster: { gloss: 7, shine: 0.06 },
};

const paints = new Map<string, THREE.Material>();
/** One for each colour and material, shared by all parts. */
export function paint(colour: string, material: Material = "plastic"): THREE.Material {
  const key = `${colour}/${material}`;
  let made = paints.get(key);
  if (!made) {
    if (material === "glow") {
      made = new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(2.2) });
    } else {
      const isGlass = material === "glass";
      made = toy({
        colour,
        ...FEEL[material],
        // The cold edge is for people and things. A wall seen from its side would be all edge.
        edge: ["plaster", "tiles", "brick", "stone", "wood", "grass"].includes(material) ? 0.12 : 1,
        picture: surface(material),
        opacity: isGlass ? 0.42 : 1,
      });
      made.transparent = isGlass;
    }
    paints.set(key, made);
  }
  return made;
}

const shapes = new Map<string, THREE.BufferGeometry>();
export function geometry(shape: Part["shape"], [w, h, d]: readonly number[], round = 0.07) {
  const key = `${shape}/${w}/${h}/${d}/${round}`;
  let made = shapes.get(key);
  if (made) return made;
  const least = Math.min(w!, h!, d!);
  if (shape === "box") {
    // Rounding catches the light at the edges, which is what makes a block look like a toy.
    const radius = Math.min(round, least / 2.02);
    made = new RoundedBoxGeometry(w, h, d, least < 0.15 ? 1 : least < 0.6 ? 2 : 3, radius);
  } else if (shape === "cylinder") {
    const [r, bevel] = [0.5, Math.min(0.5, round / least) * 0.5];
    const outline = [
      [0, -0.5],
      [r - bevel, -0.5],
      [r, -0.5 + bevel * Math.min(1, w! / h!)],
      [r, 0.5 - bevel * Math.min(1, w! / h!)],
      [r - bevel, 0.5],
      [0, 0.5],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    made = new THREE.LatheGeometry(outline, 24).scale(w!, h!, d!);
  } else if (shape === "cone") made = new THREE.ConeGeometry(0.5, 1, 24).scale(w!, h!, d!);
  else if (shape === "sphere") made = new THREE.SphereGeometry(0.5, 28, 18).scale(w!, h!, d!);
  else made = new THREE.TorusGeometry(0.42, 0.08, 10, 32).scale(w!, h!, d!);
  if (shape === "cylinder") made.computeVertexNormals();
  lay(made, w!, h!, d!);
  shapes.set(key, made);
  return made;
}

/** Lays surfaces on in blocks, so that a plank is as wide on a table as on a wall. */
function lay(shape: THREE.BufferGeometry, w: number, h: number, d: number) {
  const [at, normal] = [shape.getAttribute("position")!, shape.getAttribute("normal")!];
  const uv = new Float32Array(at.count * 2);
  // Grain runs along a beam, also when it stands.
  const stands = h > w * 1.4 && h > d * 1.4;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const [nx, ny, nz] = [normal.getX(i), normal.getY(i), normal.getZ(i)].map(Math.abs);
    let [u, v] = [x, y];
    if (nx! > ny! && nx! > nz!) u = z;
    else if (ny! > nz!) {
      [u, v] = d > w * 1.4 ? [z, x] : [x, z];
    }
    if (stands) [u, v] = [v, u];
    uv[i * 2] = u / COVERS;
    uv[i * 2 + 1] = v / COVERS;
  }
  shape.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export function mesh(
  shape: Part["shape"],
  size: readonly number[],
  at: readonly number[],
  material: THREE.Material,
  round?: number,
) {
  const made = new THREE.Mesh(geometry(shape, size, round), material);
  made.position.set(at[0]!, at[1]!, at[2]!);
  const shines = material instanceof THREE.MeshBasicMaterial;
  made.castShadow = !shines && !material.transparent;
  made.receiveShadow = !shines;
  return made;
}

export function partMesh({ shape, size, at, turn, colour, material }: Part): THREE.Mesh {
  const made = mesh(shape, size, at, paint(colour, material));
  if (turn)
    made.rotation.set(...(turn.map((d) => (d * Math.PI) / 180) as [number, number, number]));
  return made;
}

export function group(...kids: THREE.Object3D[]) {
  const made = new THREE.Group();
  if (kids.length) made.add(...kids);
  return made;
}

export const box = (size: number[], at: number[], m: THREE.Material, round?: number) =>
  mesh("box", size, at, m, round);
export const put = <T extends THREE.Object3D>(it: T, x: number, y: number, z: number) => {
  it.position.set(x, y, z);
  return it;
};
