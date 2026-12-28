import { registerFonts } from "@picassio/render/node";
import { describe, expect, test } from "vitest";
import { ACTS } from "../src/acting.ts";
import { FIGURE_NAMES } from "../src/figures.ts";
import {
  drawGraphic,
  EDITION,
  endsOfSteps,
  type GraphicSpec,
  parseGraphic,
  timeToNarration,
} from "../src/index.ts";
import { shotsOf } from "../src/templates/drawing.ts";
import { moved, pathOf, pointsOn, readScene, through } from "../src/vector.ts";
import { context } from "./templates.ts";

registerFonts();

const SIZE = { width: 270, height: 480 };
const BALL = '<circle cx="500" cy="500" r="300" fill="accent" in="1 pop" loop="float"/>';
const drawing = (scene: string, steps: object[] = [{ say: "A ball" }]) =>
  parseGraphic({
    ...{ template: "drawing", theme: "riso", edition: EDITION, seed: 1, look: 0 },
    content: { scene, steps },
  });
const problemsOf = (scene: string, steps?: object[]) => {
  const parsed = drawing(scene, steps);
  return parsed.ok ? "" : parsed.problems.join("\n");
};
const specOf = (scene: string, steps?: object[]): GraphicSpec => {
  const parsed = drawing(scene, steps);
  if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
  return parsed.spec;
};
const pixels = (spec: GraphicSpec, localMs: number, durationMs = 6000) => {
  const { canvas, ctx } = context(SIZE.width, SIZE.height);
  drawGraphic(ctx, spec, { ...SIZE, durationMs, localMs });
  return canvas.toBuffer("image/png");
};

describe("reading a scene", () => {
  test("every way of writing a path ends where it should", () => {
    const end = (d: string) => {
      const curve = pathOf(d).at(-1)!;
      return curve.bends.at(-1)!.slice(-2).map(Math.round);
    };
    expect(end("M10 10 L20 30")).toEqual([20, 30]);
    expect(end("m10 10 l20 30 h5 v-10")).toEqual([35, 30]);
    expect(end("M0 0 C10 0 20 10 30 30 S50 60 70 70")).toEqual([70, 70]);
    expect(end("M0 0 Q10 20 30 30 T60 60")).toEqual([60, 60]);
    expect(end("M100 200 A100 100 0 0 1 300 200")).toEqual([300, 200]);
    expect(end("M10-5.5.5.5l1 1")).toEqual([2, 2]);
  });

  test("a half circle written as an arc is a half circle", () => {
    const points = pathOf("M100 200 A100 100 0 0 1 300 200").flatMap((c) => pointsOn(c, 20));
    for (const { x, y } of points) expect(Math.hypot(x - 200, y - 200)).toBeCloseTo(100, 0);
    expect(Math.min(...points.map((p) => p.y))).toBeCloseTo(100, 0);
  });

  test("transforms go from the inside out", () => {
    const [mark] = readScene(
      '<g transform="translate(100 0) scale(2)"><rect x="1" y="1" width="2" height="2"/></g>',
    ).marks;
    expect(through(mark!.matrix, 10, 10)).toEqual([120, 20]);
    expect(moved(mark!.children[0]!.curves, mark!.matrix)[0]!.start).toEqual([102, 2]);
  });

  test("only what can be drawn is read, and nothing of it is run or fetched", () => {
    for (const bad of [
      "<script>alert(1)</script>",
      '<image href="https://example.com/a.png"/>',
      "<foreignObject><p>hi</p></foreignObject>",
      "<style>*{fill:red}</style>",
    ])
      expect(problemsOf(`${BALL}${bad}`)).toMatch(/cannot be drawn/);
    expect(problemsOf(`${BALL}<rect x="0" y="0" width="9" height="9" fill="url(#a)"/>`)).toMatch(
      /use none, #rrggbb/,
    );
    // Attributes that we do not know do nothing.
    expect(
      pixels(specOf(BALL.replace("/>", ' onclick="alert(1)" href="javascript:1"/>')), 3000),
    ).toEqual(pixels(specOf(BALL), 3000));
  });

  test("broken writing is explained and never thrown", () => {
    expect(problemsOf(`${BALL}<g>`)).toMatch(/never closed/);
    expect(problemsOf(`${BALL}</g>`)).toMatch(/closes nothing/);
    expect(problemsOf(`${BALL}<circle r=5>`)).toMatch(/name="value"/);
    expect(problemsOf(`${BALL}<path d="hello"/>`)).toMatch(/no size or no path/);
    expect(problemsOf(`${BALL}<figure name="unicorn"/>`)).toMatch(/there is no figure "unicorn"/);
  });

  test("a scene has limits", () => {
    const many = '<circle cx="5" cy="5" r="5"/>'.repeat(300);
    expect(problemsOf(BALL + many)).toMatch(/at most 260/);
    expect(problemsOf(BALL + " ".repeat(16_000))).not.toBe("");
    const colours = Array.from(
      { length: 30 },
      (_, i) => `<circle cx="5" cy="5" r="5" fill="#0000${(i + 16).toString(16)}"/>`,
    );
    expect(problemsOf(BALL + colours.join(""))).toMatch(/colours of its own/);
  });
});

