import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { describe, expect, test } from "vitest";
import { picture, SAMPLES } from "../scripts/samples.ts";
import { registerGraphicFonts } from "../src/fonts.node.ts";
import {
  describeTemplates,
  drawGraphic,
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  TEMPLATES,
  THEMES,
  Theme,
  textsIn,
  timeToNarration,
} from "../src/index.ts";
import { anyContent } from "./content.ts";

registerGraphicFonts(GlobalFonts);

// A quarter of full size: the layout is the same and the tests are quick.
const SHAPES = [
  [480, 270],
  [270, 480],
  [270, 270],
] as const;
const themes = Object.keys(THEMES);
const context = (width: number, height: number) => {
  const canvas = createCanvas(width, height);
  return { canvas, ctx: canvas.getContext("2d") as unknown as CanvasRenderingContext2D };
};

/** The first content from `seed` on that also passes the checks between fields. */
function valid(template: string, variant: string, seed: number): GraphicSpec {
  for (let i = 0; i < 400; i++) {
    const parsed = parseGraphic({
      template,
      variant,
      theme: themes[seed % themes.length],
      content: anyContent(template, seed * 1000 + i),
      ground: (["base", "alt", "accent", "none"] as const)[seed % 4],
      seed,
    });
    if (parsed.ok) return parsed.spec;
  }
  throw new Error(`no valid content found for ${template}`);
}

describe.each(Object.keys(TEMPLATES))("%s", (id) => {
  const variants = Object.keys(TEMPLATES[id]!.variants);

  test("any valid content draws, and its text stays inside the frame", () => {
    for (const variant of variants)
      for (let seed = 0; seed < 12; seed++) {
        const spec = valid(id, variant, seed);
        for (const [width, height] of SHAPES) {
          const { ctx } = context(width, height);
          for (const localMs of [0, 700, 2600, 5999]) {
            const texts = textsIn(ctx, spec, {
              localMs,
              durationMs: 6000,
              width,
              height,
              image: picture,
            });
            for (const { ink, text, size } of texts) {
              const where = `${id}/${variant} seed ${seed} ${width}x${height} at ${localMs}: "${text}"`;
              expect(Number.isFinite(size) && size > 0, where).toBe(true);
              expect(ink.x, where).toBeGreaterThanOrEqual(-1);
              expect(ink.y, where).toBeGreaterThanOrEqual(-1);
              expect(ink.x + ink.w, where).toBeLessThanOrEqual(width + 1);
              expect(ink.y + ink.h, where).toBeLessThanOrEqual(height + 1);
            }
          }
        }
      }
  });

  test("a frame depends only on its arguments", () => {
    const { canvas, ctx } = context(480, 270);
    const options = { localMs: 1700, durationMs: 6000, width: 480, height: 270, image: picture };
    const spec = { ...valid(id, variants[0]!, 3), ground: "base" as const };
    drawGraphic(ctx, spec, options);
    const first = Buffer.from(canvas.data());
    drawGraphic(ctx, spec, { ...options, localMs: 5000 });
    drawGraphic(ctx, structuredClone(spec), options);
    expect(first.equals(Buffer.from(canvas.data()))).toBe(true);
  });

  test("lint has nothing to say about the sample in any look and shape", () => {
    expect(SAMPLES[id]?.length).toBeGreaterThan(0);
    for (const sample of SAMPLES[id]!)
      for (const variant of sample.variant ? [sample.variant] : variants)
        for (const theme of themes)
          for (const [width, height] of SHAPES) {
            const spec = { template: id, variant, theme, seed: 1, ...sample };
            const parsed = parseGraphic(spec);
            if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
            const problems = lintGraphic(parsed.spec, { width, height });
            expect(problems, `${variant} ${theme} ${width}x${height}`).toEqual([]);
          }
  });
});

