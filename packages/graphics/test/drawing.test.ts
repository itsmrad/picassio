import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "vitest";
import { drawGraphic, type GraphicSpec, parseGraphic, TEMPLATES } from "../src/index.ts";
import { loopsOf } from "../src/path.ts";

const [WIDTH, HEIGHT] = [108, 192];
const spec = (content: object): GraphicSpec => {
  const parsed = parseGraphic({ template: "drawing", theme: "signal", content });
  if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
  return parsed.spec;
};
/** The colour at a place in the drawing, `at` being a part of its time. */
function colour(content: object, [x, y]: [number, number], at = 0.5) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
  const options = { localMs: at * 2000, durationMs: 2000, width: WIDTH, height: HEIGHT };
  drawGraphic(ctx, spec(content), options);
  const { data } = ctx.getImageData(Math.round(x / 10), Math.round(y / 10), 1, 1);
  return `#${[...data.slice(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
const RED = "#ff0000";
const BLUE = "#0000ff";
const square = (fill: string, more: object = {}) => ({
  shapes: [{ box: [-100, -100, 200, 200], fill }],
  ...more,
});

test("a thing stands where it is put, and goes where its act takes it", () => {
  const thing = { x: 300, y: 500, pieces: [square(RED)], acts: [{ at: 0.2, for: 0.3, y: 1500 }] };
  const things = [{ pieces: [{ shapes: [{ box: [0, 0, 1080, 1920], fill: BLUE }] }] }, thing];
  expect(colour({ things }, [300, 500], 0)).toBe(RED);
  expect(colour({ things }, [300, 1500], 0)).toBe(BLUE);
  expect(colour({ things }, [300, 500], 0.9)).toBe(BLUE);
  expect(colour({ things }, [300, 1500], 0.9)).toBe(RED);
});

test("a figure changes its face by the names of its pieces", () => {
  const pieces = [square(RED, { name: "calm" }), square(BLUE, { name: "angry", spare: true })];
  const at: [number, number] = [500, 900];
  const figure = { x: 500, y: 900, pieces };
  expect(colour({ things: [figure] }, at)).toBe(RED);
  expect(colour({ things: [{ ...figure, hide: ["calm"], show: ["angry"] }] }, at)).toBe(BLUE);
});

test("an act changes how a thing looks, from its start on", () => {
  const pieces = [square(RED, { name: "whole" }), square(BLUE, { name: "torn", spare: true })];
  const acts = [{ at: 0.5, for: 0.1, hide: ["whole"], show: ["torn"] }];
  const things = [{ x: 500, y: 900, pieces, acts }];
  expect(colour({ things }, [500, 900], 0.4)).toBe(RED);
  expect(colour({ things }, [500, 900], 0.6)).toBe(BLUE);
});

test("an act moves one piece alone, around its pivot", () => {
  const body = square(BLUE, { name: "body" });
  const paw = { name: "paw", pivot: [0, 0], shapes: [{ box: [100, -40, 300, 80], fill: RED }] };
  const acts = [{ piece: "paw", at: 0.2, for: 0.3, turn: 90 }];
  const things = [{ x: 500, y: 900, pieces: [body, paw], acts }];
  expect(colour({ things }, [800, 900], 0)).toBe(RED);
  expect(colour({ things }, [800, 900], 0.9)).not.toBe(RED);
  expect(colour({ things }, [500, 1200], 0.9)).toBe(RED);
  expect(colour({ things }, [450, 900], 0.9)).toBe(BLUE);
});

test("a piece that is not there is refused with the names there are", () => {
  const thing = { pieces: [square(RED, { name: "eyes open" })] };
  const content = { things: [{ ...thing, acts: [{ at: 0, for: 1, hide: ["eyes"] }] }] };
  const parsed = parseGraphic({ template: "drawing", theme: "signal", content });
  expect(parsed.ok || parsed.problems.join()).toMatch(/no piece "eyes". Its pieces are: eyes open/);
});

test("the camera never shows what is past the edge of the drawing", () => {
  const things = [{ pieces: [{ shapes: [{ box: [0, 0, 1080, 1920], fill: RED }] }] }];
  const to = { x: 1080, y: 1920, zoom: 1.5 };
  expect(colour({ things, to }, [1070, 1910])).toBe(RED);
  expect(colour({ things, to }, [0, 0])).toBe(RED);
});

test("a word on a thing goes where the thing goes", () => {
  const sign = {
    ...{ x: 300, y: 300, acts: [{ at: 0.2, for: 0.3, y: 1500 }] },
    pieces: [{ shapes: [{ text: "MMMM", box: [-250, -80, 500, 160], fill: RED }] }],
  };
  const wall = { pieces: [{ shapes: [{ box: [0, 0, 1080, 1920], fill: BLUE }] }] };
  const inked = (y: number, at: number) =>
    Array.from({ length: 50 }, (_, i) =>
      colour({ things: [wall, sign] }, [60 + i * 10, y], at),
    ).filter((found) => found !== BLUE).length;
  expect(inked(300, 0)).toBeGreaterThan(10);
  expect(inked(1500, 0)).toBe(0);
  expect(inked(300, 0.9)).toBe(0);
  expect(inked(1500, 0.9)).toBeGreaterThan(10);
});

test("a path that cannot be read is refused with what to write", () => {
  const content = (path: string) => ({ things: [{ pieces: [{ shapes: [{ path, fill: RED }] }] }] });
  for (const path of ["a cat", "M", "M0 0 L", "M0 0 X4 4"]) {
    const parsed = parseGraphic({ template: "drawing", theme: "signal", content: content(path) });
    expect(parsed.ok, path).toBe(false);
  }
  const empty = { things: [{ pieces: [{ shapes: [{ fill: RED }] }] }] };
  const parsed = parseGraphic({ template: "drawing", theme: "signal", content: empty });
  expect(parsed.ok || parsed.problems.join()).toMatch(/give path, oval, or box/);
});

test("paths with short forms end where they should", () => {
  const ends = (d: string) =>
    loopsOf(d).map(({ curves }) => curves.at(-1)!.at(-1)!.map(Math.round));
  expect(ends("M10 10 h20 v20 l-5 5")).toEqual([[25, 35]]);
  expect(ends("M0 0 Q10 10 20 0 t20 0")).toEqual([[40, 0]]);
  expect(ends("M0 0 L10 0 m0 10 l5 5")).toHaveLength(2);
  expect(TEMPLATES.drawing!.pictured).toBe(true);
});
