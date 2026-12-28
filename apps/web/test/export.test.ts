import { afterEach, expect, test, vi } from "vitest";
import {
  describe,
  fileSize,
  lastChoice,
  likelyBytes,
  PLACES,
  pixels,
  placeOf,
  sizesFor,
  within,
} from "../src/export/settings.ts";

const tall = { width: 1080, height: 1920, fps: 30, background: "#000000" } as const;

test("sizes keep the project's shape, and offer its own size once", () => {
  expect(pixels(tall, 720)).toEqual({ width: 720, height: 1280 });
  expect(sizesFor("mp4", tall)).toEqual([720, 1080, 1440, 2160]);
  expect(sizesFor("mp4", { ...tall, width: 900 })).toEqual([720, 900, 1080, 1440, 2160]);
});

test("the likely size grows with quality and length, and is exact for WAV", () => {
  const size = pixels(tall, 1080);
  const of = (quality: "small" | "high", seconds: number) =>
    likelyBytes({ format: "mp4", quality }, size, 30, seconds)!.usual;
  expect(of("small", 10)).toBeLessThan(of("high", 10));
  expect(of("high", 20)).toEqual(2 * of("high", 10));
  const film = likelyBytes({ format: "mp4", quality: "standard" }, size, 30, 26)!;
  expect([film.usual, film.busy].map(fileSize)).toEqual(["13 MB", "48 MB"]);
  expect(likelyBytes({ format: "wav" }, size, 30, 1)).toEqual({ usual: 192_000, busy: 192_000 });
  expect(likelyBytes({ format: "png" }, size, 30, 1)).toEqual(null);
});

test("file sizes are short to read", () => {
  expect([10, 877_400, 5_340_000, 10_700_000, 2.5e9].map(fileSize)).toEqual([
    "1 KB",
    "877 KB",
    "5.3 MB",
    "11 MB",
    "2.5 GB",
  ]);
});

test("an export is named by what sets it apart", () => {
  expect(describe({ format: "mp4", resolution: 720 })).toEqual("MP4 video, 720p");
  expect(describe({ format: "mp3", startMs: 2000, endMs: 65_000 })).toEqual(
    "MP3 sound, 0:02 to 1:05",
  );
  expect(describe({ format: "png", startMs: 2000 })).toEqual("PNG picture");
  expect(describe({ format: "png", startMs: 2000, cover: "" })).toEqual("Cover picture");
  expect(describe({ format: "mp4", cover: "Only for a picture" })).toEqual("MP4 video");
});

test("a place is recognised until one of its settings is changed", () => {
  for (const { value, choice } of PLACES) expect(placeOf(choice)?.value).toBe(value);
  const { choice } = PLACES[0]!;
  expect(placeOf({ ...choice, fps: 60 })).toBeUndefined();
  expect(placeOf({ ...choice, quality: "high" })).toBeUndefined();
});

afterEach(() => vi.unstubAllGlobals());

test("the last choice comes back, and a damaged one is left alone", () => {
  const kept = (text: string | null) => {
    vi.stubGlobal("localStorage", { getItem: () => text });
    return lastChoice();
  };
  const own = { format: "webm", resolution: 720, fps: 60, quality: "high", evenLoudness: false };
  expect(kept(JSON.stringify(own))).toEqual(own);
  const usual = PLACES[0]!.choice;
  for (const text of [null, "{", "null", "7", '{"format":"avi"}'])
    expect(kept(text)).toEqual(usual);
});

test("a part stays inside a project that got shorter", () => {
  expect(within([1000, 3000], 6000)).toEqual([1000, 3000]);
  expect(within([1000, 3000], 2000)).toEqual([1000, 2000]);
  expect(within([4000, 5000], 2000)).toEqual([1900, 2000]);
});
