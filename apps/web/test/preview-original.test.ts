import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";
import { afterAll, expect, test } from "vitest";
import { FFMPEG } from "../e2e/ffmpeg.ts";
import { playsAsIs } from "../src/preview/original.ts";

const folder = mkdtempSync(join(tmpdir(), "picassio-original-"));
afterAll(() => rmSync(folder, { recursive: true }));

const PICTURE = ["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=2"];
const SOUND = ["-f", "lavfi", "-i", "sine=440:sample_rate=48000:duration=2"];
const H264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
/** So many details that a second is about 20 MB. */
const DENSE = ["-vf", "noise=alls=60:allf=t", "-crf", "8"];
const PLAIN = [...PICTURE, ...SOUND, ...H264, "-bf", "2", "-c:a", "aac", "-ac", "2"];

async function make(name: string, args: string[]) {
  const path = join(folder, name);
  await promisify(execFile)(FFMPEG, ["-v", "error", "-y", "-threads", "2", ...args, path]);
  return path;
}

async function asIs(path: string) {
  const input = new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });
  try {
    const bytes = readFileSync(path);
    return await playsAsIs(input, async (from, length) => bytes.subarray(from, from + length));
  } finally {
    input.dispose();
  }
}

const LABELS = "colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv";
const plain: Record<string, string[]> = {
  "plain.mp4": PLAIN,
  "plain.mov": PLAIN,
  "film.mp4": [...PLAIN, "-r", "30000/1001"],
  "sixty.mp4": [...PLAIN, "-r", "60"],
  "silent.mp4": [...PICTURE, ...H264],
  "small.mp4": [...PLAIN, "-vf", `scale=320:180,setparams=${LABELS}`],
  "baseline.mp4": [...PLAIN, "-profile:v", "baseline", "-bf", "0"],
  "dense.mp4": [...PLAIN, ...DENSE, "-g", "3"],
  "sound.m4a": [...SOUND, "-c:a", "aac"],
};
test.concurrent.each(Object.entries(plain))("%s plays as it is", async (name, args) => {
  expect(await asIs(await make(name, args))).toBe(true);
});

const changed: Record<string, string[]> = {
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
  // One whole picture at the start, and too much to read after it.
  "far-apart.mp4": [...PLAIN, ...DENSE, "-g", "60"],
};
test.concurrent.each(Object.entries(changed))("%s waits for its copy", async (name, args) => {
  expect(await asIs(await make(name, args))).toBe(false);
});

test("a turned film waits for its copy", async () => {
  const upright = await make("upright.mp4", PLAIN);
  const turned = ["-display_rotation", "90", "-i", upright, "-c", "copy"];
  expect(await asIs(await make("turned.mp4", turned))).toBe(false);
});

test("a file that an editor cut into pieces waits for its copy", async () => {
  const file = readFileSync(await make("whole.mp4", PLAIN));
  const at = file.indexOf("elst", file.lastIndexOf("moov"));
  // After the name: 4 bytes of version, the count, and 12 bytes for each piece. The first half twice.
  const piece = Buffer.from(file.subarray(at + 12, at + 24));
  piece.writeUInt32BE(piece.readUInt32BE() / 2);
  const cut = Buffer.concat([file.subarray(0, at + 12), piece, piece, file.subarray(at + 24)]);
  cut.writeUInt32BE(2, at + 8);
  for (const name of ["moov", "trak", "edts", "elst"]) {
    const size = cut.lastIndexOf(name, at) - 4;
    cut.writeUInt32BE(cut.readUInt32BE(size) + 12, size);
  }
  const path = join(folder, "pieces.mp4");
  writeFileSync(path, cut);
  expect(await asIs(path)).toBe(false);
});
