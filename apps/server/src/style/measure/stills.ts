import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Ffmpeg, seconds, TO_JPEG } from "../../media/ffmpeg.ts";
import { type Size, toRgb, type VideoShape } from "./scan.ts";

/** Single pictures at full detail, for texture and line measurements, evidence, and the look. */

export interface Still {
  atMs: number;
  size: Size;
  rgb: Buffer;
}

const LONGEST = 1280;
const AT_ONCE = 6;

export async function takeStills(
  ffmpeg: Ffmpeg,
  path: string,
  info: VideoShape,
  times: number[],
  signal?: AbortSignal,
  longest = LONGEST,
): Promise<Still[]> {
  const scale = Math.min(1, longest / Math.max(info.width, info.height));
  const even = (x: number) => Math.max(2, Math.round((x * scale) / 2) * 2);
  const size = { width: even(info.width), height: even(info.height) };
  const wanted = [...new Set(times)].sort((a, b) => a - b);
  const stills: Still[] = [];
  const worker = async () => {
    for (let atMs = wanted.shift(); atMs !== undefined; atMs = wanted.shift()) {
      const { stdout } = await ffmpeg.run(
        [
          ...["-ss", seconds(atMs), "-i", path, "-map", "0:V:0", "-frames:v", "1"],
          ...["-vf", toRgb(info, size)],
          ...["-f", "rawvideo", "pipe:1"],
        ],
        { signal, timeoutMs: 60_000 },
      );
      if (stdout.length === size.width * size.height * 3) stills.push({ atMs, size, rgb: stdout });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return stills.sort((a, b) => a.atMs - b.atMs);
}

/** One JPEG with the pictures side by side, left to right, then down. */
export async function contactSheet(ffmpeg: Ffmpeg, stills: Still[], signal?: AbortSignal) {
  const { width, height } = stills[0]!.size;
  const wide = width >= height;
  const columns = Math.min(stills.length, wide ? 4 : 6);
  const cell = wide ? 384 : 216;
  return jpegs(
    ffmpeg,
    stills,
    `scale=${cell}:-2,tile=${columns}x${Math.ceil(stills.length / columns)}:padding=6`,
    signal,
  );
}

/** One JPEG with a few pictures at their own size, left to right, then down. */
export function grid(ffmpeg: Ffmpeg, stills: Still[], signal?: AbortSignal) {
  const { width, height } = stills[0]!.size;
  const columns = Math.min(stills.length, width >= height ? 3 : 6);
  const rows = Math.ceil(stills.length / columns);
  return jpegs(ffmpeg, stills, `tile=${columns}x${rows}:padding=6`, signal);
}

/** A small JPEG of each picture. */
export async function thumbnails(ffmpeg: Ffmpeg, stills: Still[], signal?: AbortSignal) {
  return Promise.all(
    stills.map(async (still) => ({
      atMs: still.atMs,
      jpeg: (
        await jpegs(ffmpeg, [still], "scale=200:200:force_original_aspect_ratio=decrease", signal)
      ).toString("base64"),
    })),
  );
}

async function jpegs(ffmpeg: Ffmpeg, stills: Still[], filter: string, signal?: AbortSignal) {
  const { width, height } = stills[0]!.size;
  const { stdout } = await ffmpeg.run(
    [
      ...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`, "-i", "pipe:0"],
      ...["-vf", `${filter},${TO_JPEG}`, "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "4"],
      ...["-f", "image2pipe", "pipe:1"],
    ],
    {
      signal,
      write: (stdin) => pipeline(Readable.from(stills.map((s) => s.rgb)), stdin),
    },
  );
  return stdout;
}
