import { describe, expect, test } from "vitest";
import { writer } from "../src/data.ts";
import { type GraphicSpec, lintGraphic, parseGraphic, TEMPLATES, textsIn } from "../src/index.ts";
import { context, SHAPES } from "./templates.ts";

const spec = (
  template: string,
  variant: string,
  content: Record<string, unknown>,
  more: Partial<GraphicSpec> = {},
): GraphicSpec => ({ template, variant, theme: "signal", content, ...more });
const textsOf = (
  graphic: GraphicSpec,
  localMs: number,
  [width, height]: readonly [number, number] = SHAPES[0],
  durationMs = 6000,
) =>
  textsIn(context(width, height).ctx, graphic, { localMs, durationMs, width, height }).map((r) => ({
    ...r,
    middle: r.ink.x + r.ink.w / 2,
  }));

test("a figure is explained first, and its label comes with it, not before", () => {
  const content = {
    value: 18000,
    prefix: "$",
    label: "or more, a year",
    context: "7% of $262,000",
  };
  for (const ground of ["base", "none"] as const) {
    const late = spec("number", "figure", content, { beats: [7000], ground });
    const seen = (graphic: GraphicSpec, ms: number) =>
      textsOf(graphic, ms, SHAPES[0], 11_000).map((r) => r.text);
    expect(seen(late, 3000)).toEqual([content.context]);
    expect(seen(late, 6400)).toHaveLength(3);
    // It counts until its word is said, also late in the clip.
    expect(seen(late, 6000)).not.toContain("$18,000");
    expect(seen({ ...late, beats: [9000] }, 8000)).not.toContain("$18,000");
    expect(seen(late, 8000)).toEqual(expect.arrayContaining(["$18,000", content.label]));
    const { context: _, ...lone } = content;
    // Without that line the frame would be empty, so the label holds the place.
    expect(seen({ ...late, content: lone }, 3000)).toEqual([content.label]);
  }
});

describe("figures", () => {
  test.each([
    [
      [1_441_000_000, 1_425_000_000],
      ["1.44B", "1.43B"],
    ],
    [
      [1_441_000_000, 1_440_900_000],
      ["1.441B", "1.4409B"],
    ],
    [
      [0.001, 0.004],
      ["0.001", "0.004"],
    ],
    [
      [0.014, 0.03],
      ["0.014", "0.030"],
    ],
    [
      [12.341, 12.344],
      ["12.341", "12.344"],
    ],
    [
      [-50, 80],
      ["-$50", "$80"],
    ],
    [
      [1e15, 2],
      ["$1000T", "$2"],
    ],
  ])("%j read as %j", (values, texts) => {
    const money = texts.some((text) => text.includes("$"));
    expect(values.map(writer(money ? { prefix: "$" } : {}, values))).toEqual(texts);
  });

  test("values that differ never read the same", () => {
    for (let i = 0; i < 400; i++) {
      const size = 10 ** ((i % 25) - 9);
      const values = [size, size * (1 + 0.5 ** (i % 20)), size * 3, 0];
      const texts = values.map(writer({}, values));
      expect(new Set(texts).size, `${values}`).toBe(new Set(values).size);
    }
  });
});

const parts = (...values: number[]) => values.map((value, i) => ({ label: `Part ${i}`, value }));

test("every chart shows its true values at the end, however the narrator times it", () => {
  const wanted = ["69%", "18%", "13%"];
  const charts = [
    ...["ring", "block"].map((v) =>
      spec("share", v, { title: "A", parts: parts(69, 18, 13), suffix: "%" }),
    ),
    ...["columns", "rows"].map((v) =>
      spec("bars", v, { title: "A", bars: parts(69, 18, 13), suffix: "%" }),
    ),
  ];
  for (const chart of charts)
    for (const beats of [undefined, [200, 400, 600], [500, 3000, 5900]])
      for (const localMs of [5740, 5900, 6000]) {
        const texts = textsOf({ ...chart, beats }, localMs).map((r) => r.text);
        const figures = texts.filter((text) => text.endsWith("%"));
        expect(new Set(figures), `${chart.variant} ${beats} ${localMs}`).toEqual(new Set(wanted));
      }
});

