import { spawn } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { loadConfig } from "../src/env.ts";
import { openShots } from "../src/shots/browser.ts";

/**
 * Films shots that are web pages, from a folder, without the app:
 *   tsx scripts/film-shots.ts <folder> film [height] [pictures a second] [browsers]
 *   tsx scripts/film-shots.ts <folder> look [shot]...
 * The folder has `voice.json` with the lines and the times of their words, their sound as `line-0.f32`,
 * and one file for each line in `shots`, in order.
 *
 * With SCENES_SANDBOX=false it films only with `--own-pages`: pages that you wrote or read yourself.
 * Never use that for pages that the assistant wrote for someone. Only the sandbox makes those safe.
 */

const OWN = "--own-pages";
const words = process.argv.slice(2);
const [folder = ".", what = "look", ...more] = words.filter((word) => word !== OWN);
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
if (!config.SCENES_SANDBOX && !words.includes(OWN)) {
  console.error(
    `The browser's sandbox is off. Turn it on, or add ${OWN} if you wrote these pages.`,
  );
  process.exit(1);
}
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
        async (stdin) => void stdin.write(Buffer.concat(pictures)),
      );
      console.log(shot.id, `${((Date.now() - begun) / 1000).toFixed(1)}s`);
    }
  } finally {
    await camera.close();
  }
} else {
  const [height = 1280, fps = 24, browsers = 1] = more.map(Number);
  const size = { width: 1080, height: 1920, scale: height / 1920 };
  const report: { id: string; frames: number; seconds: number }[] = [];
  const waiting = [...shots.keys()];
  /** Each browser takes the next shot until none is left. */
  const film = async () => {
    const camera = await openShots(config, size, never);
    try {
      for (let i = waiting.shift(); i !== undefined; i = waiting.shift()) {
        const at = Date.now();
        const shot = shots[i]!;
        const page = await camera.open(shot);
        const frames = Math.round(shot.duration * fps);
        await run(
          [
            ...["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "pipe:0"],
            ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"],
            ...["-threads", "1", join(folder, `part-${i}.mp4`)],
          ],
          async (stdin) => {
            for (let f = 0; f < frames; f++) stdin.write(await page.picture(f / fps));
          },
        );
        if (page.problems.length) console.log(shot.id, page.problems);
        await page.close();
        report[i] = { id: shot.id, frames, seconds: (Date.now() - at) / 1000 };
        console.log(JSON.stringify(report[i]));
      }
    } finally {
      await camera.close();
    }
  };
  await Promise.all(Array.from({ length: browsers }, film));
  const list = join(folder, "parts.txt");
  writeFileSync(list, shots.map((_, i) => `file 'part-${i}.mp4'`).join("\n"));
  await run(["-f", "concat", "-i", list, "-c", "copy", join(folder, "silent.mp4")]);

  const { rate } = lines[0]!;
  const from = report.map((_, i) => report.slice(0, i).reduce((all, r) => all + r.frames, 0) / fps);
  const all = report.reduce((sum, { frames }) => sum + frames, 0) / fps;
  const sound = new Float32Array(Math.round(all * rate));
  for (const [i, start] of from.entries()) {
    const bytes = readFileSync(join(folder, `line-${i}.f32`));
    const said = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    sound.set(said, Math.round((start + BEFORE) * rate));
  }
  writeFileSync(join(folder, "voice.f32"), Buffer.from(sound.buffer));
  const minutes = (Date.now() - begun) / 60_000;
  writeFileSync(join(folder, "report.json"), JSON.stringify({ minutes, from, report }, null, 1));
  console.log(`filmed in ${minutes.toFixed(1)} minutes`);
}
process.exit(0);