describe("parseGraphic", () => {
  const good = { template: "title", theme: "riso", content: { title: "Hello" } };

  test("accepts a theme name or a whole theme", () => {
    expect(parseGraphic(good).ok).toBe(true);
    const theme = {
      name: "mine",
      colors: { base: { bg: "#101010", ink: "#fafafa", accent: "#00ff88" } },
      fonts: { display: { family: "Besley" }, text: { family: "Karla" } },
    };
    expect(parseGraphic({ ...good, theme }).ok).toBe(true);
  });

  test.each([
    [{ ...good, template: "tittle" }, /template: "tittle" does not exist. Use one of: title/],
    [{ ...good, theme: "neon" }, /theme: "neon" does not exist. Use one of: newsprint/],
    [{ ...good, variant: "x" }, /variant: "x" does not exist/],
    [
      { ...good, content: { title: "a".repeat(80) } },
      /content.title: use at most 60 characters, this has 80/,
    ],
    [{ ...good, content: { title: "Hi", color: "red" } }, /content: remove "color"/],
    ["nonsense", /graphic: /],
    [{ ...good, template: "constructor" }, /does not exist/],
  ])("explains what is wrong %#", (value, message) => {
    const parsed = parseGraphic(value);
    expect(parsed.ok ? "" : parsed.problems.join("\n")).toMatch(message);
  });
});

describe("lintGraphic", () => {
  const size = { width: 1920, height: 1080 };
  const spec = (more: Partial<GraphicSpec>): GraphicSpec => ({
    template: "title",
    theme: "newsprint",
    content: { title: "Hello there" },
    ...more,
  });

  test("notices text that goes by too fast", () => {
    const content = {
      title: "One two three four five six seven eight",
      subtitle: "nine ten eleven twelve thirteen fourteen fifteen",
    };
    expect(lintGraphic(spec({ content }), { ...size, durationMs: 2000 }).join()).toMatch(
      /too fast/,
    );
  });

  test("notices beats that do not match the items", () => {
    const content = { heading: "Three", items: [{ text: "a" }, { text: "b" }, { text: "c" }] };
    expect(
      lintGraphic(spec({ template: "list", content, beats: [500, 900] }), size).join(),
    ).toMatch(/has 3 items here, but beats has 2/);
  });

  test("names the field that is too long", () => {
    const content = {
      heading: "Points",
      items: Array.from({ length: 5 }, () => ({ text: "W".repeat(60) })),
    };
    expect(
      lintGraphic(spec({ template: "list", content }), { width: 1080, height: 1080 }).join(),
    ).toMatch(/content\.items\.0\.text: too long/);
  });
});

test("a theme with colours that clash still gives readable text", () => {
  const theme = Theme.parse({
    name: "clash",
    colors: { base: { bg: "#888888", ink: "#999999", accent: "#8a8a8a" } },
    fonts: { display: { family: "Besley" }, text: { family: "Karla" } },
  });
  const content = { value: 12, label: "of something", context: "and more" };
  expect(
    lintGraphic({ template: "number", theme, content }, { width: 1080, height: 1920 }),
  ).toEqual([]);
});

test("items appear when the narrator says their cue", () => {
  const spec: GraphicSpec = {
    template: "list",
    theme: "riso",
    content: {
      heading: "Pets",
      items: [
        { text: "Cat", cue: "the cat" },
        { text: "Fish", cue: "a whale" },
        { text: "Dog", cue: "Dogs!" },
      ],
    },
  };
  const spoken = "The cat sleeps while the dogs run"
    .split(" ")
    .map((text, i) => ({ text, startMs: i * 500, endMs: i * 500 + 400 }));
  const timed = timeToNarration(spec, spoken, 5000);
  expect(timed.spec.beats).toEqual([0, 1250, 2500]);
  expect(timed.missedCues).toEqual(["a whale"]);
});

test("the catalogue names every template and theme, and stays short", () => {
  const catalogue = describeTemplates();
  for (const name of [...Object.keys(TEMPLATES), ...themes]) expect(catalogue).toContain(name);
  expect(catalogue.length / Object.keys(TEMPLATES).length).toBeLessThan(900);
});
