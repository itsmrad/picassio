import { once } from "node:events";
import { join } from "node:path";
import { type ProjectDoc, sourceFrameAt } from "@picassio/core";
import { Tensor } from "onnxruntime-node";
import { PlainError } from "../errors.ts";
import { PermanentError } from "../jobs/queue.ts";
import { CUT_SCORES, readCuts } from "../media/cuts.ts";
import { FROM_ZERO, plainSound, seconds } from "../media/ffmpeg.ts";
import {
  BT709,
  decoder,
  drawable,
  normalise,
  type Size,
  shrink,
  steady,
} from "../media/picture.ts";
import type { Services } from "../services.ts";
import { type FileClip, type Recipe, thousandths } from "./copies.ts";
import { type Box, findThings, type Picture, type Thing } from "./detect.ts";
import { frames } from "./look.ts";
import type { Models } from "./models.ts";
import { sourceRange } from "./reframe.ts";
import { COPIES, type Stretch } from "./stored.ts";

/** Raise this when cut-outs change, so that stored ones are made again. */
const VERSION = 1;
/** The model gets about this many pixels, in steps of 32. More is slower and finds more specks. */
const INPUT_PIXELS = 448 * 448;
const STEP = 32;
/** Masks are made at this size at most. The model sees no more detail than that. */
const SEEN = { long: 1280 };
/** People are found just as well in a small picture. */
const GLANCE = { long: 640 };
/** Cut-outs of a video are at most this large, because see-through video is slow to make. */
const LARGEST = { video: { short: 1080 }, image: { long: 4096 } };
const LONGEST_WORK_MS = 24 * 3600_000;
/** How often people are looked for in a video. */
const LOOKS_PER_SECOND = 4;

/** One copy covers at most this much of a file. */
export const LONGEST_MS = 60_000;
const NEAR_MS = 2000;
const TOO_LONG = `This works for up to ${LONGEST_MS / 1000} seconds of a clip. Split it first, then try again.`;
const NOBODY = "We found nobody in this clip, so it stays as it is.";

/** A copy of a picture, or of part of a video, in which only people are left. */
export const CUT_OUT: Recipe = {
  type: "smart.cutOutFile",
  how: `${COPIES.cutOut}${VERSION}`,
  label: "cut out",
  failed: "We could not cut out the people. Please try again.",
  making: 0.9,
  async make({ smartThread }, { asset, stretch, source, work }, { signal, progress }) {
    const to = join(work, "copy");
    const input = { path: source, to, stretch };
    const found = await smartThread.run("cutOutPeople", input, signal, progress);
    if (!found) throw new PermanentError(NOBODY);
    return { path: to, mime: asset.kind === "video" ? "video/webm" : "image/png" };
  },
};

/** Clips of which people can be cut out. */
export const clipsToCutOut = (doc: ProjectDoc, clipIds: string[]): FileClip[] =>
  doc.tracks
    .filter((track) => !track.locked)
    .flatMap((track) => track.clips)
    .filter((clip) => clip.type === "video" || clip.type === "image")
    .filter((clip) => clipIds.includes(clip.id));

/**
 * The parts of one file to copy, and which clips play each. Clips that lie close together, such as
 * the pieces left after cutting pauses, share one.
 */
export function stretchesOf(
  clips: FileClip[],
  fps: number | null,
): { stretch: Stretch | null; clips: FileClip[] }[] {
  const videos = clips.filter((clip) => clip.type === "video");
  if (!videos.length || !fps) return [{ stretch: null, clips }];
  const parts: { stretch: Stretch; clips: FileClip[] }[] = [];
  for (const clip of videos.sort((a, b) => a.inMs - b.inMs)) {
    const plays = wholeFrames(sourceRange(clip), fps);
    if (plays.endMs - plays.startMs > LONGEST_MS + 1000) throw new PermanentError(TOO_LONG);
    const last = parts.at(-1);
    const endMs = Math.max(plays.endMs, last?.stretch.endMs ?? 0);
    const near = last && plays.startMs - last.stretch.endMs <= NEAR_MS;
    if (near && endMs - last.stretch.startMs <= LONGEST_MS) {
      last.stretch.endMs = endMs;
      last.clips.push(clip);
    } else parts.push({ stretch: plays, clips: [clip] });
  }
  return parts;
}

/** The whole frames of a video that a clip plays between these two times of the file. */
function wholeFrames({ startMs, endMs }: Stretch, fps: number): Stretch {
  const first = sourceFrameAt(startMs, fps);
  const end = Math.max(first + 1, Math.ceil((endMs * fps) / 1000));
  return { startMs: thousandths((first / fps) * 1000), endMs: thousandths((end / fps) * 1000) };
}

/**
 * Writes a copy of a picture, or of part of a video, in which only people are left and the rest is
 * see-through. Writes nothing and returns false when there is nobody. Slow: call it through
 * `smartThread`.
 */
