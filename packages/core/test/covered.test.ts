import { expect, test } from "vitest";
import { FREE_IN_ALL, insideX, LEFT_FREE, SAFE } from "../src/index.ts";

const tall = { width: 1080, height: 1920, fps: 30 as const, background: "#000000" };

test("captions and texts are placed where every app leaves the picture free", () => {
  for (const area of [FREE_IN_ALL, ...Object.values(LEFT_FREE)]) {
    expect(SAFE.top).toBeGreaterThanOrEqual(area.top);
    expect(SAFE.left).toBeGreaterThanOrEqual(area.left);
    expect(SAFE.bottom).toBeLessThanOrEqual(area.bottom);
    expect(SAFE.right).toBeLessThanOrEqual(area.right);
  }
});

test("a text at the side of a tall picture stays clear of the buttons", () => {
  const half = (5 * 0.55 * 0.04 * 1920) / 1080 / 2;
  expect(insideX(tall, 1, "Hello", 0.04) + half).toBeCloseTo(FREE_IN_ALL.right, 2);
  expect(insideX(tall, 0, "Hello", 0.04) - half).toBeCloseTo(FREE_IN_ALL.left, 2);
  expect(insideX(tall, 1, "A line that is far too long for it", 0.04)).toBe(0.5);
  const wide = { ...tall, width: 1920, height: 1080 };
  expect(insideX(wide, 1, "Hello", 0.04)).toBeGreaterThan(0.9);
});
