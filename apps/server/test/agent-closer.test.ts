import { Clip } from "@picassio/core";
import { expect, test } from "vitest";
import { closer } from "../src/agent/closer.ts";

const WIDE = { width: 1920, height: 1080 };
const TALL = { width: 1080, height: 1920 };
/** A wide picture that fills a tall frame is this many frames wide. */
const ACROSS = (1920 / 1080) ** 2;

type Transform = { x: number; y: number; scale: number };
const clip = (transform: Partial<Transform> & { keyframes?: object } = {}) =>
  Clip.parse({
    ...{ type: "video", id: "clip_aaa111", assetId: "ast_talk", startMs: 0, durationMs: 4000 },
    transform: { fit: "cover", ...transform },
  }) as Extract<Clip, { type: "video" }>;
const after = (op: ReturnType<typeof closer>) =>
  (
    op as unknown as {
      patch: { transform: Transform & { keyframes?: { x: { value: number }[] } } };
    }
  ).patch.transform;
/** Where a point of the recording is in the frame. */
const seen = ({ x, y, scale }: Transform, spot: { x: number; y: number }) => ({
  x: x + (spot.x - 0.5) * ACROSS * scale,
  y: y + (spot.y - 0.5) * scale,
});

test("somebody small at the side is brought to the middle, large, and a little above it", () => {
  const face = { x: 0.8, y: 0.3, h: 0.11 };
  const now = after(closer(clip(), 1, WIDE, TALL, face));
  expect(now.scale).toBeCloseTo(0.23 / 0.11);
  expect(seen(now, face).x).toBeCloseTo(0.5, 2);
  expect(seen(now, face).y).toBeCloseTo(0.385, 2);
  // At a cut it is closer still, on the same spot.
  const near = after(closer(clip(), 1.12, WIDE, TALL, face));
  expect(near.scale).toBeCloseTo((0.23 / 0.11) * 1.12);
  expect(seen(near, face).x).toBeCloseTo(0.5, 2);
});

test("the edge of the picture never shows, and a tiny face is not made a blur", () => {
  const now = after(closer(clip(), 1.25, WIDE, TALL, { x: 0.99, y: 0.02, h: 0.03 }));
  expect(now.scale).toBe(2.6);
  expect(now.x + (ACROSS * now.scale) / 2).toBeGreaterThanOrEqual(0.999);
  expect(now.y - now.scale / 2).toBeLessThanOrEqual(0.001);
});

test("a large face stays as large, and a person who walks is still followed", () => {
  const face = { x: 0.5, y: 0.4, h: 0.4 };
  const keyframes = {
    x: [
      { atMs: 0, value: 0.5, ease: "linear" },
      { atMs: 1000, value: 0.7, ease: "linear" },
    ],
  };
  const now = after(closer(clip({ keyframes }), 1, WIDE, TALL, face));
  expect(now.scale).toBe(1);
  expect(now.keyframes!.x.map((k) => k.value)).toEqual([0.5, 0.7]);
});