test("percentages are parts of 100", () => {
  const parse = (suffix: string, ...values: number[]) =>
    parseGraphic({
      template: "share",
      theme: "riso",
      content: { title: "A", parts: parts(...values), suffix },
    });
  expect(parse("%", 80, 40)).toMatchObject({
    problems: [expect.stringMatching(/content.parts: the values add up to more than 100 percent/)],
  });
  expect(parse("%", 33.4, 33.4, 33.4).ok).toBe(true);
  expect(parse(" km", 80, 40).ok).toBe(true);

  const paid = [
    { label: "Paid in", value: 12_000 },
    { label: "Total", value: 17_300 },
  ];
  expect(
    parseGraphic({ template: "share", theme: "riso", content: { title: "A", parts: paid } }),
  ).toMatchObject({ problems: [expect.stringMatching(/parts.1.label: is the total, not a part/)] });

  // Straight up from the bottom of a ring that is 45% full, there is nothing.
  const { ctx } = context(480, 270);
  const content = { title: "A", parts: parts(33, 12), suffix: "%" };
  const arcs: number[][] = [];
  const arc = ctx.arc.bind(ctx);
  ctx.arc = (...args) => {
    arcs.push(args as number[]);
    arc(...args);
  };
  textsIn(ctx, spec("share", "ring", content), {
    localMs: 5000,
    durationMs: 6000,
    width: 480,
    height: 270,
  });
  const end = Math.max(...arcs.slice(1).map((args) => args[4]!));
  expect(end).toBeCloseTo(-Math.PI / 2 + 0.45 * Math.PI * 2, 1);
});

test("the figure in a ring counts up once and never falls back", () => {
  const chart = { ...spec("share", "ring", { title: "A", parts: parts(70, 30), suffix: "%" }) };
  for (const beats of [undefined, [3000, 5000]]) {
    const inside = Array.from({ length: 90 }, (_, i) => {
      const { ctx } = context(480, 270);
      const options = { localMs: i * 100, durationMs: 9000, width: 480, height: 270 };
      const texts = textsIn(ctx, { ...chart, beats }, options);
      return Number.parseFloat(texts.find((r) => r.role === "hero")?.text ?? "0");
    });
    const settled = inside.indexOf(70);
    expect(settled).toBeGreaterThan(0);
    // Later it shows the second part, and then the first again: whole figures only.
    const second = inside.findIndex((n, i) => i > settled && n === 30);
    expect(new Set(inside.slice(second))).toEqual(new Set([30, 70]));
  }
});

test("a hundred dots are full only at 100%", () => {
  const sizes = (value: number) => {
    const { ctx } = context(480, 270);
    const seen: number[] = [];
    const arc = ctx.arc.bind(ctx);
    ctx.arc = (x, y, radius, from, to) => {
      seen.push(Math.round(radius * 100));
      arc(x, y, radius, from, to);
    };
    const dots = spec("number", "dots", { value, suffix: "%", label: "done" });
    textsIn(ctx, dots, { localMs: 4900, durationMs: 6000, width: 480, height: 270 });
    const grid = seen.filter((size) => size === Math.max(...seen));
    return { filled: grid.length, all: seen.length };
  };
  expect(sizes(100).filled).toBe(100);
  expect(sizes(99.6).filled).toBe(99);
  expect(sizes(0.2).filled).toBe(1);
  expect(sizes(150).all).toBeLessThan(100);
});

