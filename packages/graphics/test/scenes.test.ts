import { expect, test } from "vitest";
import { contrast } from "../src/color.ts";
import { drawGraphic, lintGraphic, TEMPLATES, THEMES, textsIn } from "../src/index.ts";
import {
  CAST,
  faceAt,
  lineOn,
  NAMES,
  type Pose,
  SKIN,
  talking,
  talkingPose,
} from "../src/people.ts";
import { landOf } from "../src/scenery.ts";
import type { Speech, Stage } from "../src/stage.ts";
import { paletteFor } from "../src/theme.ts";
import { THING_NAMES } from "../src/things.ts";
import { context, SHAPES } from "./templates.ts";

test("a figure on its way between two stops has no name beside it", () => {
  const cases = [["travel", "down", "stops"]] as const;
  for (const [template, variant, list] of cases)
    for (const beats of [undefined, [900, 1500, 5000]]) {
      const content = TEMPLATES[template]!.example as Record<string, unknown>;
      const stops = content[list] as { label: string; value: number }[];
      const spec = { template, variant, theme: "riso", seed: 1, content, beats };
      const rests = new Map<string, number>();
      const { ctx } = context(960, 540);
      for (let localMs = 0; localMs < 6500; localMs += 50) {
        const frame = { localMs, durationMs: 7000, width: 960, height: 540 };
        const texts = textsIn(ctx, spec, frame).filter((r) => r.opacity > 0.1);
        // The words under the figure are drawn after it.
        const at = texts.findIndex((r) => r.role === "hero");
        const name = texts[at + 1]?.text;
        if (at < 0 || !name) continue;
        const { value } = stops.find((stop) => stop.label === name)!;
        expect(texts[at]!.text, `${template} at ${localMs}`).toBe(`$${value.toLocaleString("en")}`);
        rests.set(name, (rests.get(name) ?? 0) + 50);
      }
      // Every one of them rests with its name for a while.
      expect([...rests.keys()]).toEqual(stops.map((stop) => stop.label));
      expect(Math.min(...rests.values())).toBeGreaterThanOrEqual(100);
    }
});

test("a mouth follows the sound, and only while its line is said", () => {
  const at = (realMs: number, speech?: Speech) =>
    talking({ realMs, speech } as Stage, 1000, 3000, "Ten words");
  const speech = { loudness: [0, 0.1, 0.6, 0], stepMs: 500 };
  expect(at(900, speech)).toBeUndefined();
  expect(at(1200, speech)).toBeGreaterThan(at(1700, speech)!);
  expect(at(3100, speech)).toBeUndefined();
  // The sound decides how long, however short the text is.
  const long = { loudness: Array(6).fill(0.5), stepMs: 500 };
  expect(at(2900, long)).toBeGreaterThan(0);
  expect(at(2900)).toBeUndefined();
  // Without the loudness it rests between words, and without any sound it murmurs.
  const words = { words: [{ startMs: 1000, endMs: 1300 }] };
  expect(at(1100, words)).toBeGreaterThan(0);
  expect(at(1500, words)).toBe(0);
  expect(new Set([1100, 1300, 1500, 1700].map((ms) => at(ms))).size).toBeGreaterThan(2);
});

test("who talks keeps their head in place and their clothes on", () => {
  const pullover: Pose[] = ["rest", "arms", "explain", "point"];
  for (const name of NAMES)
    for (const turn of [0, 1]) {
      const { idle } = CAST[name];
      const pose = talkingPose(name, turn);
      if (pose !== idle) expect([idle, pose].every((each) => pullover.includes(each))).toBe(true);
      expect(faceAt({ pose, from: idle }, 0, 0, 900)).toEqual(faceAt({ pose: idle }, 0, 0, 900));
    }
});

