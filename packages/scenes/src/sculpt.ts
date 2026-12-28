import * as THREE from "three";

/** Soft shapes from a few sums, for what blocks cannot show: hats, collars, tails. */

/** One surface over u and v, each from 0 to 1. Closed ones meet themselves again after a round. */
export function sheet(
  at: (u: number, v: number) => readonly [number, number, number],
  [across, up]: [number, number],
): THREE.BufferGeometry {
  const [spots, uv, index]: [number[], number[], number[]] = [[], [], []];
  for (let k = 0; k <= up; k++)
    for (let i = 0; i <= across; i++) {
      const p = at(i / across, k / up);
      spots.push(...p);
      uv.push(i / across, k / up);
    }
  const n = across + 1;
  for (let k = 0; k < up; k++)
    for (let i = 0; i < across; i++) {
      const a = k * n + i;
      index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
    }
  const made = new THREE.BufferGeometry();
  made.setAttribute("position", new THREE.Float32BufferAttribute(spots, 3));
  made.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  made.setIndex(index);
  made.computeVertexNormals();
  meet(made, n, up + 1);
  return made;
}

/** Where a round shape closes, both ends take the same light, or a line is seen there. */
function meet(shape: THREE.BufferGeometry, n: number, rows: number) {
  const [at, normal] = [shape.getAttribute("position")!, shape.getAttribute("normal")!];
  const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
  for (let k = 0; k < rows; k++) {
    const [first, last] = [k * n, k * n + n - 1];
    a.fromBufferAttribute(at, first);
    if (a.distanceTo(b.fromBufferAttribute(at, last)) > 1e-4) continue;
    a.fromBufferAttribute(normal, first).add(b.fromBufferAttribute(normal, last)).normalize();
    for (const i of [first, last]) normal.setXYZ(i, a.x, a.y, a.z);
  }
}

/** Turned like a pot: radius and height from the foot to the top. `bend` moves each point. */
export function turned(
  outline: readonly (readonly [number, number])[],
  bend?: (angle: number, r: number, y: number) => readonly [number, number, number],
  across = 40,
) {
  return sheet(
    (u, v) => {
      const angle = u * Math.PI * 2;
      const [r, y] = outline[Math.round(v * (outline.length - 1))]!;
      return bend?.(angle, r, y) ?? [Math.sin(angle) * r, y, Math.cos(angle) * r];
    },
    [across, outline.length - 1],
  );
}

/** A quarter bow from the side to the top. `square` above 1 makes it more like a box. */
export function dome(r: number, foot: number, high: number, square = 1, steps = 10) {
  return Array.from({ length: steps + 1 }, (_, i): [number, number] => {
    const a = (i / steps) * (Math.PI / 2);
    return [r * Math.cos(a) ** (1 / square), foot + high * Math.sin(a) ** (1 / square)];
  });
}

/** A flat piece with a thickness: once over the upper side and back under it. */
export function plate(
  at: (u: number, v: number) => readonly [number, number, number],
  thick: number,
  [across, out]: [number, number] = [40, 6],
) {
  return sheet(
    (u, v) => {
      const [x, y, z] = at(u, v < 0.5 ? v * 2 : (1 - v) * 2);
      return [x, y + (v < 0.5 ? -thick / 2 : thick / 2), z];
    },
    [across, out * 2],
  );
}

export function solid(shape: THREE.BufferGeometry, m: THREE.Material) {
  const made = new THREE.Mesh(shape, m);
  made.castShadow = made.receiveShadow = true;
  return made;
}
