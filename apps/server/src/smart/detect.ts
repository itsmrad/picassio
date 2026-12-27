import { Tensor } from "onnxruntime-node";
import type { Models } from "./models.ts";

/** A picture as rows of RGB bytes. */
export interface Picture {
  data: Uint8Array;
  width: number;
  height: number;
}

/** A rectangle by its centre and size, as fractions of the picture. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}
export interface Face extends Box {
  /** Right eye, left eye, nose, right and left corner of the mouth. */
  points: [number, number][];
}
export interface Thing extends Box {
  person: boolean;
  animal: boolean;
}

const FACE_INPUT = 640;
const THING_INPUT = 416;
const STRIDES = [8, 16, 32];

export async function findFaces(models: Models, picture: Picture): Promise<Face[]> {
  const model = await models.session("faces");
  const { tensor, scale } = letterbox(picture, FACE_INPUT, 0);
  const output = await model.run({ input: tensor });
  const read = (name: string) => output[name]!.data as Float32Array;
  const toX = (v: number) => v / scale / picture.width;
  const toY = (v: number) => v / scale / picture.height;
  const faces: Face[] = [];
  for (const stride of STRIDES) {
    const cells = FACE_INPUT / stride;
    const [cls, obj, box, points] = [
      read(`cls_${stride}`),
      read(`obj_${stride}`),
      read(`bbox_${stride}`),
      read(`kps_${stride}`),
    ];
    for (let i = 0; i < cells * cells; i++) {
      const score = Math.sqrt(cls[i]! * obj[i]!);
      if (score < 0.6) continue;
      const [column, row] = [i % cells, Math.floor(i / cells)];
      faces.push({
        score,
        x: toX((column + box[i * 4]!) * stride),
        y: toY((row + box[i * 4 + 1]!) * stride),
        w: toX(Math.exp(box[i * 4 + 2]!) * stride),
        h: toY(Math.exp(box[i * 4 + 3]!) * stride),
        points: [0, 1, 2, 3, 4].map((p) => [
          toX((column + points[i * 10 + p * 2]!) * stride),
          toY((row + points[i * 10 + p * 2 + 1]!) * stride),
        ]),
      });
    }
  }
  return best(faces);
}

export async function findThings(models: Models, picture: Picture): Promise<Thing[]> {
  const model = await models.session("things");
  const { tensor, scale } = letterbox(picture, THING_INPUT, 114);
  const output = (await model.run({ images: tensor })).output!.data as Float32Array;
  const things: Thing[] = [];
  let at = 0;
  for (const stride of STRIDES) {
    const cells = THING_INPUT / stride;
    for (let i = 0; i < cells * cells; i++, at += 85) {
      if (output[at + 4]! < 0.4) continue;
      let kind = 0;
      for (let k = 1; k < 80; k++) if (output[at + 5 + k]! > output[at + 5 + kind]!) kind = k;
      const score = output[at + 4]! * output[at + 5 + kind]!;
      if (score < 0.4) continue;
      things.push({
        score,
        person: kind === 0,
        // Bird, cat, dog, and so on, up to giraffe.
        animal: kind >= 14 && kind <= 23,
        x: ((output[at]! + (i % cells)) * stride) / scale / picture.width,
        y: ((output[at + 1]! + Math.floor(i / cells)) * stride) / scale / picture.height,
        w: (Math.exp(output[at + 2]!) * stride) / scale / picture.width,
        h: (Math.exp(output[at + 3]!) * stride) / scale / picture.height,
      });
    }
  }
  return best(things);
}

/** Fits a picture into the top left of a square, as blue, green, and red planes. */
function letterbox({ data, width, height }: Picture, size: number, padding: number) {
  const scale = size / Math.max(width, height);
  const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
  const plane = size * size;
  const values = new Float32Array(plane * 3).fill(padding);
  // Averages whole blocks of pixels, so shrinking does not make edges flicker.
  const block = Math.max(1, Math.round(1 / scale));
  for (let y = 0; y < h; y++) {
    const top = Math.min(height - block, Math.floor(y / scale));
    for (let x = 0; x < w; x++) {
      const left = Math.min(width - block, Math.floor(x / scale));
      let [r, g, b] = [0, 0, 0];
      for (let dy = 0; dy < block; dy++) {
        let p = ((top + dy) * width + left) * 3;
        for (let dx = 0; dx < block; dx++, p += 3) {
          r += data[p]!;
          g += data[p + 1]!;
          b += data[p + 2]!;
        }
      }
      const to = y * size + x;
      const n = block * block;
      values[to] = b / n;
      values[to + plane] = g / n;
      values[to + plane * 2] = r / n;
    }
  }
  return { tensor: new Tensor("float32", values, [1, 3, size, size]), scale };
}

/** Keeps the surest of boxes that cover the same thing. */
function best<T extends Box>(boxes: T[]): T[] {
  const kept: T[] = [];
  for (const box of boxes.sort((a, b) => b.score - a.score)) {
    if (!kept.some((k) => sharedArea(k, box) > 0.35)) kept.push(box);
  }
  return kept;
}

/** How much two boxes share: 0 is nothing, 1 is everything. */
export function sharedArea(a: Box, b: Box): number {
  const across = (c1: number, s1: number, c2: number, s2: number) =>
    Math.max(0, Math.min(c1 + s1 / 2, c2 + s2 / 2) - Math.max(c1 - s1 / 2, c2 - s2 / 2));
  const shared = across(a.x, a.w, b.x, b.w) * across(a.y, a.h, b.y, b.h);
  return shared / (a.w * a.h + b.w * b.h - shared);
}
