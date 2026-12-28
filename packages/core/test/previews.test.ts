import { expect, test } from "vitest";
import { stripTileAt } from "../src/index.ts";

// Tiles show the frames at 0.5 s, 1.5 s, 2.5 s, and so on.
const strip = { tiles: 10, tileMs: 1000 };

test("a clip shows no picture from after its end, however short it is", () => {
  const wide = { fromMs: 3000, toMs: 3600 };
  expect(stripTileAt(3300, wide, strip)).toBe(3);
  // The picture is wider than the clip, so its middle lies beyond the end.
  expect(stripTileAt(5200, wide, strip)).toBe(3);
  // The nearest tile, at 3.5 s, was cut away.
  expect(stripTileAt(3050, { fromMs: 2900, toMs: 3200 }, strip)).toBe(2);
});

test("a clip starts with a picture of its own, not with what was cut away before it", () => {
  expect(stripTileAt(2700, { fromMs: 2600, toMs: 6000 }, strip)).toBe(3);
  expect(stripTileAt(4200, { fromMs: 2600, toMs: 6000 }, strip)).toBe(4);
});

test("the ends of the source stay on the strip", () => {
  expect(stripTileAt(100, { fromMs: 0, toMs: 200 }, strip)).toBe(0);
  expect(stripTileAt(12_000, { fromMs: 9000, toMs: 12_000 }, strip)).toBe(9);
});
