import { spawn } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { loadConfig } from "../src/env.ts";
import { openShots } from "../src/shots/browser.ts";

/**
 * Films shots that are web pages, from a folder, without the app:
 *   tsx scripts/film-shots.ts <folder> film [height] [pictures a second]
 *   tsx scripts/film-shots.ts <folder> look [shot]...
 * The folder has `voice.json` with the lines and the times of their words, their sound as `line-0.f32`,
 * and one file for each line in `shots`, in order.
 */

const [folder = ".", what = "look", ...more] = process.argv.slice(2);
/** Quiet before and after a line, and at the end of the film. */
const [BEFORE, AFTER, END] = [0.1, 0.18, 0.8];

interface Line {
  seconds: number;
  rate: number;
  words: { text: string; startMs: number; endMs: number }[];
}
const lines = JSON.parse(readFileSync(join(folder, "voice.json"), "utf8")) as Line[];
const names = readdirSync(join(folder, "shots")).sort();
const shots = names.map((name, i) => {
  const line = lines[i]!;
  const isLast = i === names.length - 1;
  return {
    id: basename(name).replace(/\..*$/, ""),
    code: readFileSync(join(folder, "shots", name), "utf8"),
    duration: BEFORE + line.seconds + (isLast ? END : AFTER),
    words: line.words.map(({ text, startMs, endMs }) => ({
      ...{ text, from: BEFORE + startMs / 1000, to: BEFORE + endMs / 1000 },
    })),
    captions: true,
  };
});
const config = loadConfig({ ...process.env, NODE_ENV: "test" });
const never = new AbortController().signal;
const run = (args: string[], write?: (stdin: NodeJS.WritableStream) => Promise<void>) =>
  new Promise<void>((done, fail) => {
    const child = spawn("ffmpeg", ["-y", "-v", "error", ...args], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.on("exit", (code) => (code ? fail(new Error(`ffmpeg ended with ${code}`)) : done()));
    void (write?.(child.stdin) ?? Promise.resolve()).then(() => child.stdin.end(), fail);
  });

const begun = Date.now();
if (what === "look") {
  const size = { width: 1080, height: 1920, scale: 0.25 };
  const camera = await openShots(config, size, never);
  const wanted = more.length ? shots.filter(({ id }) => more.some((m) => id.includes(m))) : shots;
  try {
    for (const shot of wanted) {
      const page = await camera.open(shot);
      const count = 8;
      const pictures: Buffer[] = [];
      for (let i = 0; i < count; i++)
        pictures.push(await page.picture((shot.duration * (i + 0.05)) / count));
      if (page.problems.length) console.log(shot.id, page.problems);
      await page.close();
      const to = join(folder, `look-${shot.id}.jpg`);
      await run(
        ["-f", "image2pipe", "-c:v", "mjpeg", "-i", "pipe:0", "-vf", `tile=${count}x1`, to],
        async (stdin) => void pictures.forEach((one) => stdin.write(one)),
      );
      console.log(shot.id, `${((Date.now() - begun) / 1000).toFixed(1)}s`);
    }
  } finally {
    await camera.close();
  }
} else {
  const [height = 1280, fps = 24] = more.map(Number);
  const camera = await openShots(
    config,
    { width: 1080, height: 1920, scale: height / 1920 },
    never,
  );
  const report: { id: string; frames: number; seconds: number }[] = [];
  let sound = new Float32Array(0);
  const from: number[] = [];
  try {
    await run(
      [
        ...["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "pipe:0"],
        ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"],
        ...["-threads", "2", join(folder, "silent.mp4")],
      ],
      async (stdin) => {
        for (const [i, shot] of shots.entries()) {
          const at = Date.now();
          const page = await camera.open(shot);
          const frames = Math.round(shot.duration * fps);
          for (let f = 0; f < frames; f++) {
            if (!stdin.write(await page.picture(f / fps)))
              await new Promise<void>((go) => stdin.once("drain", go));
          }
          if (page.problems.length) console.log(shot.id, page.problems);
          await page.close();
          report.push({ id: shot.id, frames, seconds: (Date.now() - at) / 1000 });
          console.log(JSON.stringify(report.at(-1)));
          const { rate } = lines[i]!;
          const bytes = readFileSync(join(folder, `line-${i}.f32`));
          const said = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
          from.push(sound.length / rate);
          const longer = new Float32Array(sound.length + Math.round((frames / fps) * rate));
          longer.set(sound);
          longer.set(said, sound.length + Math.round(BEFORE * rate));
          sound = longer;
        }
      },
    );
  } finally {
    await camera.close();
  }
  writeFileSync(join(folder, "voice.f32"), Buffer.from(sound.buffer));
  const minutes = (Date.now() - begun) / 60_000;
  writeFileSync(join(folder, "report.json"), JSON.stringify({ minutes, from, report }, null, 1));
  console.log(`filmed in ${minutes.toFixed(1)} minutes`);
}
process.exit(0);
