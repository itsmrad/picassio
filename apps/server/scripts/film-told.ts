/**
 * Films a story from a file with its captions, for free: a hum stands in for the voice.
 * tsx scripts/film-told.ts film.json out.mp4 [height] [voices.json]
 * An out that ends in .jpg is a sheet with one picture for each shot, taken while something is said.
 */
import { spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { emptyProject } from "@picassio/core";
import { type Ctx, drawFrame } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { Film, type FilmPlan, FPS, planFilm, SHAPES } from "@picassio/scenes";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { openCamera } from "../src/scenes/browser.ts";
import { arrange } from "../src/scenes/place.ts";
import { toWav } from "../src/speech/pcm.ts";

const [file, out, high = "540", heard] = process.argv.slice(2);
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const film = Film.parse(await read(file!));
const { plan, problems } = planFilm(film, heard ? await read(heard) : {});
if (problems.length) throw new Error(problems.join("\n"));
const { width, height } = SHAPES[film.shape];
const size = {
  height: Number(high),
  width: Math.round((Number(high) * width) / height / 2) * 2,
  shape: film.shape,
};

const draft = new Draft(emptyProject({ width, height, fps: FPS }));
const asset = {
  ...{ id: "film", kind: "video", name: "film", width, height, hasAudio: false },
  durationMs: Math.round(plan.seconds * 1000),
} as Asset;
arrange(draft, {
  ...{ asset, plan, title: film.title, label: film.label },
  ...{ loudness: {}, files: new Map(), replaces: [] },
});
const { doc } = draft;
registerFonts();

const camera = await openCamera(
  { SCENES_SANDBOX: process.env.SCENES_NO_SANDBOX !== "1", SCENES_MEMORY_GB: 3 },
  new AbortController().signal,
);
await camera.open(plan.shots, size);
async function finished(frame: number) {
  const shot = plan.shots.findLastIndex(({ from }) => from <= frame);
  const picture = await camera.picture(shot, frame - plan.shots[shot]!.from);
  const image = await loadImage(picture);
  const canvas = createCanvas(size.width, size.height);
  const shown = { image: image as never, width: size.width, height: size.height, opaque: true };
  const ctx = canvas.getContext("2d") as unknown as Ctx;
  drawFrame(ctx, doc, (frame * 1000) / FPS, { picture: () => shown });
  return canvas;
}

try {
  if (out!.endsWith(".jpg")) await makeSheet(out!);
  else await makeFilm(out!);
} finally {
  await camera.close();
}

async function makeSheet(to: string) {
  const columns = 8;
  const rows = Math.ceil(plan.shots.length / columns);
  const sheet = createCanvas(columns * size.width, rows * size.height);
  for (const [i, shot] of plan.shots.entries()) {
    const picture = await finished(shot.from + Math.floor(shot.frames * 0.45));
    const [x, y] = [(i % columns) * size.width, Math.floor(i / columns) * size.height];
    sheet.getContext("2d").drawImage(picture, x, y);
  }
  await writeFile(to, await sheet.encode("jpeg", 88));
}

async function makeFilm(to: string) {
  const sound = `${to}.wav`;
  await writeFile(sound, humOf(plan));
  const frames = Math.round(plan.seconds * FPS);
  const size4 = ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${size.width}x${size.height}`];
  const video = [...size4, "-r", String(FPS), "-i", "pipe:0", "-i", sound];
  const encode = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-c:a", "aac"];
  const ffmpeg = spawn("ffmpeg", ["-v", "error", "-y", ...video, ...encode, "-shortest", to], {
    stdio: ["pipe", "inherit", "inherit"],
  });
  for (let frame = 0; frame < frames; frame++) {
    const pixels = (await finished(frame)).data();
    if (!ffmpeg.stdin.write(pixels)) await new Promise((go) => ffmpeg.stdin.once("drain", go));
  }
  ffmpeg.stdin.end();
  await new Promise((go) => ffmpeg.once("close", go));
  await rm(sound);
}

/** A tone for each word at its time, another one for each speaker, as a WAV file. */
function humOf({ sound, seconds }: FilmPlan): Buffer {
  const rate = 24_000;
  const samples = new Int16Array(Math.ceil(seconds * rate));
  const speakers = [...new Set(sound.lines.map((line) => line.who))];
  for (const { who, words } of sound.lines) {
    const tone = 130 * 1.3 ** speakers.indexOf(who);
    for (const { text, from, to } of words) {
      const pitch = tone * (1 + (text.length % 4) * 0.06);
      for (let i = Math.round(from * rate); i < Math.min(samples.length, to * rate); i++) {
        const t = i / rate - from;
        const swell = Math.min(1, t / 0.008, (to - from - t) / 0.03);
        const wave = [1, 2, 3, 4, 5].reduce((a, n) => a + Math.sin(6.283 * pitch * n * t) / n, 0);
        samples[i] = 6000 * swell * wave;
      }
    }
  }
  return toWav({ samples, rate });
}
