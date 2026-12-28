import { createCanvas } from "@napi-rs/canvas";
import { collages } from "@picassio/graphics/templates/collage";
import { expect, it } from "vitest";
import { type Ctx, picturesAt, projectFonts } from "../src/index.ts";
import { drawTransition } from "../src/transitions.ts";
import { render } from "./node.ts";
import { project } from "./scenes.ts";

it("draws each collage with or without project pictures in every shape", () => {
  expect(collages).toHaveLength(8);
  for (const [width, height] of [
    [540, 960],
    [960, 540],
    [540, 540],
  ] as const) {
    const frames = new Set<string>();
    for (const { id } of collages) {
      const make = (content: Record<string, unknown>) =>
        project(
          {
            trk_main: [
              {
                type: "graphic",
                id: "g",
                startMs: 0,
                durationMs: 2500,
                graphic: { template: id, theme: "riso", content: { title: "Fresh", ...content } },
              },
            ],
          },
          { width, height },
        );
      const plain = make({});
      const doc = make({ hero: { image: "logo" }, props: [{ image: "logo" }] });
      expect([...projectFonts(doc).keys()].map((f) => f.family)).toEqual(
        expect.arrayContaining(["Anton", "Instrument Serif"]),
      );
      expect(picturesAt(doc, 1000).some((p) => p.clip.assetId === "logo")).toBe(true);
      const frame = render(doc, 1000, 240).toBuffer("image/png");
      expect(frame.equals(render(plain, 1000, 240).toBuffer("image/png"))).toBe(false);
      frames.add(frame.toString("base64"));
    }
    expect(frames.size).toBe(8);
  }
});
it("reveals the incoming picture from below a sloping torn edge", () => {
  const canvas = createCanvas(540, 960);
  const ctx = canvas.getContext("2d");
  const fill = (color: string) => (c: Ctx) => {
    c.fillStyle = color;
    c.fillRect(0, 0, 540, 960);
  };
  const draw = (p: number) =>
    drawTransition(ctx as unknown as Ctx, canvas, "tornPaper", p, {
      from: fill("red"),
      to: fill("blue"),
      toIsSolid: true,
    });
  const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
  draw(0);
  expect(pixel(0, 959)).toEqual([255, 0, 0, 255]);
  draw(0.5);
  expect(pixel(40, 470)).toEqual([0, 0, 255, 255]);
  expect(pixel(500, 470)).toEqual([255, 0, 0, 255]);
  draw(1);
  expect(pixel(539, 0)).toEqual([0, 0, 255, 255]);
});