describe("line chart", () => {
  const points = (...all: [string, number][]) => all.map(([x, y]) => ({ x, y }));

  test("spaces points by value when every x is a number", () => {
    const at = (all: [string, number][], x: string) =>
      textsOf(spec("trend", "line", { title: "A", points: points(...all) }), 5000).find(
        (r) => r.text === x,
      )!.middle;
    const years: [string, number][] = [
      ["1900", 5],
      ["1975", 6],
      ["2000", 7],
    ];
    const share = (at(years, "1975") - at(years, "1900")) / (at(years, "2000") - at(years, "1900"));
    expect(share).toBeCloseTo(0.75, 1);
    const words: [string, number][] = [
      ["May", 5],
      ["June", 6],
      ["July", 7],
    ];
    expect(
      (at(words, "June") - at(words, "May")) / (at(words, "July") - at(words, "May")),
    ).toBeCloseTo(0.5, 1);
  });

  test("refuses numbers that go back", () => {
    const content = { title: "A", points: points(["12", 1], ["1", 2]) };
    expect(parseGraphic({ template: "trend", theme: "riso", content })).toMatchObject({
      problems: [expect.stringMatching(/content.points: the numbers along the bottom must grow/)],
    });
  });

  test("a second line needs two points", () => {
    const parse = (...y2: (number | undefined)[]) =>
      parseGraphic({
        template: "trend",
        theme: "riso",
        content: { title: "A", points: y2.map((second, i) => ({ x: `${i}`, y: i, y2: second })) },
      });
    expect(parse(undefined, 4, undefined)).toMatchObject({
      problems: [expect.stringMatching(/only one point has a second value/)],
    });
    expect(parse(3, 4, undefined).ok).toBe(true);
    expect(parse(undefined, undefined).ok).toBe(true);
  });

  test("fills from zero, also when values are below it", () => {
    const { ctx } = context(480, 270);
    const content = { title: "A", points: points(["a", -40], ["b", -65], ["c", 80]) };
    const zero = textsOf(spec("trend", "area", content), 5000).find((r) => r.text === "0")!.ink;
    const filled: number[][] = [];
    let path: number[] = [];
    const { beginPath, lineTo, fill } = ctx;
    ctx.beginPath = () => {
      path = [];
      beginPath.call(ctx);
    };
    ctx.lineTo = (x, y) => {
      path.push(y);
      lineTo.call(ctx, x, y);
    };
    ctx.fill = (...args: []) => {
      if (path.length > 4) filled.push(path);
      fill.apply(ctx, args as unknown as [Path2D]);
    };
    textsIn(ctx, spec("trend", "area", content), {
      localMs: 5000,
      durationMs: 6000,
      width: 480,
      height: 270,
    });
    expect(filled.some((ys) => Math.abs(ys.at(-1)! - (zero.y + zero.h / 2)) < 3)).toBe(true);
  });

  test("the last value keeps its size, whatever its length", () => {
    const content = { title: "A", points: points(["a", 990e6], ["b", 8120e6]), suffix: " people" };
    for (const shape of SHAPES) {
      const last = textsOf(spec("trend", "line", content), 5000, shape).find(
        (r) => r.text === "8.12B people",
      )!;
      expect((last.size * 1080) / Math.min(...shape)).toBeGreaterThan(34);
    }
  });
});

describe("map", () => {
  const place = (label: string, lat: number, lon: number) => ({ label, at: { lat, lon } });

  test("goes the short way round the world", () => {
    const places = [place("Tokyo", 35.7, 139.7), place("Los Angeles", 34, -118.2)];
    for (const shape of SHAPES) {
      const texts = textsOf(spec("map", "region", { places, route: true }), 5000, shape);
      const x = (label: string) => texts.find((r) => r.text === label)!.middle;
      expect(x("Tokyo")).toBeLessThan(x("Los Angeles"));
    }
  });

  test("labels of close places do not cover each other", () => {
    const places = [
      place("Brussels", 50.85, 4.35),
      place("Antwerp", 51.22, 4.4),
      place("Ghent", 51.05, 3.72),
      place("Bruges", 51.21, 3.22),
      place("New York", 40.7, -74),
    ];
    for (const variant of ["region", "follow"])
      for (const [width, height] of SHAPES) {
        const graphic = spec("map", variant, { places });
        const last = textsOf(graphic, 7000, [width, height], 8000);
        expect(last.length, `${variant} ${width}x${height}`).toBeGreaterThanOrEqual(
          variant === "region" ? 5 : 1,
        );
        expect(lintGraphic(graphic, { width, height, durationMs: 8000 })).toEqual([]);
      }
  });

  test("countries that share a border get different colours", () => {
    const shades = (...names: string[]) => {
      const { ctx } = context(480, 270);
      const seen: unknown[] = [];
      const fill = ctx.fill.bind(ctx) as (rule?: CanvasFillRule) => void;
      ctx.fill = (rule?: unknown) => {
        if (rule === "evenodd") seen.push(ctx.fillStyle);
        fill(rule as CanvasFillRule);
      };
      const places = names.map((country) => ({ label: country, country }));
      const options = { localMs: 7000, durationMs: 8000, width: 480, height: 270 };
      textsIn(ctx, spec("map", "region", { places }), options);
      // The first fill is all the other land.
      return new Set(seen.slice(1)).size;
    };
    expect(shades("India", "Pakistan")).toBe(2);
    expect(shades("India", "Nepal")).toBe(2);
    expect(shades("France", "Germany", "Belgium")).toBe(3);
    expect(shades("India", "France")).toBe(1);
  });

  test("draws the borders it is asked for", () => {
    const parse = (country: string, borders?: string) =>
      parseGraphic({
        template: "map",
        theme: "riso",
        content: { places: [{ label: "Here", country }], borders },
      });
    expect(parse("India", "india").ok).toBe(true);
    expect(parse("Kosovo").ok).toBe(true);
    expect(parse("Kosovo", "india")).toMatchObject({
      problems: [expect.stringMatching(/not drawn on its own with these borders/)],
    });
    expect(TEMPLATES.map!.useFor).toMatch(/disputed/);
  });
});
