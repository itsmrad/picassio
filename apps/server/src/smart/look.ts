import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import type { Asset } from "../assets/service.ts";
import { PlainError } from "../errors.ts";
import { CUT_SCORES, readCuts } from "../media/cuts.ts";
import { seconds } from "../media/ffmpeg.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { type Box, type Face, findFaces, findThings, type Picture, type Thing } from "./detect.ts";
import { lookKey, PART_MS } from "./stored.ts";

/** What is in the picture at one moment of a video. */
export interface Sight {
  /** Milliseconds from the start of the file. */
  atMs: number;
  /** `talk` is how much the mouth moves, beyond how much the rest of the face does. */
  faces: (Box & { talk: number })[];
  /** People and other things. Only looked for while there is no face. */
  things: Thing[];
  /** A drawing, title card, slide, or screen: mostly one colour, or nothing in it moves. */
  plain?: boolean;
}
export interface Look {
  sights: Sight[];
  /** Times where a new shot begins. */
  cuts: number[];
}

export const SIGHTS_PER_SECOND = 8;
const EVERY_MS = 1000 / SIGHTS_PER_SECOND;
/** Faces and things change slowly, so things are looked for twice a second. */
const THINGS_EVERY = SIGHTS_PER_SECOND / 2;
/** Read before and after each part, because a cut only shows next to its neighbours. */
const AROUND_MS = 1000;

/**
 * Finds faces and other subjects in part of a video. Works in stored parts of a minute, so asking
 * again, or for an overlapping range, costs nothing.
 */
export async function lookAt(
  services: Services,
  asset: Asset,
  range: { startMs: number; endMs: number },
  options: {
    /** Whose work it is, and in which project. */
    place: { ownerId: string; projectId?: string };
    signal: AbortSignal;
    progress?: (fraction: number) => void;
  },
): Promise<Look> {
  const { storage, smartThread } = services;
  const first = Math.floor(range.startMs / PART_MS);
  const last = Math.max(first, Math.ceil(range.endMs / PART_MS) - 1);
  const parts: Look[] = [];
  let work: string | undefined;
  let video: string | undefined;
  try {
    for (let n = first; n <= last; n++) {
      const key = lookKey(asset, n);
      const stored = await storage.size(key);
      if (!work) {
        work = await newWork(services, "look", options.place);
      }
      const file = join(work, "look.json");
      if (stored) {
        await storage.getFile(key, file, options.signal);
        parts.push(JSON.parse(await readFile(file, "utf8")));
      } else {
        if (!video) {
          video = join(work, "video");
          // The preview copy shows the same frames at the same times, and is quicker to read.
          const source = asset.files.proxy ?? asset.files.original;
          if (!source)
            throw new PlainError("This video is still being prepared. Try again in a moment.");
          await storage.getFile(source, video, options.signal);
        }
        const input = { path: video, startMs: n * PART_MS, durationMs: PART_MS };
        const part = await smartThread.run("examine", input, options.signal);
        await writeFile(file, JSON.stringify(part));
        await storage.putFile(key, file, "application/json");
        parts.push(part);
      }
      options.progress?.((n - first + 1) / (last - first + 1));
    }
  } finally {
    if (work) await rm(work, { recursive: true, force: true });
  }
  return { sights: parts.flatMap((p) => p.sights), cuts: parts.flatMap((p) => p.cuts) };
}

