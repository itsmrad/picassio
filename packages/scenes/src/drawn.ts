import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { toy } from "./toy.ts";

/** Pictures that are drawn here and laid on blocks. Lengths in a drawing are in blocks too, y down. */
export type Pen = CanvasRenderingContext2D;

export function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: Math.ceil(width), height: Math.ceil(height) });
  const picture = new THREE.CanvasTexture(canvas);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.minFilter = THREE.LinearMipmapLinearFilter;
  picture.anisotropy = 4;
  return { pen: canvas.getContext("2d")!, picture };
}

/** Checks run where nothing can be drawn, and need only the shapes. */
export const canDraw = () => typeof document !== "undefined";

export const mixed = (colour: string, other: string, k: number) =>
  `#${new THREE.Color(colour).lerp(new THREE.Color(other), k).getHexString()}`;

export type Side = "front" | "back" | "side";
/** Pixels for each block: enough for a chest that fills the picture. */
const FINE = 420;

const worn = new Map<string, THREE.Material>();
/** A block with a drawing on its front, its back, and its sides. The top and the foot take the edge of the drawing. */
export function drawnBox(
  [w, h, d]: [number, number, number],
  key: string,
  draw: (pen: Pen, side: Side, w: number, h: number) => void,
  { round = 0.07, foot = 1 } = {},
) {
  const shape = new RoundedBoxGeometry(w, h, d, 3, round);
  const [at, normal] = [shape.getAttribute("position")!, shape.getAttribute("normal")!];
  const uv = new Float32Array(at.count * 2);
  const whole = 2 * w + d;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const isSide = Math.abs(normal.getX(i)) > Math.abs(normal.getZ(i)) + 0.001;
    const isBack = !isSide && z < 0;
    const u = isSide ? 2 * w + d / 2 + z * Math.sign(x) : isBack ? w + w / 2 - x : w / 2 + x;
    uv[i * 2] = u / whole;
    uv[i * 2 + 1] = y / h + 0.5;
    // Wider at the foot, as a skirt is.
    const wide = 1 + (foot - 1) * (0.5 - y / h);
    at.setXYZ(i, x * wide, y, z * wide);
  }
  shape.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const name = `${key}/${w}/${h}/${d}`;
  let material = worn.get(name);
  if (!material) {
    if (canDraw()) {
      const { pen, picture } = canvasOf(whole * FINE, h * FINE);
      for (const [side, left, wide] of [
        ["front", 0, w],
        ["back", w, w],
        ["side", 2 * w, d],
      ] as const) {
        pen.save();
        pen.scale(FINE, FINE);
        pen.translate(left, 0);
        pen.beginPath();
        pen.rect(0, 0, wide, h);
        pen.clip();
        draw(pen, side, wide, h);
        pen.restore();
      }
      material = toy({ colour: "#ffffff", picture, gloss: 10, shine: 0.1, edge: 1 });
    } else material = toy({ colour: "#ffffff" });
    worn.set(name, material);
  }
  const made = new THREE.Mesh(shape, material);
  made.castShadow = made.receiveShadow = true;
  return made;
}
