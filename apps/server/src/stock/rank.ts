import { createCanvas, type Canvas as Drawing, type Image } from "@napi-rs/canvas";
import type { Canvas } from "@picassio/core";
import type { StockFile } from "./sources.ts";

/** Which pictures suit a film, decided by code. Whether one shows what is said takes eyes. */

type Shape = Pick<Canvas, "width" | "height">;
/** Larger than this, and a picture looks soft. A wide Full HD clip fills a tall frame at 1.78. */
const MOST_ENLARGED = 1.8;
const SMALL_WORDS = new Set(["a", "an", "the", "of", "in", "on", "at", "and", "with", "for", "to"]);

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !SMALL_WORDS.has(word))
    // "sharks" and "shark" are the same thing.
    .map((word) => (word.length > 3 ? word.replace(/(?<!s)s$/, "") : word));

/** How many of the words asked for are in a title, from 0 to 1. */
export function sharedWords(query: string, title: string): number {
  const asked = wordsOf(query);
  const has = new Set(wordsOf(title));
  return asked.length ? asked.filter((word) => has.has(word)).length / asked.length : 0;
}

/** How much of a picture is still seen when it fills the frame, from 0 to 1. */
export function keptShare({ width, height }: Shape, frame: Shape): number {
  const ratio = width / height / (frame.width / frame.height);
  return Math.min(ratio, 1 / ratio);
}

/** Undefined when it is too small for the frame. More is better. */
export function suits(
  item: Pick<StockFile, "title" | "about" | "width" | "height">,
  { query, place, frame }: { query: string; place: number; frame: Shape },
): number | undefined {
  const { title, about = "", width, height } = item;
  if (!width || !height) return undefined;
  if (Math.max(frame.width / width, frame.height / height) > MOST_ENLARGED) return undefined;
  // The source knows more than the title says, so its order counts as much.
  const words = sharedWords(query, title) + sharedWords(query, about) / 2;
  return words + keptShare({ width, height }, frame) + 1 / (1 + place / 6);
}

const GRID = 32;
export interface Seen {
  /** Which part fills the frame: 0 is the left or the top, 1 the right or the bottom. */
  focus: number;
  /** How much of what there is to see lies in that part, from 0 to 1. */
  clear: number;
  /** Alike for the same picture in another size. */
  print: bigint;
}

/** Looks at a small copy: where the thing is, and whether another picture is the same one. */
export function lookOver(picture: Image | Drawing, frame: Shape): Seen {
  const canvas = createCanvas(GRID, GRID);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(picture, 0, 0, GRID, GRID);
  const { data } = ctx.getImageData(0, 0, GRID, GRID);
  const light = (x: number, y: number) => {
    const i = (y * GRID + x) * 4;
    return 0.3 * data[i]! + 0.6 * data[i + 1]! + 0.1 * data[i + 2]!;
  };
  // The frame is moved along the side that is too long, so detail is added up along that one.
  const isWide = picture.width / picture.height > frame.width / frame.height;
  const detail = Array<number>(GRID).fill(0);
  for (let y = 1; y < GRID; y++) {
    for (let x = 1; x < GRID; x++) {
      const edge =
        Math.abs(light(x, y) - light(x - 1, y)) + Math.abs(light(x, y) - light(x, y - 1));
      detail[isWide ? x : y]! += edge;
    }
  }
  const all = detail.reduce((a, b) => a + b, 0) || 1;
  const size = Math.max(1, Math.round(keptShare(picture, frame) * GRID));
  const room = GRID - size;
  let best = { focus: 0.5, clear: size / GRID, worth: 0 };
  for (let from = 0; from <= room; from++) {
    const focus = room ? from / room : 0.5;
    const clear = detail.slice(from, from + size).reduce((a, b) => a + b, 0) / all;
    // Things are mostly in the middle, so another place has to be clearly better.
    const worth = clear * (1 - 0.3 * Math.abs(focus - 0.5) * 2);
    if (worth > best.worth) best = { focus, clear, worth };
  }
  let print = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const isLighter =
        light(x * 4 + 2, y * 4 + 2) > light(Math.min(GRID - 1, x * 4 + 5), y * 4 + 2);
      print = (print << 1n) | (isLighter ? 1n : 0n);
    }
  }
  return { focus: best.focus, clear: best.clear, print };
}

/** The same picture, also when one is smaller or was saved again. */
export function isSamePicture(a: bigint, b: bigint): boolean {
  let different = a ^ b;
  let count = 0;
  for (; different; different &= different - 1n) count++;
  return count <= 5;
}
