import { createCanvas } from "@napi-rs/canvas";
import { RemoveColor } from "@picassio/core";
import { describe, expect, it } from "vitest";
import { type Ctx, drawFrame } from "../src/index.ts";
import { removeColor } from "../src/remove-color.ts";
import { media, render } from "./node.ts";
import { project, SCENES, video } from "./scenes.ts";

type Rgb = [number, number, number];
const GREEN: Rgb = [18, 165, 61];
const mix = (a: Rgb, b: Rgb, share: number) =>
  a.map((v, i) => Math.round(v * share + b[i]! * (1 - share))) as Rgb;

/** One pixel after the colour is removed: red, green, blue, and how solid it is. */
function after(pixel: Rgb, settings: Partial<RemoveColor> = {}, solid = 255) {
  const data = new Uint8ClampedArray([...pixel, solid]);
  removeColor(data, RemoveColor.parse({ color: "#12a53d", ...settings }));
  return [...data] as [number, number, number, number];
}

describe("removing green", () => {
  it("takes away the wall, also where it has less light", () => {
    expect(after(GREEN)[3]).toBe(0);
    expect(after(mix(GREEN, [0, 0, 0], 0.75))[3]).toBe(0);
    expect(after(mix(GREEN, [0, 0, 0], 0.5), { amount: 0.6 })[3]).toBe(0);
  });

  it.each<[string, Rgb]>([
    ["white", [255, 255, 255]],
    ["black", [0, 0, 0]],
    ["skin", [214, 160, 130]],
    ["yellow", [250, 210, 40]],
    ["cyan", [30, 200, 210]],
    ["blue", [20, 60, 220]],
  ])("leaves %s exactly as it is", (_, color) => {
    expect(after(color)).toEqual([...color, 255]);
  });

  it("keeps hair that covers half a pixel, half see-through and without green", () => {
    const [r, g, b, solid] = after(mix([60, 38, 25], GREEN, 0.55));
    expect(solid).toBeGreaterThan(60);
    expect(solid).toBeLessThan(200);
    expect(g).toBeLessThanOrEqual(Math.max(r, b) + 1);
  });

  it("takes the shine off, as much as asked", () => {
    const shirt = mix([130, 130, 135], GREEN, 0.8);
    const above = ([r, g, b]: number[]) => g! - Math.max(r!, b!);
    expect(above(after(shirt))).toBeLessThanOrEqual(1);
    expect(above(after(shirt, { spill: 0.5 }))).toBeGreaterThan(5);
    expect(after(shirt, { spill: 0 })).toEqual([...shirt, 255]);
    expect(after(shirt)[3]).toBe(255);
  });

  it("cuts hard without a soft edge", () => {
    const solid = [0.2, 0.35, 0.45, 0.55, 0.7].map(
      (share) => after(mix([130, 130, 130], GREEN, share), { softness: 0 })[3],
    );
    expect(solid.filter((v) => v > 0 && v < 255)).toEqual([]);
    expect(solid[0]).toBe(0);
    expect(solid.at(-1)).toBe(255);
  });

  it("keeps what was see-through already", () => {
    expect(after([200, 100, 90], {}, 90)[3]).toBe(90);
    expect(after(GREEN, {}, 90)[3]).toBe(0);
  });
});

it.each<[string, Rgb, Rgb]>([
  ["#0047bb", [0, 71, 187], [214, 160, 130]],
  ["#ff00ff", [255, 0, 255], [30, 160, 60]],
  ["#ffffff", [250, 252, 250], [200, 60, 50]],
  ["#000000", [4, 4, 4], [120, 90, 80]],
])("removes %s and keeps other colours", (color, wall, other) => {
  expect(after(wall, { color })[3]).toBe(0);
  expect(after(other, { color })).toEqual([...other, 255]);
});

describe("in a frame", () => {
  const { doc, timeMs } = SCENES.find((s) => s.name === "green-screen")!;
  const at = (canvas: ReturnType<typeof render>, x: number, y: number) => [
    ...canvas.getContext("2d").getImageData(canvas.width * x, canvas.height * y, 1, 1).data,
  ];

  it("shows the track below where the wall was, and the person over it", () => {
    const behind = render(project({ trk_main: [video("b")] }), timeMs);
    const frame = render(doc, timeMs);
    for (const [x, y] of [
      [0.05, 0.1],
      [0.95, 0.9],
    ] as const) {
      expect(at(frame, x, y)).toEqual(at(behind, x, y));
    }
    expect(at(frame, 0.4, 0.45)).toEqual([214, 160, 130, 255]);
  });

  it("does not hide what is under it during a transition", () => {
    const change = project({
      trk_main: [video("b")],
      trk_overlay: [
        video("green", {
          removeColor: { color: "#12a53d" },
          transitionIn: { type: "crossfade", durationMs: 1000 },
        }),
      ],
    });
    const behind = render(project({ trk_main: [video("b")] }), 500);
    expect(at(render(change, 500), 0.05, 0.1)).toEqual(at(behind, 0.05, 0.1));
  });

  it("looks the same at the size of a preview as at the size of an export", () => {
    const small = render(doc, timeMs, 640);
    const large = render(doc, timeMs, 1920);
    const shrunk = createCanvas(640, 360);
    const ctx = shrunk.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(large, 0, 0, 640, 360);
    const pixels = (c: typeof small) => c.getContext("2d").getImageData(0, 0, 640, 360).data;
    const [a, b] = [pixels(small), pixels(shrunk)];
    const off = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length;
    expect(off).toBeLessThan(1.5);
  });

  it("leaves the picture itself alone, so the next frame starts from the same", () => {
    const canvas = createCanvas(320, 180);
    const ctx = canvas.getContext("2d") as unknown as Ctx;
    drawFrame(ctx, doc, timeMs, media);
    const first = canvas.toBuffer("image/png");
    drawFrame(ctx, doc, timeMs, media);
    expect(canvas.toBuffer("image/png").equals(first)).toBe(true);
  });
});
