import { registerFonts } from "@picassio/render/node";
import { describe, expect, test } from "vitest";
import { picture } from "../scripts/samples.ts";
import { timesOf } from "../src/cues.ts";
import { EASE, overshoot } from "../src/ease.ts";
import {
  drawGraphic,
  EDITION,
  type GraphicSpec,
  parseGraphic,
  TEMPLATES,
  timeToNarration,
} from "../src/index.ts";
import { context } from "./templates.ts";

registerFonts();

const size = { width: 480, height: 270, durationMs: 6000, image: picture };
const say = (text: string, everyMs = 400) =>
  text.split(" ").map((word, i) => ({
    text: word,
    startMs: 300 + i * everyMs,
    endMs: 600 + i * everyMs,
  }));

/** Every word drawn in one frame, and where. */
function drawnAt(spec: GraphicSpec, localMs: number) {
  const { ctx } = context(size.width, size.height);
  const found: { text: string; x: number; y: number }[] = [];
  const watched = new Proxy(ctx, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (key === "fillText") {
          const { a, c, e, b, d, f } = ctx.getTransform();
          const [text, x, y] = args as [string, number, number];
          found.push({ text, x: a * x + c * y + e, y: b * x + d * y + f });
        }
        return value.apply(target, args);
      };
    },
    set: (target, key, value) => Reflect.set(target, key, value),
  });
  drawGraphic(watched, spec, { ...size, localMs });
  return found;
}
const wordsAt = (spec: GraphicSpec, localMs: number) => [
  ...new Set(drawnAt(spec, localMs).map((word) => word.text)),
];

const river: GraphicSpec = {
  template: "sentence",
  variant: "centre",
  theme: "herbarium",
  seed: 0,
  content: { lines: [{ text: "Every river starts small" }, { text: "Every river ends wide" }] },
};

describe("a moving sentence", () => {
  const timed = timeToNarration(
    river,
    say("Every river starts small but every river ends wide", 600),
    6000,
  );

  test("shows a word when the narrator says it, and not before", () => {
    expect(timed.missedCues).toEqual([]);
    // "starts" is said at 1.5 seconds, "small" at 2.1.
    expect(wordsAt(timed.spec, 1300)).toEqual(["Every", "river"]);
    expect(wordsAt(timed.spec, 1700)).toEqual(["Every", "river", "starts"]);
    expect(wordsAt(timed.spec, 2400)).toEqual(["Every", "river", "starts", "small"]);
  });

  test("words of both lines stay through the change and move to their new place", () => {
    const [, second] = timed.spec.beats!;
    let last = drawnAt(timed.spec, second! - 400).find((word) => word.text === "river")!;
    for (let ms = second! - 380; ms < second! + 1500; ms += 20) {
      const now = drawnAt(timed.spec, ms).findLast((word) => word.text === "river");
      expect(now, `at ${ms}`).toBeDefined();
      expect(Math.hypot(now!.x - last.x, now!.y - last.y), `at ${ms}`).toBeLessThan(30);
      last = now!;
    }
    expect(wordsAt(timed.spec, 5500)).toEqual(["Every", "river", "ends", "wide"]);
  });

  test("a photo in a line fills the frame before the next line", () => {
    const parsed = parseGraphic({
      template: "sentence",
      variant: "centre",
      theme: "signal",
      content: { lines: [{ text: "The city _ sleeps", image: "street" }, { text: "At last" }] },
      beats: [0, 4500],
    });
    if (!parsed.ok) throw new Error(parsed.problems.join());
    const { canvas, ctx } = context(size.width, size.height);
    const page = () => ctx.getImageData(4, 4, 1, 1).data.slice(0, 3).join();
    drawGraphic(ctx, parsed.spec, { ...size, localMs: 1500 });
    const before = page();
    drawGraphic(ctx, parsed.spec, { ...size, localMs: 4300 });
    expect(page()).not.toBe(before);
    expect(wordsAt(parsed.spec, 4300)).toEqual([]);
    expect(canvas.width).toBe(size.width);
  });
});

test("words nobody says come between their neighbours, and another text has no times", () => {
  const spoken = say("the quick brown fox");
  expect(timesOf(["The", "quick,", "red", "fox"], spoken, 0, 5000)).toEqual([300, 700, 1100, 1500]);
  expect(timesOf(["Nothing", "of", "this"], spoken, 0, 5000)).toBeNull();
});

test("soft landings end in place, and lively ones pass it once by a little", () => {
  for (const curve of [EASE.settle, (p: number) => overshoot(p, 0.06)]) {
    expect(curve(0)).toBeCloseTo(0);
    expect(curve(1)).toBe(1);
    expect(curve(0.999)).toBeCloseTo(1, 2);
  }
  const way = Array.from({ length: 101 }, (_, i) => overshoot(i / 100, 0.06));
  expect(Math.max(...way)).toBeGreaterThan(1.03);
  expect(Math.max(...way)).toBeLessThan(1.09);
});

test("a saved graphic moves as it did, and one with the new edition does not", () => {
  const frame = (spec: GraphicSpec) => {
    const { canvas, ctx } = context(size.width, size.height);
    drawGraphic(ctx, spec, { ...size, localMs: 260 });
    return Buffer.from(canvas.data()).toString("base64");
  };
  const saved: GraphicSpec = {
    template: "title",
    variant: "poster",
    theme: "signal",
    seed: 0,
    content: TEMPLATES.title!.example as Record<string, unknown>,
  };
  expect(frame({ ...saved, edition: EDITION })).not.toBe(frame(saved));
});
