import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";
import { afterAll, expect, test } from "vitest";
import { FFMPEG } from "../e2e/ffmpeg.ts";
import { playsAsIs } from "../src/preview/original.ts";

const folder = mkdtempSync(join(tmpdir(), "picassio-original-"));
afterAll(() => rmSync(folder, { recursive: true }));

const PICTURE = ["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=2"];
const SOUND = ["-f", "lavfi", "-i", "sine=440:sample_rate=48000:duration=2"];
const H264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
const PLAIN = [...PICTURE, ...SOUND, ...H264, "-bf", "2", "-c:a", "aac", "-ac", "2"];

function make(name: string, args: string[]) {
  const path = join(folder, name);
  execFileSync(FFMPEG, ["-v", "error", "-y", ...args, path]);
  return path;
}

async function asIs(path: string) {
  const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
  try {
    return await playsAsIs(input);
  } finally {
    input.dispose();
  }
}

test("a plain file plays as it is", async () => {
  expect(await asIs(make("plain.mp4", PLAIN))).toBe(true);
  expect(await asIs(make("plain.mov", PLAIN))).toBe(true);
  expect(await asIs(make("film.mp4", [...PLAIN, "-r", "30000/1001"]))).toBe(true);
  expect(await asIs(make("silent.mp4", [...PICTURE, ...H264]))).toBe(true);
  const labels = "colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv";
  const small = ["-vf", `scale=320:180,setparams=${labels}`];
  expect(await asIs(make("small.mp4", [...PLAIN, ...small]))).toBe(true);
  expect(await asIs(make("baseline.mp4", [...PLAIN, "-profile:v", "baseline", "-bf", "0"]))).toBe(
    true,
  );
  expect(await asIs(make("sound.m4a", [...SOUND, "-c:a", "aac"]))).toBe(true);
});

test("a file that the copy would change waits for its copy", async () => {
  const plain = make("upright.mp4", PLAIN);
  const files: Record<string, string[]> = {
    "turned.mp4": ["-display_rotation", "90", "-i", plain, "-c", "copy"],
    // Every fifth frame is missing, as phones and screen recorders do it.
    "uneven.mp4": [...PLAIN, "-vf", "select=mod(n\\,5)", "-fps_mode", "vfr"],
    "one-gap.mp4": [...PLAIN, "-vf", "select=not(between(n\\,30\\,33))", "-fps_mode", "vfr"],
    "fast.mp4": [...PLAIN, "-r", "120"],
    "hevc.mp4": [...PLAIN, "-c:v", "libx265", "-x265-params", "log-level=error"],
    "mpeg4.mp4": [...PLAIN, "-c:v", "mpeg4"],
    "ten-bit.mp4": [...PLAIN, "-pix_fmt", "yuv420p10le"],
    "wide-pixels.mp4": [...PLAIN, "-vf", "setsar=4/3"],
    "interlaced.mp4": [...PLAIN, "-vf", "interlace", "-flags", "+ildct+ilme"],
    "full-range.mp4": [...PLAIN, "-vf", "scale=out_range=pc,format=yuv420p,setparams=range=pc"],
    "television.mp4": [...PLAIN, "-vf", "setparams=colorspace=smpte170m"],
    "other-primaries.mp4": [...PLAIN, "-vf", "setparams=color_primaries=smpte170m"],
    "small-unnamed.mp4": [...PLAIN, "-vf", "scale=320:180"],
    "large.mp4": [...PLAIN, "-vf", "scale=3840:2160"],
    "late.mp4": [...PLAIN, "-output_ts_offset", "0.5", "-avoid_negative_ts", "disabled"],
    "other-rate.mp4": [...PLAIN, "-ar", "44100"],
    "surround.mp4": [...PLAIN, "-ac", "6"],
    "two-sounds.mp4": [...PLAIN, "-map", "0", "-map", "1", "-map", "1"],
    "matroska.mkv": PLAIN,
  };
  const played: string[] = [];
  for (const [name, args] of Object.entries(files)) {
    if (await asIs(make(name, args))) played.push(name);
  }
  expect(played).toEqual([]);
});