export async function cutOutPeople(
  { ffmpeg, models }: Pick<Services, "ffmpeg" | "models">,
  { path, to, stretch }: { path: string; to: string; stretch: Stretch | null },
  signal: AbortSignal,
  progress: (fraction: number) => void,
): Promise<boolean> {
  // Before FFmpeg starts, or a failed download would look like a problem with the file.
  await Promise.all([models.session("things", signal), models.session("people", signal)]);
  const { video, audio } = await ffmpeg.probe(path, { signal });
  if (!video) throw new PlainError("This file has no picture.");
  const count = stretch ? Math.round(((stretch.endMs - stretch.startMs) * video.fps) / 1000) : 1;
  // Starts at the keyframe before; `steady` then drops what comes too early.
  const from = stretch ? ["-noaccurate_seek", "-ss", seconds(stretch.startMs)] : [];
  const source = [...from, ...decoder(video), "-i", path];
  const pace = stretch ? `,${steady(video)}` : "";
  const pictures = (size: Size, before = "", after = "") => [
    ...[...source, "-filter_complex"],
    `[0:${video.index}]${before}${drawable(video, size)}${pace},trim=end_frame=${count}${after},format=rgb24[out]`,
    ...["-map", "[out]", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"],
  ];

  const glance = shrink(video, GLANCE);
  const every = Math.max(1, Math.round(video.fps / LOOKS_PER_SECOND));
  const looks: Thing[][] = [];
  const look = pictures(
    glance,
    `split[a][b];[a]${CUT_SCORES},nullsink;[b]`,
    `,select='not(mod(n,${every}))'`,
  );
  const { log } = await ffmpeg.run(look, {
    signal,
    timeoutMs: LONGEST_WORK_MS,
    read: async (stdout) => {
      for await (const data of frames(stdout, glance.width * glance.height * 3)) {
        signal.throwIfAborted();
        looks.push(mainPeople(await findThings(models, { data, ...glance })));
      }
    },
  });
  if (!looks.flat().length) return false;
  /** The frames that begin a shot. */
  const shots = [0, ...readCuts(log).map((cut) => Math.round((cut * video.fps) / 1000)), count];

  const seen = shrink(video, SEEN);
  const masks = async function* () {
    const output = ffmpeg.open(pictures(seen), signal);
    try {
      const data = Buffer.alloc(seen.width * seen.height * 3);
      for (let n = 0; await output.fill(data); n++) {
        const shot = shots.findLastIndex((first) => first <= n);
        const inShot = (at: number) => at * every >= shots[shot]! && at * every < shots[shot + 1]!;
        const area = around(
          looks.map((people, at) => (inShot(at) ? people : [])),
          n / every,
        );
        yield area
          ? await maskOf(models, { data, ...seen }, area)
          : new Uint8Array(seen.width * seen.height);
        progress(Math.min(1, (n + 1) / count));
      }
    } finally {
      await output.close();
    }
  };

  const size = shrink(video, stretch ? LARGEST.video : LARGEST.image);
  const picture = stretch ? `${normalise(video, size)}${pace}` : drawable(video, size);
  const mask = `scale=${size.width}:${size.height}:flags=bicubic,format=gray`;
  // What was see-through already stays so.
  const both = video.transparent
    ? "[p]split[p1][p2];[p1]alphaextract[a];[a][m]blend=all_mode=multiply[m2];[p2][m2]alphamerge"
    : "[p][m]alphamerge";
  const sound = stretch && audio;
  await ffmpeg.run(
    [
      ...source,
      ...["-f", "rawvideo", "-pix_fmt", "gray", "-s", `${seen.width}x${seen.height}`],
      ...["-r", stretch ? video.rate : "1", "-i", "pipe:0"],
      ...(sound
        ? ["-ss", seconds(stretch.startMs), "-t", seconds(stretch.endMs - stretch.startMs)]
        : []),
      ...(sound ? ["-i", path] : []),
      ...["-filter_complex", `[0:${video.index}]${picture}[p];[1:v]${mask}[m];${both}[out]`],
      ...["-map", "[out]", "-frames:v", String(count)],
      ...(stretch
        ? asVideo(sound && `${plainSound(sound.channels)},${FROM_ZERO}`)
        : ["-c:v", "png", "-f", "image2", "-update", "1"]),
      to,
    ],
    {
      signal,
      timeoutMs: LONGEST_WORK_MS,
      write: async (stdin) => {
        for await (const one of withoutFlicker(masks())) {
          if (!stdin.write(one)) await once(stdin, "drain", { signal });
        }
        stdin.end();
      },
    },
  );
  return true;
}

const asVideo = (sound: string | null) => [
  ...(sound ? ["-map", "2:a", "-af", sound, "-c:a", "libopus", "-b:a", "160k"] : []),
  ...["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "22", "-b:v", "0"],
  ...["-auto-alt-ref", "0", "-deadline", "realtime", "-cpu-used", "5", "-row-mt", "1"],
  ...["-threads", "4", ...BT709, "-f", "webm"],
];

/** The people a picture is about. Someone far behind them belongs to the background. */
function mainPeople(things: Thing[]): Thing[] {
  const people = things.filter((thing) => thing.person);
  const tallest = Math.max(...people.map((person) => person.h));
  return people.filter((person) => person.h > tallest * 0.4);
}

/** The area with everyone seen up to a second before and after, so that nobody walks out of it. */
function around(looks: Box[][], at: number): Box | null {
  const first = Math.max(0, Math.floor(at) - LOOKS_PER_SECOND);
  const near = looks.slice(first, Math.floor(at) + LOOKS_PER_SECOND + 1).flat();
  if (!near.length) return null;
  const room = 0.1 * Math.max(...near.map((box) => box.h));
  const left = Math.max(0, Math.min(...near.map((b) => b.x - b.w / 2)) - room);
  const right = Math.min(1, Math.max(...near.map((b) => b.x + b.w / 2)) + room);
  const top = Math.max(0, Math.min(...near.map((b) => b.y - b.h / 2)) - room);
  const bottom = Math.min(1, Math.max(...near.map((b) => b.y + b.h / 2)) + room);
  const [w, h] = [right - left, bottom - top];
  return { x: left + w / 2, y: top + h / 2, w, h, score: 1 };
}

/** How much of each pixel belongs to a person: 0 is nothing, 255 is all of it. */
async function maskOf(models: Models, picture: Picture, area: Box): Promise<Uint8Array> {
  const { width, height, data } = picture;
  const left = Math.round((area.x - area.w / 2) * width);
  const top = Math.round((area.y - area.h / 2) * height);
  const w = Math.min(width - left, Math.max(1, Math.round(area.w * width)));
  const h = Math.min(height - top, Math.max(1, Math.round(area.h * height)));
  const input = inputSize({ width: w, height: h });
  const crop = { left, top, width: w, height: h };
  const values = resize({ data, width, channels: 3 }, crop, input);
  for (let i = 0; i < values.length; i++) values[i] = values[i]! / 127.5 - 1;
  const model = await models.session("people");
  const tensor = new Tensor("float32", values, [1, 3, input.height, input.width]);
  const found = (await model.run({ input: tensor })).output!.data as Float32Array;
  const whole = { left: 0, top: 0, ...input };
  const part = resize({ data: found, width: input.width, channels: 1 }, whole, crop);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < h; y++) {
    const to = (top + y) * width + left;
    for (let x = 0; x < w; x++) mask[to + x] = 255 * part[y * w + x]!;
  }
  return mask;
}

/** Stretches a part of a picture over `to`, each value mixed from the four nearest. One plane per colour. */
function resize(
  { data, width, channels }: { data: Uint8Array | Float32Array; width: number; channels: number },
  from: Size & { left: number; top: number },
  to: Size,
): Float32Array {
  const plane = to.width * to.height;
  const planes = new Float32Array(plane * channels);
  const along = (n: number, size: number, target: number) => {
    const at = Math.min(size - 1, Math.max(0, ((n + 0.5) * size) / target - 0.5));
    const first = Math.min(size - 1, Math.floor(at));
    return [first, Math.min(size - 1, first + 1), at - first] as const;
  };
  const columns = Array.from({ length: to.width }, (_, x) => along(x, from.width, to.width));
  for (let y = 0; y < to.height; y++) {
    const [y0, y1, down] = along(y, from.height, to.height);
    const upper = ((from.top + y0) * width + from.left) * channels;
    const lower = ((from.top + y1) * width + from.left) * channels;
    for (let x = 0; x < to.width; x++) {
      const [x0, x1, across] = columns[x]!;
      const [a, b] = [x0 * channels, x1 * channels];
      for (let c = 0; c < channels; c++) {
        const above = data[upper + a + c]! * (1 - across) + data[upper + b + c]! * across;
        const below = data[lower + a + c]! * (1 - across) + data[lower + b + c]! * across;
        planes[c * plane + y * to.width + x] = above * (1 - down) + below * down;
      }
    }
  }
  return planes;
}

/** The size the model gets, with about the shape of the area. */
function inputSize({ width, height }: Size): Size {
  const scale = Math.sqrt(INPUT_PIXELS / (width * height));
  const fit = (side: number) => STEP * Math.max(1, Math.round((side * scale) / STEP));
  return { width: fit(width), height: fit(height) };
}

/** Repairs pixels that differ in a single frame, from the frames before and after it. */
export async function* withoutFlicker(
  masks: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  const CLOSE = 26;
  let before: Uint8Array | undefined;
  let now: Uint8Array | undefined;
  for await (const after of masks) {
    if (now) {
      const fixed = before ? now.slice() : now;
      for (let i = 0; before && i < fixed.length; i++) {
        const [a, b, c] = [before[i]!, now[i]!, after[i]!];
        const same = 1 - Math.abs(a - c) / CLOSE;
        const alone = Math.min(Math.abs(b - a), Math.abs(b - c)) / CLOSE - 1;
        // Little by little, because hard steps would show in soft hair.
        if (same > 0 && alone > 0) fixed[i] = b + ((a + c) / 2 - b) * same * Math.min(1, alone);
      }
      yield fixed;
      before = now;
    }
    now = after;
  }
  if (now) yield now;
}
