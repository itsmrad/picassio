import type { Readable } from "node:stream";
import { type Ffmpeg, seconds } from "../../media/ffmpeg.ts";
import type { VideoInfo } from "../../media/info.ts";
import { normalise, shrink as smaller } from "../../media/picture.ts";
import { readText, type TextBlock } from "./text.ts";

/**
 * One pass over a video that keeps only what the measurements need: a colour thumbnail and a small
 * grey picture of every frame, a few colour samples, and where text was seen.
 */

const LONG_SIDE = 160;
const GREY_DIVIDER = 2;
const THUMB_DIVIDER = 5;
const TEXT_LONG_SIDE = 640;
export const TEXT_FPS = 10;
const MAX_FPS = 31;
const COLOR_SAMPLES_PER_SECOND = 2;

export interface Size {
  width: number;
  height: number;
}
export interface VideoShape extends VideoInfo {
  durationMs: number;
}

/** The last steps for reading pictures: this size, in the colours a person sees. */
export function toRgb(info: VideoShape, { width, height }: Size): string {
  // High dynamic range is brought down first, on a smaller picture, because it is slow.
  const sdr = info.hdr ? `${normalise(info, smaller(info, { long: 1280 }))},` : "";
  return `${sdr}scale=${width}:${height}:flags=area,format=rgb24`;
}
/** A stretch of the video that was read without a gap. */
export interface Scan {
  startMs: number;
  fps: number;
  frames: number;
  thumbSize: Size;
  /** RGB, one per frame. */
  thumbs: Uint8Array[];
  greySize: Size;
  grey: Uint8Array[];
  colorSize: Size;
  colors: Array<{ atMs: number; rgb: Uint8Array }>;
  text: Array<{ atMs: number; blocks: TextBlock[] }>;
}
export interface Span {
  startMs: number;
  lengthMs: number;
}

/** Long videos are read in pieces: the opening, then windows spread evenly over the rest. */
export function planSpans(durationMs: number): Span[] {
  const [opening, piece, pieces] = [60_000, 30_000, 7];
  if (durationMs <= 300_000) return [{ startMs: 0, lengthMs: durationMs }];
  const step = (durationMs - opening) / pieces;
  return [
    { startMs: 0, lengthMs: opening },
    ...Array.from({ length: pieces }, (_, i) => ({
      startMs: Math.round(opening + step * i + (step - piece) / 2),
      lengthMs: piece,
    })),
  ];
}

const fit = (info: Size, longSide: number, multiple: number): Size => {
  const scale = longSide / Math.max(info.width, info.height);
  const snap = (x: number) => Math.max(multiple, Math.round((x * scale) / multiple) * multiple);
  return { width: snap(info.width), height: snap(info.height) };
};

export async function scan(
  ffmpeg: Ffmpeg,
  path: string,
  info: VideoShape,
  span: Span,
  signal?: AbortSignal,
): Promise<Scan> {
  const fps = info.fps > MAX_FPS ? 30 : info.fps;
  const colorSize = fit(info, LONG_SIDE, GREY_DIVIDER * THUMB_DIVIDER);
  const textSize = fit(info, TEXT_LONG_SIDE, 2);
  const greySize = divide(colorSize, GREY_DIVIDER);
  const thumbSize = divide(colorSize, THUMB_DIVIDER);
  const result: Scan = {
    startMs: span.startMs,
    fps,
    frames: 0,
    thumbSize,
    thumbs: [],
    greySize,
    grey: [],
    colorSize,
    colors: [],
    text: [],
  };
  const colorEvery = Math.max(1, Math.round(fps / COLOR_SAMPLES_PER_SECOND));

  const read = (rate: string, size: Size, use: (rgb: Buffer, i: number) => void) =>
    ffmpeg.run(
      [
        ...["-ss", seconds(span.startMs), "-t", seconds(span.lengthMs), "-i", path],
        ...["-map", "0:V:0", "-vf", `${rate},${toRgb(info, size)}`],
        ...["-f", "rawvideo", "pipe:1"],
      ],
      { signal, read: (stdout) => eachPiece(stdout, size.width * size.height * 3, use) },
    );
  await Promise.all([
    read(`fps=${fps}`, colorSize, (rgb, i) => {
      result.thumbs.push(shrink(rgb, colorSize, THUMB_DIVIDER));
      result.grey.push(toGrey(shrink(rgb, colorSize, GREY_DIVIDER)));
      if (i % colorEvery === 0) {
        const atMs = span.startMs + Math.round((i * 1000) / fps);
        result.colors.push({ atMs, rgb: Uint8Array.from(rgb) });
      }
    }),
    read(`fps=${TEXT_FPS}:round=down`, textSize, (rgb, i) => {
      const atMs = span.startMs + Math.round((i * 1000) / TEXT_FPS);
      result.text.push({ atMs, blocks: readText(rgb, textSize) });
    }),
  ]);
  result.frames = result.thumbs.length;
  if (!result.frames) throw new Error("No pictures could be read from this video.");
  return result;
}

const divide = ({ width, height }: Size, by: number): Size => ({
  width: width / by,
  height: height / by,
});

/** Averages blocks of `by` by `by` pixels. */
function shrink(rgb: Uint8Array, { width, height }: Size, by: number): Uint8Array {
  const [w, h] = [width / by, height / by];
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let [r, g, b] = [0, 0, 0];
      for (let dy = 0; dy < by; dy++) {
        let at = ((y * by + dy) * width + x * by) * 3;
        for (let dx = 0; dx < by; dx++, at += 3) {
          r += rgb[at]!;
          g += rgb[at + 1]!;
          b += rgb[at + 2]!;
        }
      }
      const to = (y * w + x) * 3;
      const n = by * by;
      out[to] = r / n;
      out[to + 1] = g / n;
      out[to + 2] = b / n;
    }
  }
  return out;
}

export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function toGrey(rgb: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgb.length / 3);
  for (let i = 0; i < out.length; i++) {
    out[i] = luma(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
  }
  return out;
}

/** Cuts a byte stream into pieces of exactly `size` bytes. The piece is reused between calls. */
async function eachPiece(
  stream: Readable,
  size: number,
  use: (piece: Buffer, index: number) => void,
) {
  const piece = Buffer.allocUnsafe(size);
  let filled = 0;
  let index = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    for (let from = 0; from < chunk.length; ) {
      const n = Math.min(size - filled, chunk.length - from);
      chunk.copy(piece, filled, from, from + n);
      filled += n;
      from += n;
      if (filled === size) {
        use(piece, index++);
        filled = 0;
      }
    }
  }
}
