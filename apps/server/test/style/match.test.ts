import { createCanvas } from "@napi-rs/canvas";
import { applyOps, emptyProject, Op } from "@picassio/core";
import { type Ctx, drawFrame } from "@picassio/render";
import { expect, test } from "vitest";
import { regrade } from "../../src/style/grade.ts";
import {
  apart,
  FURTHEST,
  lookOf,
  matchTo,
  mostTypical,
  NEAR,
  PLAIN,
  type Seen,
  skinIn,
  staysNatural,
} from "../../src/style/match.ts";
import { dark, type Rgb, street, warm } from "./street.ts";

const SKINS: Record<string, Rgb> = {
  pale: [235, 195, 170],
  olive: [200, 150, 115],
  brown: [150, 100, 72],
  dark: [92, 58, 42],
};
const loud = (rgb: Rgb) => {
  const gray = (rgb[0] + rgb[1] + rgb[2]) / 3;
  return rgb.map((c) => Math.max(0, Math.min(255, gray + (c - gray) * 1.8))) as Rgb;
};
const like = lookOf(street());

test("a colour is worked out as the renderer draws it, in the preview and in the export", () => {
  const colors = ["#c89673", "#96b4d7", "#50783c", "#f0f0f0", "#101418"];
  const grades = [
    { ...PLAIN, brightness: 0.24, contrast: -0.14 },
    { ...PLAIN, brightness: -0.2, contrast: 0.2, saturation: 0.3 },
    { ...PLAIN, saturation: -0.4, temperature: 0.4 },
    { brightness: 0.1, contrast: 0.1, saturation: 0.2, temperature: -0.4 },
  ];
  const canvas = createCanvas(16, 16);
  const pen = canvas.getContext("2d");
  const asset = { id: "a", kind: "image", name: "a", durationMs: null, hasAudio: false } as const;
  for (const color of colors) {
    const picture = createCanvas(16, 16);
    const brush = picture.getContext("2d");
    brush.fillStyle = color;
    brush.fillRect(0, 0, 16, 16);
    const from = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
    for (const grade of grades) {
      const clip = { type: "image", id: "clip_a", assetId: "a", startMs: 0, durationMs: 1000 };
      const doc = applyOps(emptyProject({ width: 16, height: 16, fps: 30 }), [
        Op.parse({ type: "asset.add", asset: { ...asset, width: 16, height: 16 } }),
        Op.parse({ type: "clip.add", trackId: "trk_main", clip: { ...clip, color: grade } }),
      ]);
      const shown = { image: picture as never, width: 16, height: 16, opaque: true };
      drawFrame(pen as unknown as Ctx, doc, 0, { picture: () => shown });
      const drawn = pen.getImageData(8, 8, 1, 1).data;
      regrade(from, grade).forEach((value, i) => {
        expect(Math.abs(value - drawn[i]!), `${color} ${JSON.stringify(grade)}`).toBeLessThan(3);
      });
    }
  }
});

test.each([
  ["warm", warm],
  ["dark", dark],
  ["loud", loud],
  ["warm and dark", (rgb: Rgb) => dark(warm(rgb))],
])("a %s shot comes at least 40% nearer, and never further than the limits", (_, change) => {
  const shot = street(change);
  const before = lookOf(shot);
  const after = lookOf(shot, matchTo(shot, like)!);
  expect(apart(after, like)).toBeLessThan(apart(before, like) * 0.6);
  for (const key of ["brightness", "contrast", "saturation", "warmth"] as const) {
    expect(Math.abs(after[key] - before[key]), key).toBeLessThan(FURTHEST[key] + 0.03);
  }
});

test("a lamp makes any picture warmer, also one with a blue sky, and the match takes that back", () => {
  expect(lookOf(street(warm)).warmth).toBeGreaterThan(like.warmth + 0.1);
  expect(matchTo(street(warm), like)!.temperature).toBeLessThan(-0.2);
});

test("a night stays a night, and what is near already stays as it is", () => {
  const night = street(([r, g, b]) => [r * 0.2, g * 0.2, b * 0.3]);
  const tones = matchTo(night, like)!;
  expect(lookOf(night, tones).brightness).toBeLessThan(like.brightness - 0.2);
  const almost = street(([r, g, b]) => [r * 0.99, g * 0.99, b * 0.99]);
  expect(apart(lookOf(almost), like)).toBeLessThan(NEAR);
  expect(matchTo(almost, like)).toBeNull();
});

test.each(Object.entries(SKINS))(
  "%s skin stays natural, also when the film is far off",
  (_, face) => {
    const plain = street(undefined, face);
    const skin = skinIn(plain)!;
    expect(skin).not.toBeNull();
    const films: Seen[] = [warm, dark, loud].map((change) => lookOf(street(change)));
    films.push({ brightness: 0.8, contrast: 0.9, saturation: 0.6, warmth: -0.4 });
    for (const film of films) {
      const tones = matchTo(plain, film);
      if (tones) expect(staysNatural(skin, regrade(skin, tones))).toBe(true);
    }
    // A face under a warm lamp still goes back towards the rest.
    const lamp = street(warm, face);
    const mended = matchTo(lamp, lookOf(plain));
    expect(mended).not.toBeNull();
    expect(mended!.temperature).toBeLessThan(0);
  },
);

test("a black card keeps its light, and a drawing the contrast of its words", () => {
  const card = street(() => [8, 8, 8]);
  const tones = matchTo(card, like);
  expect(tones?.brightness ?? 0).toBe(0);
  expect(tones?.contrast ?? 0).toBe(0);
  const poster = street((rgb) => (rgb[0] > 120 ? [250, 240, 60] : [20, 20, 120]));
  expect(matchTo(poster, like, { isDrawn: true })?.contrast ?? 0).toBeGreaterThanOrEqual(0);
});

test("the example is the shot that most of the film is like", () => {
  const shots = [warm, (rgb: Rgb) => rgb, dark].map((change, i) => ({
    ...{ name: ["warm", "plain", "dark"][i], ms: 2000 },
    look: lookOf(street(change)),
  }));
  expect(mostTypical(shots)!.name).toBe("plain");
});