describe("a drawing that shows nothing", () => {
  test("is refused when a step changes nothing, or nothing moves at first", () => {
    const two = [{ say: "A ball" }, { say: "It goes away" }];
    expect(problemsOf(BALL, two)).toMatch(/nothing in the picture changes at step 2/);
    expect(problemsOf(BALL.replace("/>", ' out="2 scatter"/>'), two)).toBe("");
    expect(problemsOf('<circle cx="500" cy="500" r="300" fill="accent"/>')).toMatch(
      /nothing moves in step 1/,
    );
  });
  test("is refused when it is tiny, or comes after the last step", () => {
    expect(problemsOf('<circle cx="500" cy="500" r="40" loop="float"/>')).toMatch(/Draw it larger/);
    expect(problemsOf(BALL + BALL.replace("1 pop", "5 pop"))).toMatch(/steps are 1 to 1/);
  });
  test("other names for a movement are understood", () => {
    const called = (name: string) => pixels(specOf(BALL.replace("1 pop", `1.2 ${name}`)), 1400);
    expect(called("drop")).toEqual(called("down"));
    expect(problemsOf(BALL.replace("1 pop", "1 dance"))).toMatch(/write a step and one of/);
  });
});

describe("a drawing in time", () => {
  const steps = [{ say: "A ball" }, { say: "It jumps to the right" }, { say: "It is gone" }];
  const film = specOf(BALL.replace("/>", ' go="2 200,-100" out="3 fall"/>'), steps);

  test("the first frame has the picture and its words", () => {
    const empty = pixels(specOf(BALL.replace("1 pop", "1.9 pop"), [{}]), 0);
    expect(pixels(film, 0)).not.toEqual(empty);
    expect(pixels(film, 0).length).toBeGreaterThan(empty.length);
  });
  test("the same moment is always the same picture", () => {
    const late = pixels(film, 4000);
    pixels(film, 100);
    expect(pixels(film, 4000)).toEqual(late);
  });
  test("each step begins as its cue is said", () => {
    const cued = {
      ...film,
      content: {
        ...film.content,
        steps: [
          { say: "A ball", cue: "a ball" },
          { say: "It jumps", cue: "it jumps" },
          { say: "It is gone", cue: "it is" },
        ],
      },
    };
    const spoken = "a ball it jumps and then it is gone"
      .split(" ")
      .map((text, i) => ({ text, startMs: 300 + i * 500, endMs: 700 + i * 500 }));
    const { spec, missedCues } = timeToNarration(cued, spoken, 6000);
    expect(missedCues).toEqual([]);
    expect(endsOfSteps(spec, 6000)).toEqual([1300 - 380, 3300 - 380, 5740]);
  });
  test("the camera goes close where something happens, never stays, and never cuts through a label", () => {
    const small =
      '<circle cx="200" cy="700" r="90" fill="ink" in="2 pop"/><circle cx="800" cy="700" r="9" in="3 pop"/>';
    const shots = (scene: string) =>
      shotsOf(specOf(scene, steps).content as never, [0, 3800, 5000, 6000]);
    const [first, cut, second, third] = shots(BALL + small);
    expect(first).toMatchObject({ at: 0, zoom: 1 });
    expect(cut).toMatchObject({ at: 1900, zoom: 1.3, isCut: true });
    expect(second).toMatchObject({ at: 3800, zoom: 1 });
    expect(third!.zoom).toBeGreaterThan(1.5);
    expect(third!.x).toBeGreaterThan(600);
    const label = '<text x="500" y="900" size="60">a long label</text>';
    for (const { zoom } of shots(BALL + small + label)) expect(zoom).toBeLessThan(1.5);
  });

  test("things burst, change into each other, ride along, and act", () => {
    const plain = '<circle id="a" cx="300" cy="500" r="200" fill="accent" loop="float"/>';
    const other = '<rect id="b" x="600" y="400" width="300" height="300" fill="ink"/>';
    const two = [{ say: "One" }, { say: "Two" }];
    const at = (scene: string, ms: number) => pixels(specOf(scene, two), ms);
    const still = plain + other + BALL.replace("1 pop", "2.9 pop");
    for (const how of ["burst", "swim", "fly", "dive"]) {
      const gone = plain.replace("/>", ` out="2 ${how}"/>`);
      expect(at(still.replace(plain, gone), 3300)).not.toEqual(at(still, 3300));
    }
    for (const act of ACTS) {
      const acts = plain.replace("/>", ` act="2 ${act}"/>`);
      expect(at(still.replace(plain, acts), 3150)).not.toEqual(at(still, 3150));
    }
    const becomes = still.replace(plain, plain.replace("/>", ' into="2 b"/>'));
    // What it becomes is not there before.
    expect(at(becomes, 1500)).not.toEqual(at(still, 1500));
    expect(problemsOf(plain.replace("/>", ' into="1 z"/>'))).toMatch(/id of what it becomes/);
    expect(problemsOf(plain.replace("/>", ' follow="z"/>'))).toMatch(/nothing has that id/);
    // The same thing in another state stands in the same place, and never twice.
    const wakes = (more: string) =>
      `<figure name="sleeper" x="50" y="300" width="900"${more}/>${other}${BALL.replace("1 pop", "2.9 pop")}`;
    expect(at(wakes(' then="2 sleeper-awake"'), 2000)).toEqual(at(wakes(""), 2000));
    expect(at(wakes(' then="2 sleeper-awake"'), 3500)).toEqual(
      at(wakes("").replace("sleeper", "sleeper-awake"), 3500),
    );
    expect(problemsOf(wakes(' then="2 ghost"'))).toMatch(/there is no figure "ghost"/);
    // Two that follow each other do not hang.
    const round = `${plain.replace("/>", ' follow="b"/>')}${other.replace("/>", ' follow="a"/>')}`;
    expect(problemsOf(round)).toBe("");
    at(`${round}${BALL.replace("1 pop", "2 pop")}`, 3000);
  });
});

test.each(FIGURE_NAMES)("the figure %s is drawn, and in another colour", (name) => {
  const of = (more = "") =>
    pixels(specOf(`<figure name="${name}" x="100" y="100" width="800" loop="float"${more}/>`), 900);
  expect(of()).not.toEqual(pixels(specOf(BALL), 900));
  expect(of(' flip="true"')).not.toEqual(of());
  expect(of(' fill="#00ff88"')).not.toEqual(of());
});
