import { once } from "node:events";
import { Tensor } from "onnxruntime-node";
import { seconds } from "../media/ffmpeg.ts";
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
import { type Box, findThings, type Picture, type Thing } from "./detect.ts";
import type { Models } from "./models.ts";

export interface Stretch {
  startMs: number;
  endMs: number;
}
interface Files {
  path: string;
  to: string;
  /** Which part of a video. Leave out for a picture. */
  range?: Stretch;
}

/** The model wants about this many pixels on the short side, in steps of 32. */
const INPUT = 512;
const STEP = 32;
/** Masks are made at this size at most. The model sees no more detail than that. */
const SEEN = { long: 1280 };
/** Cut-outs of a video are at most this large, because see-through video is slow to make. */
const LARGEST = { video: { short: 1080 }, image: { long: 4096 } };
/** How often people are looked for in a video. */
const LOOKS_PER_SECOND = 2;

/**
 * Writes a copy of a picture, or of part of a video, in which only people are left and the rest is
 * see-through. Writes nothing and returns false when there is nobody. Slow: call it through
 * `smartThread`.
 */
export async function cutOutPeople(
  { ffmpeg, models }: Pick<Services, "ffmpeg" | "models">,
  { path, to, range }: Files,
  signal: AbortSignal,
  progress: (fraction: number) => void,
): Promise<boolean> {
  // Before FFmpeg starts, or a failed download would look like a problem with the file.
  await Promise.all([models.session("things", signal), models.session("people", signal)]);
  const { video, audio } = await ffmpeg.probe(path, { signal });
  if (!video) throw new Error("This file has no picture.");
  const part = range
    ? ["-ss", seconds(range.startMs), "-t", seconds(range.endMs - range.startMs)]
    : [];
  const source = [...part, ...decoder(video), "-i", path];
  const seen = shrink(video, SEEN);
  /** Upright frames, small enough to look at. */
  const frames = async function* (rate: string) {
    const filters = `${drawable(video, seen)}${rate},format=rgb24`;
    const output = ffmpeg.open(
      [...source, "-map", `0:${video.index}`, "-vf", filters].concat(
        range ? [] : ["-frames:v", "1"],
        ["-f", "rawvideo", "pipe:1"],
      ),
      signal,
    );
    try {
      const bytes = seen.width * seen.height * 3;
      for (let data = await output.read(bytes); data; data = await output.read(bytes)) {
        yield { data, ...seen };
      }
    } finally {
      await output.close();
    }
  };

  const looks: Thing[][] = [];
  for await (const picture of frames(range ? `,fps=${LOOKS_PER_SECOND}:start_time=0` : "")) {
    looks.push(mainPeople(await findThings(models, picture)));
  }
  if (!looks.flat().length) return false;

  const total = range ? ((range.endMs - range.startMs) / 1000) * video.fps : 1;
  const masks = async function* () {
    let n = 0;
    for await (const picture of frames(range ? `,${steady(video)}` : "")) {
      const area = around(looks, (n / video.fps) * LOOKS_PER_SECOND);
      yield area ? await maskOf(models, picture, area) : new Uint8Array(seen.width * seen.height);
      progress(Math.min(1, ++n / total));
    }
  };

  const size = shrink(video, range ? LARGEST.video : LARGEST.image);
  const picture = range ? `${normalise(video, size)},${steady(video)}` : drawable(video, size);
  const mask = `scale=${size.width}:${size.height}:flags=bicubic,format=gray`;
  // What was see-through already stays so.
  const both = video.transparent
    ? "[p]split[p1][p2];[p1]alphaextract[a];[a][m]blend=all_mode=multiply[m2];[p2][m2]alphamerge"
    : "[p][m]alphamerge";
  const rate = range ? video.rate : "1";
  await ffmpeg.run(
    [
      ...source,
      ...["-f", "rawvideo", "-pix_fmt", "gray", "-s", `${seen.width}x${seen.height}`, "-r", rate],
      ...["-i", "pipe:0", "-filter_complex"],
      `[0:${video.index}]${picture}[p];[1:v]${mask}[m];${both}[out]`,
      ...["-map", "[out]"],
      ...(range ? asVideo(audio && `0:${audio.index}`) : ["-frames:v", "1", "-f", "image2"]),
      ...(range ? [] : ["-c:v", "png", "-update", "1"]),
      to,
    ],
    {
      signal,
      timeoutMs: 24 * 3600_000,
      write: async (stdin) => {
        for await (const one of range ? withoutFlicker(masks()) : masks()) {
          if (!stdin.write(one)) await once(stdin, "drain", { signal });
        }
        stdin.end();
      },
    },
  );
  return true;
}

