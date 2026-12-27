import { localInput, type MediaInfo, run, type Tools } from "./ffmpeg.ts";
import type { Size } from "./scan.ts";

/** Single pictures at full detail, for texture and line measurements, evidence, and the look. */

export interface Still {
  atMs: number;
  size: Size;
  rgb: Buffer;
}

const LONGEST = 1280;
const AT_ONCE = 6;

export async function takeStills(
  tools: Tools,
  path: string,
  info: MediaInfo,
  times: number[],
  signal?: AbortSignal,
): Promise<Still[]> {
  const scale = Math.min(1, LONGEST / Math.max(info.width, info.height));
  const even = (x: number) => Math.max(2, Math.round((x * scale) / 2) * 2);
  const size = { width: even(info.width), height: even(info.height) };
  const wanted = [...new Set(times)].sort((a, b) => a - b);
  const stills: Still[] = [];
  const worker = async () => {
    for (let atMs = wanted.shift(); atMs !== undefined; atMs = wanted.shift()) {
      const { stdout } = await run(
        tools.ffmpeg,
        [
          ...["-v", "error", "-ss", String(atMs / 1000), ...localInput(path), "-frames:v", "1"],
          ...["-vf", `scale=${size.width}:${size.height}:flags=area,format=rgb24`],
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
export async function contactSheet(tools: Tools, stills: Still[], signal?: AbortSignal) {
  const { width, height } = stills[0]!.size;
  const wide = width >= height;
  const columns = Math.min(stills.length, wide ? 4 : 6);
  const cell = wide ? 384 : 216;
  return jpegs(
    tools,
    stills,
    `scale=${cell}:-2,tile=${columns}x${Math.ceil(stills.length / columns)}:padding=6`,
    signal,
  );
}

/** A small JPEG of each picture. */
export async function thumbnails(tools: Tools, stills: Still[], signal?: AbortSignal) {
  return Promise.all(
    stills.map(async (still) => ({
      atMs: still.atMs,
      jpeg: (
        await jpegs(tools, [still], "scale=200:200:force_original_aspect_ratio=decrease", signal)
      ).toString("base64"),
    })),
  );
}

async function jpegs(tools: Tools, stills: Still[], filter: string, signal?: AbortSignal) {
  const { width, height } = stills[0]!.size;
  const { stdout } = await run(
    tools.ffmpeg,
    [
      ...["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`],
      ...["-i", "pipe:0", "-vf", filter, "-frames:v", "1", "-q:v", "4", "-f", "mjpeg", "pipe:1"],
    ],
    { signal, input: Buffer.concat(stills.map((s) => s.rgb)) },
  );
  return stdout;
}
