import * as THREE from "three";
import { geometry, mesh } from "../parts.ts";
import { seeded } from "../sums.ts";
import type { Piece } from "./blocks.ts";
import { COVERS, isOwn, paintOf } from "./paints.ts";

/** Makes shapes of the pieces that ready things are written with. */

const shapes = new Map<string, THREE.BufferGeometry>();
function kept(key: string, make: () => THREE.BufferGeometry) {
  let made = shapes.get(key);
  if (!made) {
    made = make();
    shapes.set(key, made);
  }
  return made;
}

/** Flat faces from corners, each with its own direction, and a surface laid on in blocks. */
function faces(list: THREE.Vector3[][], covers: number) {
  const [at, normal, uv]: number[][] = [[], [], []];
  for (const corners of list) {
    const [a, b, c] = corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const out = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // Rows lie level, also on a slope.
    const across = new THREE.Vector3(0, 1, 0).cross(out);
    if (across.lengthSq() < 0.001) across.set(1, 0, 0);
    across.normalize();
    const up = out.clone().cross(across);
    for (let i = 1; i < corners.length - 1; i++)
      for (const p of [corners[0]!, corners[i]!, corners[i + 1]!]) {
        at!.push(p.x, p.y, p.z);
        normal!.push(out.x, out.y, out.z);
        uv!.push(p.dot(across) / covers, p.dot(up) / covers);
      }
  }
  const made = new THREE.BufferGeometry();
  made.setAttribute("position", new THREE.Float32BufferAttribute(at!, 3));
  made.setAttribute("normal", new THREE.Float32BufferAttribute(normal!, 3));
  made.setAttribute("uv", new THREE.Float32BufferAttribute(uv!, 2));
  return made;
}
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function gableOf(w: number, h: number, d: number, covers: number) {
  const [x, y, z] = [w / 2, h / 2, d / 2];
  return faces(
    [
      [v(-x, -y, z), v(x, -y, z), v(0, y, z)],
      [v(x, -y, -z), v(-x, -y, -z), v(0, y, -z)],
    ],
    covers,
  );
}
/** Two slopes with thick edges. `h` is how high the ridge is over the eaves. */
function roofOf(w: number, h: number, d: number, covers: number) {
  const [x, y, z, t] = [w / 2, h / 2, d / 2, 0.24];
  return faces(
    [-1, 1].flatMap((s) => {
      const [eave, ridge] = [s * x, 0];
      const at = (px: number, py: number, pz: number) => v(px, py, pz);
      const slope = [at(eave, -y, z), at(eave, -y, -z), at(ridge, y, -z), at(ridge, y, z)];
      const under = slope.map((p) => p.clone().setY(p.y - t));
      const front = [slope[0]!, slope[3]!, under[3]!, under[0]!];
      const back = [slope[2]!, slope[1]!, under[1]!, under[2]!];
      const edge = [slope[1]!, slope[0]!, under[0]!, under[1]!];
      const all = [slope, front, back, edge, [...under].reverse()];
      return s > 0 ? all : all.map((f) => [...f].reverse());
    }),
    covers,
  );
}
function spireOf(w: number, h: number, d: number, covers: number) {
  const [x, y, z] = [w / 2, h / 2, d / 2];
  const foot = [v(-x, -y, z), v(x, -y, z), v(x, -y, -z), v(-x, -y, -z)];
  return faces(
    foot.map((p, i) => [p, foot[(i + 1) % 4]!, v(0, y, 0)]),
    covers,
  );
}
/** A clump of leaves: each lies on a ball, a little turned, and takes the light of the ball. */
function foliageOf(w: number, h: number, d: number) {
  const random = seeded(`${w}/${h}/${d}`);
  const [at, normal, uv]: number[][] = [[], [], []];
  const size = Math.min(w, h, d);
  const count = Math.round(70 + size * 45);
  const [out, side, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count;
    const turn = i * 2.39996;
    const r = Math.sqrt(1 - y * y);
    out.set(Math.cos(turn) * r, y, Math.sin(turn) * r);
    side
      .set(random() - 0.5, random() - 0.5, random() - 0.5)
      .cross(out)
      .normalize();
    up.copy(out)
      .cross(side)
      .addScaledVector(out, 0.5 + random() * 0.5)
      .normalize();
    const far = 0.43 + random() * 0.08;
    const c = v(out.x * w * far, out.y * h * far, out.z * d * far);
    const long = 0.17 + size * 0.075 + random() * 0.1;
    const corners = [
      c.clone().addScaledVector(up, -long),
      c.clone().addScaledVector(side, long * 0.62),
      c.clone().addScaledVector(up, long),
      c.clone().addScaledVector(side, -long * 0.62),
    ];
    const [u, w2] = [
      (Math.floor(random() * 16) + 0.5) / 16,
      (Math.floor(random() * 16) + 0.5) / 16,
    ];
    // Seen from both sides, with the light of the outside.
    for (const k of [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0]) {
      at!.push(...corners[k]!.toArray());
      normal!.push(out.x, out.y, out.z);
      uv!.push(u, w2);
    }
  }
  const core = new THREE.IcosahedronGeometry(0.43, 2).scale(w, h, d);
  const [p, n] = [core.getAttribute("position")!, core.getAttribute("normal")!];
  for (let i = 0; i < p.count; i++) {
    at!.push(p.getX(i), p.getY(i), p.getZ(i));
    normal!.push(n.getX(i), n.getY(i), n.getZ(i));
    uv!.push(0.03, 0.03);
  }
  const made = new THREE.BufferGeometry();
  made.setAttribute("position", new THREE.Float32BufferAttribute(at!, 3));
  made.setAttribute("normal", new THREE.Float32BufferAttribute(normal!, 3));
  made.setAttribute("uv", new THREE.Float32BufferAttribute(uv!, 2));
  return made;
}

