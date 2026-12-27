import { type Canvas, createCanvas } from "@napi-rs/canvas";
import { drawGraphic, type GraphicSpec, paletteFor, resolveTheme } from "@picassio/graphics";
import { registerFonts } from "@picassio/render/node";

/** Something must be on screen by now, whatever the narrator is saying. */
const FIRST_ITEM_MS = 200;
/** A picture is empty while less than this much of it is there. */
const EMPTY = 0.4;
/** From one item to the next while the picture is empty. */
const HURRY_MS = 750;
const STEP_MS = 250;
/** Small enough to draw many frames at once. */
const WIDTH = 256;
/** Pixels on a side of the squares in which something is looked for. */
const CELL = 8;
/** Three colour channels together. Paper grain stays below it. */
const DIFFERENT = 60;

export interface Shot {
  width: number;
  height: number;
  durationMs: number;
}

/**
 * How much of a finished graphic is there at each moment, from 0 to 1. Measured on drawn frames, so it
 * holds for every template: the squares of the frame that something stands on are counted.
 */
export function fullness(graphic: GraphicSpec, shot: Shot, times: number[]): number[] {
  registerFonts();
  const scale = WIDTH / Math.max(shot.width, shot.height);
  const canvas = createCanvas(Math.round(shot.width * scale), Math.round(shot.height * scale));
  const ground = hex(paletteFor(resolveTheme(graphic.theme), graphic.ground ?? "base").bg);
  const count = (localMs: number) => {
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(scale, scale);
    drawGraphic(ctx as unknown as CanvasRenderingContext2D, graphic, { ...shot, localMs });
    ctx.restore();
    return filledCells(canvas, ground);
  };
  const last = graphic.beats?.at(-1) ?? 0;
  const finished = count(Math.min(shot.durationMs - 400, last + 1300));
  return times.map((ms) => (finished ? Math.min(1, count(ms) / finished) : 1));
}

function filledCells(canvas: Canvas, ground: number[]): number {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  let filled = 0;
  for (let y = 0; y < height; y += CELL)
    for (let x = 0; x < width; x += CELL) {
      let different = 0;
      for (let i = 0; i < CELL * CELL && different < 3; i++) {
        const at = ((y + Math.floor(i / CELL)) * width + x + (i % CELL)) * 4;
        const off = [0, 1, 2].reduce(
          (sum, c) => sum + Math.abs((data[at + c] ?? 0) - ground[c]!),
          0,
        );
        if (off > DIFFERENT) different++;
      }
      if (different >= 3) filled++;
    }
  return filled;
}

const hex = (color: string) => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));

/**
 * Items appear as the narrator names them, but nobody waits in front of an empty picture: the first one
 * comes at once, and the next ones come early while most of the picture is missing.
 */
export function fillEarly(graphic: GraphicSpec, shot: Shot): GraphicSpec {
  // A single item, such as a figure that counts up, fills the frame until its word.
  if (!graphic.beats || graphic.beats.length < 2) return graphic;
  const beats = [...graphic.beats];
  beats[0] = Math.min(beats[0]!, FIRST_ITEM_MS);
  for (let next = 1; next < beats.length; next++) {
    const early = beats[next - 1]! + HURRY_MS;
    if (beats[next]! <= early) continue;
    const [there] = fullness({ ...graphic, beats }, shot, [beats[next]! - STEP_MS]);
    if (there! >= EMPTY) break;
    beats[next] = early;
  }
  return { ...graphic, beats };
}

/** The longest time that most of the picture is missing. */
export function longestEmptyMs(graphic: GraphicSpec, shot: Shot): number {
  const times = Array.from(
    { length: Math.floor(shot.durationMs / STEP_MS) },
    (_, i) => i * STEP_MS,
  );
  let longest = 0;
  let run = 0;
  for (const there of fullness(graphic, shot, times.slice(0, -2))) {
    run = there < EMPTY ? run + STEP_MS : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}