const asVideo = (sound: string | null) => [
  ...(sound ? ["-map", sound, "-c:a", "libopus", "-b:a", "160k"] : []),
  ...["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "22", "-b:v", "0"],
  ...["-auto-alt-ref", "0", "-deadline", "realtime", "-cpu-used", "5", "-row-mt", "1"],
  ...["-threads", "4", "-shortest", ...BT709, "-f", "webm"],
];

/** The people a picture is about. Someone far behind them belongs to the background. */
function mainPeople(things: Thing[]): Thing[] {
  const people = things.filter((thing) => thing.person);
  const tallest = Math.max(...people.map((person) => person.h));
  return people.filter((person) => person.h > tallest * 0.4);
}

/** The area with everyone seen shortly before and after, so that nobody walks out of it. */
function around(looks: Box[][], at: number): Box | null {
  const near = looks
    .slice(Math.max(0, Math.floor(at) - 1), Math.floor(at) + LOOKS_PER_SECOND + 1)
    .flat();
  if (!near.length) return null;
  const room = 0.1 * Math.max(...near.map((box) => box.h));
  const [left, right] = [
    Math.max(0, Math.min(...near.map((b) => b.x - b.w / 2)) - room),
    Math.min(1, Math.max(...near.map((b) => b.x + b.w / 2)) + room),
  ];
  const [top, bottom] = [
    Math.max(0, Math.min(...near.map((b) => b.y - b.h / 2)) - room),
    Math.min(1, Math.max(...near.map((b) => b.y + b.h / 2)) + room),
  ];
  const [w, h] = [right - left, bottom - top];
  return { x: left + w / 2, y: top + h / 2, w, h, score: 1 };
}

/** How much of each pixel belongs to a person: 0 is nothing, 255 is all of it. */
async function maskOf(models: Models, picture: Picture, area: Box): Promise<Uint8Array> {
  const { width, height, data } = picture;
  const left = Math.round((area.x - area.w / 2) * width);
  const top = Math.round((area.y - area.h / 2) * height);
  const w = Math.max(1, Math.round(area.w * width));
  const h = Math.max(1, Math.round(area.h * height));
  const input = inputSize({ width: w, height: h });
  const plane = input.width * input.height;
  const values = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) {
    const x = left + (((i % input.width) + 0.5) * w) / input.width - 0.5;
    const y = top + ((Math.floor(i / input.width) + 0.5) * h) / input.height - 0.5;
    for (let c = 0; c < 3; c++) {
      values[i + c * plane] = between(data, width, height, x, y, 3, c) / 127.5 - 1;
    }
  }
  const model = await models.session("people");
  const tensor = new Tensor("float32", values, [1, 3, input.height, input.width]);
  const found = (await model.run({ input: tensor })).output!.data as Float32Array;
  const mask = new Uint8Array(width * height);
  for (let y = Math.max(0, top); y < Math.min(height, top + h); y++) {
    for (let x = Math.max(0, left); x < Math.min(width, left + w); x++) {
      const fromX = ((x - left + 0.5) * input.width) / w - 0.5;
      const fromY = ((y - top + 0.5) * input.height) / h - 0.5;
      mask[y * width + x] = 255 * between(found, input.width, input.height, fromX, fromY, 1, 0);
    }
  }
  return mask;
}

/** The size the model gets, with about the shape of the area. */
function inputSize({ width, height }: Size): Size {
  // Very long shapes would take too much memory, so those are squeezed.
  const scale = INPUT / Math.min(width, height);
  const fit = (side: number) => STEP * Math.round(Math.min(side * scale, INPUT * 2) / STEP);
  return { width: fit(width), height: fit(height) };
}

/** The value at a place between pixels, mixed from the four around it. */
function between(
  data: Uint8Array | Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  channels: number,
  channel: number,
): number {
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(y)));
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const [fx, fy] = [Math.max(0, x - x0), Math.max(0, y - y0)];
  const at = (px: number, py: number) => data[(py * width + px) * channels + channel]!;
  const upper = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
  const lower = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
  return upper * (1 - fy) + lower * fy;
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
        const alone = Math.abs(b - a) > CLOSE && Math.abs(b - c) > CLOSE;
        if (alone && Math.abs(a - c) <= CLOSE) fixed[i] = (a + c) >> 1;
      }
      yield fixed;
      before = now;
    }
    now = after;
  }
  if (now) yield now;
}
