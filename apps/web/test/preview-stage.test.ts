import { Clip, SAFE } from "@picassio/core";
import { expect, test } from "vitest";
import {
  contains,
  type PlacedClip,
  placeOp,
  shortestTurn,
  snapAngle,
  snapBox,
} from "../src/preview/stage.ts";

const canvas = { width: 1080, height: 1920, fps: 30 as const, background: "#000000" };
const box = { x: 540, y: 960, width: 400, height: 100, rotation: 0 };

test("a turned box is hit where it is drawn", () => {
  expect(contains(box, 720, 960)).toBe(true);
  expect(contains({ ...box, rotation: 90 }, 720, 960)).toBe(false);
  expect(contains({ ...box, rotation: 90 }, 540, 1140)).toBe(true);
});

test("a box is pulled to the middle, to edges, and to the free area", () => {
  expect(snapBox({ ...box, x: 535, y: 300 }, canvas, 10, false)).toEqual({
    ...{ dx: 5, dy: 0 },
    guides: [{ axis: "x", at: 540 }],
  });
  expect(snapBox({ ...box, x: 204, y: 700 }, canvas, 10, false).dx).toBe(-4);
  const top = SAFE.top * canvas.height;
  expect(snapBox({ ...box, x: 700, y: top + 53 }, canvas, 10, true).dy).toBeCloseTo(-3);
  expect(snapBox({ ...box, x: 700, y: top + 53 }, canvas, 10, false).dy).toBe(0);
  // Its real outline counts, not its unturned size.
  expect(snapBox({ ...box, x: 53, y: 700, rotation: 90 }, canvas, 10, false).dx).toBeCloseTo(-3);
});

test("angles near straight become straight", () => {
  expect([snapAngle(88, false), snapAngle(80.04, false), snapAngle(80, true)]).toEqual([
    90, 80, 75,
  ]);
});

test("moving an animated clip changes the animation only at that moment", () => {
  const keyframes = {
    x: [
      { atMs: 0, value: 0.2 },
      { atMs: 1000, value: 0.8 },
    ],
  };
  const input = { id: "t", type: "text", text: "Hi", startMs: 500, durationMs: 3000 };
  const clip = Clip.parse({ ...input, transform: { keyframes } }) as PlacedClip;
  const op = placeOp(clip, { x: 0.4, y: 0.6 }, 1500);
  expect(op).toMatchObject({
    patch: {
      transform: { y: 0.6, keyframes: { x: [{ value: 0.2 }, { atMs: 1000, value: 0.4 }] } },
    },
  });
  const between = placeOp(clip, { x: 0.4 }, 1000) as unknown as typeof op;
  expect(between).toMatchObject({
    patch: {
      transform: { keyframes: { x: [{ atMs: 0 }, { atMs: 500, value: 0.4 }, { atMs: 1000 }] } },
    },
  });
});

test("a clip is turned the short way, whichever side the pointer passes", () => {
  // From below the clip to its upper left, where angles jump from 180 to -180.
  expect(shortestTurn(-170 - 90)).toBe(100);
  expect(shortestTurn(-90 - 340)).toBe(-70);
  expect([shortestTurn(190), shortestTurn(45), shortestTurn(-45)]).toEqual([-170, 45, -45]);
});
