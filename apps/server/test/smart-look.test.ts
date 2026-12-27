import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadConfig } from "../src/env.ts";
import { CUT_SCORES, readCuts } from "../src/media/cuts.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { SmartThread } from "../src/smart/thread.ts";

const config = loadConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), "picassio-look-")) });
const ffmpeg = new Ffmpeg(config);
const at = (name: string) => join(config.DATA_DIR, name);
const source = "testsrc2=s=640x360:r=30:d=6";
const cutsOf = async (...input: string[]) =>
  readCuts((await ffmpeg.run([...input, "-vf", CUT_SCORES, "-f", "null", "-"])).log);

it("finds cuts half a second apart, but not in flashing light", async () => {
  // Turned upside down for every other stretch.
  const flips = (seconds: number) =>
    `[0:v]split[a][b];[b]vflip,negate[c];[a][c]overlay=enable='mod(floor(t/${seconds}+0.001),2)',${CUT_SCORES}`;
  const run = async (seconds: number) => {
    const input = ["-f", "lavfi", "-i", source, "-filter_complex", flips(seconds)];
    return readCuts((await ffmpeg.run([...input, "-f", "null", "-"])).log);
  };
  expect(await run(0.5)).toEqual([500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500]);
  expect(await run(0.1)).toEqual([]);
}, 30_000);

it("does not take a shaking camera for cuts, and still finds one in the middle of it", async () => {
  const shake = "crop=480:270:x='80+20*sin(n*0.9)':y='45+10*cos(n*0.7)'";
  const picture = `${source},${shake}`;
  expect(await cutsOf("-f", "lavfi", "-i", picture)).toEqual([]);
  const cut = `${picture},hue=h=180:enable='gte(t,3)',hflip=enable='gte(t,3)'`;
  expect(await cutsOf("-f", "lavfi", "-i", cut)).toEqual([3000]);
}, 30_000);

it("finds a cut exactly where one stored part ends, once, in a thread of its own", async () => {
  const change = "[0:v][1:v]concat=n=2:v=1[out]";
  await ffmpeg.run([
    ...["-f", "lavfi", "-i", "color=navy:s=640x360:r=30:d=2"],
    ...["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2"],
    ...["-filter_complex", change, "-map", "[out]", at("two.mp4")],
  ]);
  const thread = new SmartThread(config);
  const part = (startMs: number) =>
    thread.run("examine", { path: at("two.mp4"), startMs, durationMs: 2000 });
  const [first, second] = await Promise.all([part(0), part(2000)]);
  expect([first.cuts, second.cuts]).toEqual([[], [2000]]);
  expect(first.sights.map((s) => s.atMs)).toEqual(Array.from({ length: 16 }, (_, i) => i * 125));
  expect(second.sights[0]).toMatchObject({ atMs: 2000 });
  expect(second.sights).toHaveLength(16);

  const controller = new AbortController();
  const input = { path: at("two.mp4"), startMs: 0, durationMs: 4000 };
  const stopped = thread.run("examine", input, controller.signal);
  controller.abort("cancelled");
  await expect(stopped).rejects.toBe("cancelled");
  await expect(thread.run("examine", { ...input, path: at("none.mp4") })).rejects.toThrow();
  expect((await part(0)).cuts).toEqual([]);
}, 60_000);
