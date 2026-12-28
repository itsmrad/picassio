import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClipOf } from "@picassio/core";
import { afterAll, expect, it } from "vitest";
import { loadConfig } from "../src/env.ts";
import { Ffmpeg, FfmpegError } from "../src/media/ffmpeg.ts";
import { stretchesOf, withoutFlicker } from "../src/smart/cutout.ts";
import { SmartThread } from "../src/smart/thread.ts";
import { PAINTING } from "./helpers.ts";

const config = loadConfig({
  DATA_DIR: mkdtempSync(join(tmpdir(), "picassio-test-")),
  MODELS_DIR: process.env.MODELS_DIR,
});
const ffmpeg = new Ffmpeg(config);
const thread = new SmartThread(config);
const at = (name: string) => join(config.DATA_DIR, name);
afterAll(() => rmSync(config.DATA_DIR, { recursive: true, force: true }));

/** Colour and opacity at the top left corner and in the middle of each frame. */
async function looks(path: string, before: string[] = []) {
  const spots =
    "[0:v]format=rgba,split[a][b];[a]crop=1:1:2:2[c];[b]crop=1:1:120:200[d];[c][d]hstack";
  const { stdout } = await ffmpeg.run(
    [...before, "-i", path, "-filter_complex", spots].concat([
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "pipe:1",
    ]),
  );
  return Array.from({ length: stdout.length / 8 }, (_, n) => ({
    corner: stdout[n * 8 + 3]!,
    middle: stdout[n * 8 + 7]!,
    green: stdout[n * 8 + 5]!,
  }));
}

it("leaves only the person in a picture", async () => {
  const input = { path: PAINTING, to: at("cut.png"), stretch: null };
  expect(await thread.run("cutOutPeople", input)).toBe(true);
  const [look] = await looks(at("cut.png"));
  expect(look!.corner).toBeLessThan(10);
  expect(look!.middle).toBeGreaterThan(245);
}, 60_000);

it("cuts a stretch of a video at the exact frame, with its sound, and empties a title card", async () => {
  // The person for 2 seconds, with a green square in the middle in frame 7, then a card.
  await ffmpeg.run([
    ...["-loop", "1", "-r", "10", "-t", "2", "-i", PAINTING],
    ...["-f", "lavfi", "-i", "color=orange:s=240x358:r=10:d=1"],
    ...["-f", "lavfi", "-i", "sine=d=3", "-filter_complex"],
    "[0:v]drawbox=x=110:y=190:w=20:h=20:color=lime:t=fill:enable='eq(n,7)',setsar=1,format=yuv420p[a];[1:v]setsar=1,format=yuv420p[b];[a][b]concat=n=2:v=1[v]",
    ...["-map", "[v]", "-map", "2:a", at("video.mp4")],
  ]);
  const seen: number[] = [];
  const stretch = { startMs: 500, endMs: 2500 };
  const input = { path: at("video.mp4"), to: at("cut.webm"), stretch };
  expect(await thread.run("cutOutPeople", input, undefined, (part) => seen.push(part))).toBe(true);
  expect(seen).toHaveLength(20);
  expect(seen.at(-1)).toBe(1);

  const { video, audio, durationMs } = await ffmpeg.probe(at("cut.webm"));
  expect(video).toMatchObject({ transparent: true, width: 240, height: 358, fps: 10 });
  expect(audio).toBeTruthy();
  expect(Math.abs(durationMs - 2000)).toBeLessThan(60);
  const frames = await looks(at("cut.webm"), ["-c:v", "libvpx-vp9"]);
  expect(frames).toHaveLength(20);
  expect(frames.findIndex((frame) => frame.green > 200)).toBe(2);
  expect(Math.max(...frames.map((frame) => frame.corner))).toBeLessThan(10);
  expect(Math.min(...frames.slice(0, 15).map((frame) => frame.middle))).toBeGreaterThan(200);
  expect(Math.max(...frames.slice(15).map((frame) => frame.middle))).toBeLessThan(10);
}, 60_000);

it("says that nobody is there, and keeps the reason when FFmpeg fails", async () => {
  await ffmpeg.run(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=1", at("empty.mp4")]);
  const stretch = { startMs: 0, endMs: 1000 };
  const input = { path: at("empty.mp4"), to: at("none.webm"), stretch };
  expect(await thread.run("cutOutPeople", input)).toBe(false);
  const failed = thread.run("cutOutPeople", { ...input, path: at("missing.mp4") });
  await expect(failed).rejects.toBeInstanceOf(FfmpegError);
}, 60_000);

it("fills what is missing in a single frame, and leaves everything that moves", async () => {
  const run = async (values: number[]) => {
    const masks = async function* () {
      for (const value of values) yield Uint8Array.of(value);
    };
    const fixed: number[] = [];
    for await (const [value] of withoutFlicker(masks())) fixed.push(value!);
    return fixed;
  };
  expect(await run([255, 255, 0, 255, 255])).toEqual([255, 255, 255, 255, 255]);
  expect(await run([0, 0, 128, 255, 255])).toEqual([0, 0, 128, 255, 255]);
});

it("makes one copy for clips that lie close together, of whole frames, and no endless one", () => {
  const clip = (id: string, inMs: number, durationMs: number, speed = 1) =>
    ({ type: "video", id, inMs, durationMs, speed }) as ClipOf<"video">;
  const parts = stretchesOf(
    [clip("c", 90_000, 1000, 2), clip("a", 1010, 500), clip("b", 3000, 1000)],
    25,
  );
  expect(parts.map((p) => [p.stretch, p.clips.map((c) => c.id)])).toEqual([
    [{ startMs: 1000, endMs: 4000 }, ["a", "b"]],
    [{ startMs: 90_000, endMs: 92_000 }, ["c"]],
  ]);
  expect(stretchesOf([clip("a", 0, 50_000), clip("b", 50_000, 50_000)], 25)).toHaveLength(2);
  expect(() => stretchesOf([clip("a", 0, 70_000)], 25)).toThrow("up to 60 seconds");
});
