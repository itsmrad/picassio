import { describe, expect, test } from "vitest";
import {
  describeTemplates,
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  TEMPLATES,
  THEMES,
  Theme,
  timeToNarration,
} from "../src/index.ts";

const themes = Object.keys(THEMES);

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
    [{ ...good, template: "tittle" }, /template: "tittle" does not exist. Use one of: hook/],
    [{ ...good, theme: "neon" }, /theme: "neon" does not exist. Use one of: newsprint/],
    [{ ...good, variant: "x" }, /variant: "x" does not exist/],
    [
      { ...good, content: { title: "a".repeat(80) } },
      /content.title: use at most 60 characters, this has 80/,
    ],
    [{ ...good, content: { title: "Hi", color: "red" } }, /content: remove "color"/],
    [
      {
        ...good,
        template: "end",
        content: { title: "Bye", icon: "rockets" },
      },
      /content.icon: there is no icon called "rockets". Close to it: rocket/,
    ],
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