/** Surfaces of `parts.ts` lie three blocks wide. */
const USUAL = 3;
/** Edges that nobody sees from there are left out, because a street has thousands of them. */
function plain(shape: Piece["shape"], [w, h, d]: Piece["size"], covers: number) {
  const made =
    shape === "box"
      ? new THREE.BoxGeometry(w, h, d)
      : shape === "cylinder"
        ? new THREE.CylinderGeometry(0.5, 0.5, 1, 18).scale(w, h, d)
        : shape === "sphere"
          ? new THREE.SphereGeometry(0.5, 10, 8).scale(w, h, d)
          : shape === "cone"
            ? new THREE.ConeGeometry(0.5, 1, 6).scale(w, h, d)
            : undefined;
  if (!made) return;
  const [at, normal] = [made.getAttribute("position")!, made.getAttribute("normal")!];
  const uv = made.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const [nx, ny, nz] = [normal.getX(i), normal.getY(i), normal.getZ(i)].map(Math.abs);
    if (nx! > ny! && nx! > nz!) uv.setXY(i, z / covers, y / covers);
    else if (ny! > nz!) uv.setXY(i, x / covers, z / covers);
    else uv.setXY(i, x / covers, y / covers);
  }
  return made;
}
function shapeOf(
  { shape, size, material }: Piece,
  isFar: boolean,
): THREE.BufferGeometry | undefined {
  const [w, h, d] = size;
  const covers = isOwn(material) ? COVERS[material] : USUAL;
  const key = [shape, ...size, covers].join("/");
  if (shape === "gable") return kept(key, () => gableOf(w, h, d, covers));
  if (shape === "roof") return kept(key, () => roofOf(w, h, d, covers));
  if (shape === "spire") return kept(key, () => spireOf(w, h, d, covers));
  if (shape === "foliage") return kept(key, () => foliageOf(w, h, d));
  if (shape === "words") return;
  if (isFar && ["box", "cylinder", "sphere", "cone"].includes(shape) && material !== "pane")
    return kept(`${key}/far`, () => plain(shape, size, covers)!);
  if (!isOwn(material)) return;
  return kept(`${key}/${material === "pane"}`, () => {
    if (material === "pane" && shape === "box") return new THREE.BoxGeometry(w, h, d);
    const made = geometry(shape, size, 0.05).clone();
    const uv = made.getAttribute("uv") as THREE.BufferAttribute;
    // A pane shows its whole picture once.
    if (material === "pane")
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, (uv.getX(i) * USUAL) / w + 0.5, (uv.getY(i) * USUAL) / h + 0.5);
    else
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, (uv.getX(i) * USUAL) / covers, (uv.getY(i) * USUAL) / covers);
    return made;
  });
}

/** `isFar` leaves out what makes a block round. */
export function pieceMesh(piece: Piece, isFar = false): THREE.Mesh {
  const { shape, size, at, turn, colour, material } = piece;
  const paint = paintOf(colour, material);
  const own = shapeOf(piece, isFar);
  let made: THREE.Mesh;
  if (own) {
    made = new THREE.Mesh(own, paint);
    made.position.set(...at);
    made.castShadow = made.receiveShadow = true;
  } else made = mesh(shape as "box", size, at, paint);
  if (turn) made.rotation.set(...(turn.map((n) => (n * Math.PI) / 180) as Piece["size"]));
  return made;
}