test("someone wears the same in every scene, wherever they stand", () => {
  // The middle of the chest, next to the folds of the pullover.
  const chest = (people: string[], at: number, place: string, ground: string) => {
    const { canvas, ctx } = context(960, 540);
    const lines = [{ by: 0, text: "Hello there." }];
    const content = { people: people.map((look) => ({ look })), place, lines };
    const spec = { template: "dialogue", variant: "think", theme: "storybook", seed: 1, content };
    const frame = { localMs: 3000, durationMs: 4000, width: 960, height: 540 };
    drawGraphic(ctx, { ...spec, ground: ground as "base" }, frame);
    const seen = new Map<string, number>();
    const { data } = canvas.getContext("2d").getImageData(at - 40, 330, 80, 60);
    for (let i = 0; i < data.length; i += 4) {
      const key = data.slice(i, i + 3).join();
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return [...seen].sort((a, b) => b[1] - a[1])[0]![0];
  };
  const left = chest(["maya", "leo"], 200, "room", "alt");
  expect(chest(["leo", "maya"], 760, "room", "alt")).toBe(left);
  expect(chest(["maya", "leo"], 200, "city", "base")).toBe(left);
  expect(chest(["leo", "maya"], 200, "room", "alt")).not.toBe(left);
});

test("lines show on every skin in every theme and ground", () => {
  for (const [id, theme] of Object.entries(THEMES))
    for (const ground of ["base", "alt", "accent"] as const) {
      const { dark } = landOf({ theme, colors: paletteFor(theme, ground) } as Stage, "meadow");
      for (const [i, skin] of SKIN.entries())
        expect(contrast(lineOn(i, dark), skin), `${id} ${ground} ${skin}`).toBeGreaterThan(2);
    }
});

test("nobody talks before their word is heard", () => {
  const mouthsAt = (localMs: number, speech?: Speech) => {
    const { canvas, ctx } = context(960, 540);
    const content = { people: [{ look: "maya" }], lines: [{ text: "One." }, { text: "Two." }] };
    const spec = { template: "dialogue", variant: "talk", theme: "signal", seed: 1, content };
    const frame = { localMs, durationMs: 12_000, width: 960, height: 540 };
    drawGraphic(ctx, { ...spec, speech, beats: [5000, 9000] }, frame);
    return Buffer.from(canvas.data());
  };
  // A sound that is there all the time must change nothing before the line starts, and something after.
  const sound = { loudness: Array(120).fill(0.9), stepMs: 100 };
  expect(mouthsAt(2000).equals(mouthsAt(2000, sound))).toBe(true);
  expect(mouthsAt(7000).equals(mouthsAt(7000, sound))).toBe(false);
});

const journey = (content: object, look: object = {}) => ({
  template: "travel",
  variant: "down",
  theme: "signal",
  seed: 1,
  content: { title: "A long way", thing: "ball", ...content },
  ...look,
});
const names = [
  "Wolverhampton West",
  "Llanfairpwllgwyn",
  "Newcastle on Tyne",
  "Kuala Lumpur East",
  "Bandar Sri Begawan",
];
const savings = {
  prefix: "$",
  stops: [100, 1006, 4690, 17300, 47200].map((value, i) => ({ label: `${i * 20} years`, value })),
};
const billions = (stop: { label: string; value: number }) => ({ ...stop, value: stop.value * 1e9 });

test("water is level, whatever moves over it", () => {
  const { canvas, ctx } = context(480, 270);
  const frames = ["up", "along"].map((variant) => {
    const content = { place: "sea", stops: names.map((label) => ({ label })) };
    const frame = { localMs: 4000, durationMs: 7000, width: 480, height: 270 };
    drawGraphic(ctx, journey(content, { variant }), frame);
    return Buffer.from(canvas.data());
  });
  expect(frames[0]!.equals(frames[1]!)).toBe(true);
});

test("the signs of a journey never cover each other, and the latest one shows", () => {
  const bad: string[] = [];
  for (const thing of THING_NAMES)
    for (const variant of ["down", "up", "along"])
      for (const content of [
        savings,
        { ...savings, stops: savings.stops.slice(1) },
        { stops: names.map((label) => ({ label })) },
        { stops: names.slice(2).map((label) => ({ label })) },
      ])
        for (const [i, [width, height]] of [...SHAPES, ...SHAPES].entries()) {
          const captions = i >= SHAPES.length;
          const spec = journey({ thing, ...content }, { variant });
          const where = `${thing} ${variant} ${width}x${height}${captions ? " with captions" : ""}`;
          const said = lintGraphic(spec, { width, height, captions });
          if (said.length) bad.push(`${where} ${said}`);
          const frame = { localMs: 6400, durationMs: 7000, width, height, captions };
          const signs = textsIn(context(width, height).ctx, spec, frame).filter(
            (r) => r.role === "label" && !r.prop,
          );
          const shown = signs.map((r) => r.text);
          if (!shown.includes(content.stops.at(-2)!.label))
            bad.push(`${where} hides the latest of ${content.stops.length}`);
        }
  expect(bad).toEqual([]);
}, 60_000);

test("a sign stays at its place while the camera moves", () => {
  for (const [width, height] of SHAPES) {
    const { ctx } = context(width, height);
    const before = new Map<string, { x: number; y: number }>();
    for (let localMs = 0; localMs < 6400; localMs += 33) {
      const frame = { localMs, durationMs: 7000, width, height };
      const spec = journey({ stops: names.map((label) => ({ label })) });
      for (const { role, text, prop, ink } of textsIn(ctx, spec, frame)) {
        if (role !== "label" || prop) continue;
        const old = before.get(text);
        if (old) {
          const far = Math.hypot(ink.x - old.x, ink.y - old.y);
          expect(far, `${text} ${width}x${height} at ${localMs}`).toBeLessThan(width * 0.025);
        }
        before.set(text, ink);
      }
    }
    expect(before.size).toBeGreaterThan(2);
  }
});

test("a figure keeps its size while it counts, and has no stray digits", () => {
  const growth = [0, 0.02, 1, 40].map((value, i) => ({ label: `Year ${i}`, value }));
  for (const content of [savings, { stops: growth }, { stops: growth.map(billions) }])
    for (const [width, height] of SHAPES) {
      const { ctx } = context(width, height);
      const sizes = new Set<number>();
      for (let localMs = 300; localMs < 6400; localMs += 33) {
        const frame = { localMs, durationMs: 7000, width, height };
        for (const { role, text, size } of textsIn(ctx, journey(content), frame)) {
          if (role !== "hero") continue;
          sizes.add(size);
          expect(text.length, text).toBeLessThan(9);
        }
      }
      expect(sizes.size).toBe(1);
    }
});

test("figures with tails do not touch the name under them", () => {
  const { canvas, ctx } = context(1920, 1080);
  const stops = [
    { label: "Now", value: 1 },
    { label: "Later", value: 79543 },
  ];
  const spec = journey({ stops }, { theme: "herbarium" });
  const frame = { localMs: 6000, durationMs: 7000, width: 1920, height: 1080 };
  const name = textsIn(ctx, spec, frame).find((r) => r.text === "Later")!;
  drawGraphic(ctx, spec, frame);
  const { x, y, w, h } = name.ink;
  const { data } = canvas.getContext("2d").getImageData(x, y, w, h);
  const red = data.filter((value, i) => i % 4 === 0 && value - data[i + 1]! > 90).length;
  expect(red).toBe(0);
});