/** Looks at one stretch of a video file. Slow: call it through `smartThread`. */
export async function examine(
  { ffmpeg, models }: Pick<Services, "ffmpeg" | "models">,
  path: string,
  startMs: number,
  durationMs: number,
  signal?: AbortSignal,
): Promise<Look> {
  // Before FFmpeg starts, or a failed download would look like a problem with the video.
  await Promise.all([models.session("faces", signal), models.session("things", signal)]);
  const { video } = await ffmpeg.probe(path, { signal });
  if (!video) throw new PlainError("This file has no picture to look at.");
  const size = Math.min(1, 1280 / Math.max(video.width, video.height));
  const width = 2 * Math.round((video.width * size) / 2);
  const height = 2 * Math.round((video.height * size) / 2);
  const sights: Sight[] = [];
  let last: Seen[] = [];
  let lastShades: Uint8Array | undefined;
  /** Someone was there when things were last looked for. */
  let someone = false;
  const before = Math.min(AROUND_MS, startMs);
  const length = before + durationMs + AROUND_MS;
  const { log } = await ffmpeg.run(
    ["-ss", seconds(startMs - before), "-t", seconds(length), "-i", path, "-filter_complex"].concat(
      [
        `[0:${video.index}]split[a][b];[a]${CUT_SCORES},nullsink;` +
          `[b]fps=${SIGHTS_PER_SECOND}:start_time=0,` +
          `trim=${seconds(before)}:${seconds(before + durationMs)},setpts=PTS-STARTPTS,scale=${width}:${height}[out]`,
        ...["-map", "[out]", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
      ],
    ),
    {
      signal,
      timeoutMs: 600_000,
      read: async (stdout) => {
        for await (const data of frames(stdout, width * height * 3)) {
          signal?.throwIfAborted();
          const picture = { data, width, height };
          const faces = await findFaces(models, picture);
          const now = faces.map((face) => ({ face, ...patches(picture, face) }));
          const n = sights.length;
          const shades = shadesOf(picture);
          const things = faces.length || n % THINGS_EVERY ? [] : await findThings(models, picture);
          if (!(n % THINGS_EVERY)) someone = things.some((thing) => thing.person);
          const still = !someone && !!lastShades && isStill(shades, lastShades);
          const plain = isPlain(shades) || still;
          lastShades = shades;
          sights.push({
            atMs: Math.round(startMs + n * EVERY_MS),
            faces: now.map((seen) => ({ ...tidy(seen.face), talk: talking(seen, last) })),
            things: things.map((t) => ({ ...tidy(t), person: t.person, animal: t.animal })),
            ...(!faces.length && plain && { plain: true }),
          });
          last = now;
        }
      },
    },
  );
  const cuts = readCuts(log)
    .map((cut) => startMs - before + cut)
    .filter((cut) => cut >= startMs && cut < startMs + durationMs);
  return { sights, cuts };
}

/** Faces, and everything else, in one photo. Slow: call it through `smartThread`. */
export async function seePhoto(
  { ffmpeg, models }: Pick<Services, "ffmpeg" | "models">,
  jpeg: Uint8Array,
  signal?: AbortSignal,
): Promise<{ faces: Box[]; things: Thing[] }> {
  const path = join(await mkdtemp(join(tmpdir(), "picassio-photo-")), "photo.jpg");
  try {
    await writeFile(path, jpeg);
    const { video } = await ffmpeg.probe(path, { signal });
    if (!video) throw new PlainError("This file has no picture to look at.");
    const { width, height } = video;
    const raw = ["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"];
    const { stdout } = await ffmpeg.run(["-i", path, ...raw], { signal });
    const picture = { data: stdout, width, height };
    const faces = await findFaces(models, picture);
    const things = await findThings(models, picture);
    return {
      faces: faces.map(tidy),
      things: things.map((t) => ({ ...tidy(t), person: t.person, animal: t.animal })),
    };
  } finally {
    await rm(dirname(path), { recursive: true, force: true });
  }
}

/** The brightness of a few thousand places in the picture. */
function shadesOf({ data }: Picture): Uint8Array {
  const step = 3 * 37;
  return Uint8Array.from(
    { length: Math.ceil(data.length / step) },
    (_, i) => (data[i * step]! + data[i * step + 1]! * 2 + data[i * step + 2]!) >> 2,
  );
}

/** True when nearly the whole picture has about the same brightness. */
function isPlain(shades: Uint8Array): boolean {
  const counts = new Array<number>(18).fill(0);
  for (const shade of shades) counts[1 + (shade >> 4)]!++;
  // Neighbours count too, because a colour can lie on the edge between two shades.
  const most = Math.max(
    ...counts.slice(1, 17).map((n, i) => n + Math.max(counts[i]!, counts[i + 2]!)),
  );
  return most / shades.length > 0.85;
}

/** True for a slide or a screen. Filmed things change by at least a few times as much. */
function isStill(shades: Uint8Array, before: Uint8Array): boolean {
  let changed = 0;
  for (const [i, shade] of shades.entries()) if (Math.abs(shade - before[i]!) > 16) changed++;
  return changed / shades.length < 0.005;
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;
const tidy = ({ x, y, w, h, score }: Box): Box => ({
  x: round(x),
  y: round(y),
  w: round(w),
  h: round(h),
  score: round(score),
});

/** Whole pictures from a stream of raw pixels. */
export async function* frames(stream: Readable, bytes: number): AsyncGenerator<Uint8Array> {
  let frame = new Uint8Array(bytes);
  let filled = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    for (let at = 0; at < chunk.length; ) {
      const take = Math.min(bytes - filled, chunk.length - at);
      frame.set(chunk.subarray(at, at + take), filled);
      at += take;
      filled += take;
      if (filled < bytes) continue;
      yield frame;
      frame = new Uint8Array(bytes);
      filled = 0;
    }
  }
}

interface Seen {
  face: Face;
  mouth: Float32Array;
  eyes: Float32Array;
}

const PATCH_W = 24;
const PATCH_H = 16;

/** Small grey pictures of the mouth and of the eyes, placed by the face's own points. */
function patches(picture: Picture, { points, w, h }: Face) {
  const [right, left, , mouthRight, mouthLeft] = points as [number, number][];
  const middle = (a: [number, number], b: [number, number]) =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  return {
    mouth: patch(picture, ...middle(mouthRight!, mouthLeft!), w * 0.55, h * 0.32),
    eyes: patch(picture, ...middle(right!, left!), w * 0.55, h * 0.32),
  };
}

function patch({ data, width, height }: Picture, x: number, y: number, w: number, h: number) {
  const grey = new Float32Array(PATCH_W * PATCH_H);
  let sum = 0;
  for (let row = 0; row < PATCH_H; row++) {
    const py = Math.round((y + ((row + 0.5) / PATCH_H - 0.5) * h) * height);
    for (let column = 0; column < PATCH_W; column++) {
      const px = Math.round((x + ((column + 0.5) / PATCH_W - 0.5) * w) * width);
      const at =
        Math.min(height - 1, Math.max(0, py)) * width + Math.min(width - 1, Math.max(0, px));
      const value = (data[at * 3]! + data[at * 3 + 1]! * 2 + data[at * 3 + 2]!) / 4;
      grey[row * PATCH_W + column] = value;
      sum += value;
    }
  }
  // Without the average brightness, a change of light is not movement.
  const mean = sum / grey.length;
  let spread = 0;
  for (const value of grey) spread += Math.abs(value - mean);
  spread = Math.max(4, spread / grey.length);
  return grey.map((value) => (value - mean) / spread);
}

function talking(now: Seen, before: Seen[]): number {
  const same = before.find(
    ({ face }) =>
      Math.abs(face.x - now.face.x) < now.face.w / 2 &&
      Math.abs(face.y - now.face.y) < now.face.h / 2,
  );
  if (!same) return 0;
  const change = (a: Float32Array, b: Float32Array) =>
    a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;
  return round(Math.max(0, change(now.mouth, same.mouth) - change(now.eyes, same.eyes) * 0.5));
}
