import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import { describe, expect, test } from "vitest";
import { picture, SAMPLES } from "../scripts/samples.ts";
import {
  describeTemplates,
  drawGraphic,
  type GraphicSpec,
  isOpaque,
  lintGraphic,
  parseGraphic,
  TEMPLATES,
  THEMES,
  Theme,
  textsIn,
  timeToNarration,
} from "../src/index.ts";
import { anyContent } from "./content.ts";

registerFonts();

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

  test("no part of the frame is see-through unless its ground is", () => {
    const glass = createCanvas(16, 16) as unknown as CanvasImageSource;
    const image = () => ({ source: glass, width: 16, height: 16 });
    for (const variant of variants)
      for (const [width, height] of SHAPES) {
        const { canvas, ctx } = context(width, height);
        const spec = { ...valid(id, variant, 5), ground: "alt" as const };
        expect(isOpaque(spec)).toBe(true);
        expect(isOpaque({ ...spec, ground: "none" })).toBe(false);
        for (const localMs of [0, 900, 5900, 6000]) {
          ctx.clearRect(0, 0, width, height);
          drawGraphic(ctx, spec, { localMs, durationMs: 6000, width, height, image });
          const clear = canvas.data().filter((value, i) => i % 4 === 3 && value < 255).length;
          expect(clear, `${variant} ${width}x${height} at ${localMs}`).toBe(0);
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
    [{ ...good, content: { title: "*".repeat(100_000) } }, /this has 100000/],
    [{ ...good, content: { title: "***" } }, /content.title: write at least one letter/],
    [{ ...good, content: { title: "東京" } }, /content.title: write at least one letter/],
    [
      { ...good, template: "number", content: { value: 1e308, label: "a lot" } },
      /content.value: use a smaller number/,
    ],
    ["nonsense", /graphic: /],
    [{ ...good, template: "constructor" }, /does not exist/],
  ])("explains what is wrong %#", (value, message) => {
    const parsed = parseGraphic(value);
    expect(parsed.ok ? "" : parsed.problems.join("\n")).toMatch(message);
  });
});

test("problems stay short however long the input is", () => {
  const long = "x".repeat(1_000_000);
  const extra = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${i}${long}`, 1]));
  const wrong = [
    { template: long, theme: long, content: {} },
    { template: "title", variant: long, theme: "riso", content: { title: long } },
    { template: "title", theme: { [long]: long }, content: { title: "Hi", [long]: 1 } },
    { template: "title", theme: "riso", content: { title: "Hi" }, ...extra },
  ];
  for (const value of wrong) {
    const parsed = parseGraphic(value);
    expect(parsed.ok ? "" : parsed.problems.join("\n")).toMatch(/^.{20,900}$/s);
  }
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

  test("notices items that flash past", () => {
    const content = { heading: "Three", items: [{ text: "a" }, { text: "b" }, { text: "c" }] };
    expect(
      lintGraphic(spec({ template: "list", content, beats: [500, 1500, 1540] }), size).join(),
    ).toMatch(/items 2 and 3 arrive 40 ms apart/);
  });

  test("notices a figure too long to read, which no single field holds", () => {
    const content = { value: 999_999_999.999, decimals: 3, prefix: "US$ ", label: "spent" };
    const parsed = parseGraphic({
      template: "number",
      theme: "bench",
      content: { ...content, suffix: " a household" },
    });
    if (!parsed.ok) throw new Error(parsed.problems.join());
    expect(lintGraphic(parsed.spec, { width: 1080, height: 1920 }).join()).toMatch(
      /"US\$ .+ a household": too long to read/,
    );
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

describe("drawn over a video", () => {
  test.each(["title", "number"])("%s has a solid block behind every word", (template) => {
    for (const variant of Object.keys(TEMPLATES[template]!.variants))
      for (const [width, height] of SHAPES) {
        const { content } = SAMPLES[template]![0]!;
        const spec: GraphicSpec = { template, variant, theme: "riso", content, ground: "none" };
        const options = { localMs: 2500, durationMs: 4000, width, height };
        const over = (footage: string) => {
          const { ctx } = context(width, height);
          ctx.fillStyle = footage;
          ctx.fillRect(0, 0, width, height);
          const texts = textsIn(ctx, spec, options);
          return texts.map(({ ink }) =>
            Buffer.from(ctx.getImageData(ink.x, ink.y, ink.w, ink.h).data).toString("base64"),
          );
        };
        const onBlack = over("#000000");
        expect(onBlack.length).toBeGreaterThan(2);
        expect(onBlack, `${variant} ${width}x${height}`).toEqual(over("#ffffff"));
      }
  });

  test("words stay above the captions", () => {
    for (const id of Object.keys(TEMPLATES))
      for (const variant of Object.keys(TEMPLATES[id]!.variants))
        for (const [width, height] of SHAPES) {
          const spec = { template: id, variant, theme: "riso", ...SAMPLES[id]![0]! };
          const { ctx } = context(width, height);
          const options = { localMs: 2900, durationMs: 4000, width, height, captions: true };
          for (const { ink, text } of textsIn(ctx, spec, options))
            expect(ink.y + ink.h, `${id} ${variant}: ${text}`).toBeLessThan(height * 0.772);
        }
  });
});

test("a clip keeps moving while it holds, and its words leave at the end", () => {
  const { canvas, ctx } = context(480, 270);
  const spec: GraphicSpec = { template: "title", theme: "signal", content: { title: "Hold *on*" } };
  const options = { durationMs: 6000, width: 480, height: 270 };
  const at = (localMs: number) => {
    drawGraphic(ctx, spec, { ...options, localMs });
    return Buffer.from(canvas.data());
  };
  expect(at(3000).equals(at(5000))).toBe(false);
  const shown = (localMs: number) => textsIn(ctx, spec, { ...options, localMs })[0]!.opacity;
  expect([shown(5700), shown(6000)]).toEqual([1, 0]);
});

test("a tiny figure is not shown as zero", () => {
  const { ctx } = context(480, 270);
  const last = (value: number) =>
    textsIn(
      ctx,
      { template: "number", theme: "riso", content: { value, label: "of a metre" } },
      { localMs: 3000, durationMs: 4000, width: 480, height: 270 },
    ).map(({ text }) => text);
  expect(last(1e-9)).toContain("0.000000001");
  expect(last(0.0042)).toContain("0.0042");
  expect(last(-0.004)).toContain("-0.004");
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
