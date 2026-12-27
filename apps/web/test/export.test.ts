import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, fileSize, likelyBytes, pixels, sizesFor } from "../src/export/settings.ts";

const tall = { width: 1080, height: 1920, fps: 30, background: "#000000" } as const;

test("sizes keep the project's shape, and offer its own size once", () => {
  assert.deepEqual(pixels(tall, 720), { width: 720, height: 1280 });
  assert.deepEqual(sizesFor("mp4", tall), [720, 1080, 1440, 2160]);
  assert.deepEqual(sizesFor("mp4", { ...tall, width: 900 }), [720, 900, 1080, 1440, 2160]);
});

test("the likely size grows with quality and length, and is exact for WAV", () => {
  const size = pixels(tall, 1080);
  const of = (quality: "small" | "high", seconds: number) =>
    likelyBytes({ format: "mp4", quality }, size, 30, seconds)!;
  assert.ok(of("small", 10) < of("high", 10));
  assert.equal(of("high", 20), 2 * of("high", 10));
  assert.equal(likelyBytes({ format: "wav" }, size, 30, 1), 192_000);
  assert.equal(likelyBytes({ format: "png" }, size, 30, 1), null);
});

test("file sizes are short to read", () => {
  assert.deepEqual([10, 877_400, 5_340_000, 11_200_000, 2.5e9].map(fileSize), [
    "1 KB",
    "877 KB",
    "5.3 MB",
    "11 MB",
    "2.5 GB",
  ]);
});

test("an export is named by what sets it apart", () => {
  assert.equal(describe({ format: "mp4", resolution: 720 }), "MP4 video, 720p");
  assert.equal(
    describe({ format: "mp3", startMs: 2000, endMs: 65_000 }),
    "MP3 sound, 0:02 to 1:05",
  );
  assert.equal(describe({ format: "png", startMs: 2000 }), "PNG picture");
});
