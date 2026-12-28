import { describe, expect, test } from "vitest";
import { SAMPLES } from "../scripts/samples.ts";
import { contrast } from "../src/color.ts";
import {
  describeTemplates,
  drawGraphic,
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  readGraphic,
  TEMPLATES,
  THEMES,
  Theme,
  textsIn,
  timeToNarration,
} from "../src/index.ts";
import { judge } from "../src/lint.ts";
import { context, SHAPES } from "./templates.ts";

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
    [{ ...good, content: { title: "*".repeat(100_000) } }, /this has 100000/],
    [{ ...good, content: { title: "***" } }, /content.title: write at least one letter/],
    [{ ...good, content: { title: "㐀㐁" } }, /content.title: write at least one letter/],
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

/** What a graphic writes: each text with its font and colour. */
function written(spec: unknown) {
  const parsed = parseGraphic(spec);
  if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
  const { ctx } = context(480, 270);
  const seen: { text: string; font: string; color: string }[] = [];
  const fillText = ctx.fillText.bind(ctx);
  ctx.fillText = (text, x, y) => {
    seen.push({ text, font: ctx.font, color: String(ctx.fillStyle) });
    fillText(text, x, y);
  };
  drawGraphic(ctx, parsed.spec, { width: 480, height: 270, localMs: 5500, durationMs: 6000 });
  return seen;
}

test("code in a Japanese graphic has Japanese letters", () => {
  const seen = written({
    template: "code",
    theme: "bench",
    content: { title: "ファイルを直す", lines: ["// 直海角骨令"] },
  });
  expect(seen.map((s) => s.text).join("")).toContain("直海角骨令");
  for (const { font } of seen) expect(font).not.toContain("Noto Sans SC");
});

test.each([
  ["我们今天*一起学会*剪辑视频", "一起学会"],
  ["*東京*、*大阪*で会う", "東京大阪"],
  ["Learn *this today* please", "thistoday"],
  ["今天 *Hello 世界* 你好", "Hello世界"],
  ["数量*很大", ""],
  ["The *new*-style bridge opens", "new-style"],
])("stresses the starred words of %s", (title, strong) => {
  const theme = Object.entries(THEMES).find(([, t]) => t.emphasis === "color")![0];
  const plain = written({
    template: "title",
    theme,
    content: { title: title.replaceAll("*", "") },
  });
  const seen = written({ template: "title", theme, content: { title } });
  const same = (list: typeof seen) => list.map((s) => s.text).join("");
  expect(same(seen)).toBe(same(plain));
  const colors = new Set(plain.map((s) => s.color));
  expect(same(seen.filter((s) => !colors.has(s.color)))).toBe(strong);
});

test.each([
  ["3*4 = 12", "3×4 = 12"],
  ["3 * 4 = 12", "3 × 4 = 12"],
  ["数量是5*3倍", "数量是5×3倍"],
  ["In 2024 *3 things* changed", "In 2024 3 things changed"],
])("a star between two numbers is a times sign: %s", (title, shown) => {
  const theme = Object.entries(THEMES).find(([, t]) => t.emphasis === "color")![0];
  const seen = written({ template: "title", theme, content: { title } });
  const drawn = seen.map((s) => s.text).join("");
  expect(drawn.toLowerCase()).toBe(shown.replaceAll(" ", "").toLowerCase());
});

test("problems stay short however long the input is", () => {
  const long = "x".repeat(1_000_000);
  const extra = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${i}${long}`, 1]));
  const wrong = [
    { template: long, theme: long, content: {} },
    { template: "title", variant: long, theme: "riso", content: { title: long } },
    { template: "title", theme: { [long]: long }, content: { title: "Hi", [long]: 1 } },
    { template: "title", theme: "riso", content: { title: "Hi" }, ...extra },
    { template: "end", theme: "riso", content: { title: "Bye", icon: long } },
  ];
  const started = performance.now();
  for (const value of wrong) {
    const parsed = parseGraphic(value);
    expect(parsed.ok ? "" : parsed.problems.join("\n")).toMatch(/^.{20,900}$/s);
  }
  expect(performance.now() - started).toBeLessThan(2000);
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

  test("notices code that is too small to read", () => {
    const lines = (length: number) => ({ lines: ["x".repeat(length), "", "y"] });
    const judged = (length: number) =>
      lintGraphic(spec({ template: "code", content: lines(length) }), {
        width: 1080,
        height: 1920,
      });
    expect(judged(64).join()).toMatch(/lines.0: too long to read at this size/);
    expect(judged(30)).toEqual([]);
  });

  test("asks for fewer items where a text is too short to cut", () => {
    const box = { x: 100, y: 100, w: 80, h: 30 };
    const look = { role: "label", color: "#000000", on: "#ffffff", opacity: 1 } as const;
    const small = { text: "$100", size: 20, minSize: 26, broken: false, prop: false };
    const frame = { width: 1080, height: 1080, durationMs: 6000 };
    const safe = { x: 0, y: 0, w: 1080, h: 1080 };
    const said = judge(
      [{ atMs: 3000, records: [{ ...small, ...look, box, ink: box }] }],
      {},
      { ...frame, safe },
    ).join();
    expect(said).toContain("too small to read. Use fewer items");
    expect(said).not.toContain("characters");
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

const textsOf = (spec: GraphicSpec, localMs: number, [width, height]: readonly [number, number]) =>
  textsIn(context(width, height).ctx, spec, { localMs, durationMs: 6000, width, height });

test.each([2, 3, 4, 5, 6])("the arrows of a circle of %i steps point to the next step", (count) => {
  const steps = Array.from({ length: count }, (_, i) => ({ text: `Step ${i}` }));
  const spec: GraphicSpec = {
    template: "process",
    variant: "cycle",
    theme: "signal",
    content: { steps },
  };
  for (const [width, height] of SHAPES) {
    const { ctx } = context(width, height);
    const paths: [number, number][][] = [];
    const watched = new Proxy(ctx, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        return (...args: number[]) => {
          if (key === "beginPath") paths.push([]);
          if (key === "moveTo" || key === "lineTo") paths.at(-1)?.push([args[0]!, args[1]!]);
          return value.apply(target, args);
        };
      },
      set: (target, key, value) => Reflect.set(target, key, value),
    });
    drawGraphic(watched, spec, { localMs: 5000, durationMs: 6000, width, height });
    // An arc has at least 7 points and nothing else here does. On a circle drawn clockwise, the turn from start to end is positive.
    const arcs = paths.filter((path) => path.length >= 7);
    expect(arcs.length).toBeGreaterThanOrEqual(count);
    for (const arc of arcs) {
      const [a, b, c] = [arc[0]!, arc[Math.floor(arc.length / 2)]!, arc.at(-1)!];
      const turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      expect(turn, `${width}x${height}`).toBeGreaterThan(0);
    }
  }
});

test("both sides of a comparison keep their words on their own side", () => {
  const { content } = SAMPLES.compare![0]!;
  const { left, right, rows } = content as {
    left: { name: string };
    right: { name: string };
    rows: { left: string; right: string }[];
  };
  for (const winner of ["left", "right"]) {
    const spec: GraphicSpec = {
      template: "compare",
      variant: "clash",
      theme: "signal",
      content: { ...content, winner },
    };
    const seam = 480 * (winner === "left" ? 0.56 : 0.44);
    const drawn = textsOf(spec, 5700, SHAPES[0]);
    const find = (text: string) => drawn.find((r) => r.text === text)!.ink;
    for (const text of [left.name, ...rows.map((row) => row.left)])
      expect(find(text).x + find(text).w, text).toBeLessThan(seam);
    for (const text of [right.name, ...rows.map((row) => row.right)])
      expect(find(text).x, text).toBeGreaterThan(seam);
  }
});

describe("a comparison that says nothing", () => {
  const judged = (rows: { label: string; left: string; right: string }[]) => {
    const content = { left: { name: "Small ball" }, right: { name: "Giant ball" }, rows };
    const parsed = parseGraphic({ template: "compare", theme: "storybook", content });
    // Clips that people already have must still draw.
    if (!parsed.ok) throw new Error(parsed.problems.join());
    return lintGraphic(parsed.spec, { width: 1920, height: 1080 }).join("\n");
  };

  test("is noticed when an answer repeats its name", () => {
    const size = { label: "Ball size", left: "Small", right: "Giant" };
    const weight = { label: "Weight", left: "2 kg", right: "900 kg" };
    expect(judged([size, weight])).toMatch(
      /rows.0.left: "Small" only repeats the name "Small ball"/,
    );
    expect(judged([weight])).toBe("");
  });

  test("is noticed when its one row has no figure", () => {
    expect(judged([{ label: "Speed", left: "Slow", right: "Fast" }])).toMatch(/one row without/);
  });
});

describe("names beside and above their bars", () => {
  const barsOf = (title: string, labels: string[]) => ({
    title,
    bars: labels.map((label, i) => ({ label, value: 130 - i * 45 })),
  });
  const tableOf = (left: string, right: string, labels: string[]) => ({
    left: { name: left },
    right: { name: right },
    rows: labels.map((label) => ({ label, left: "14", right: "182" })),
  });
  const years = ["2019", "2022", "iPhone"];
  const cities = ["القاهرة", "دبي", "الرياض"];

  test.each([
    ["bars", "rows", barsOf("المبيعات في ثلاث سنوات", years), years, "right"],
    ["bars", "rows", barsOf("Three cities grow very fast", cities), cities, "left"],
    ["compare", "table", tableOf("القطار السريع", "الطائرة", years), years, "right"],
    ["compare", "table", tableOf("The night train", "A short flight", cities), cities, "left"],
  ])(
    "%s/%s: they start where the frame does, in any script %#",
    (id, variant, content, names, side) => {
      for (const [width, height] of SHAPES) {
        const spec: GraphicSpec = { template: id, variant, theme: "signal", content };
        const at = { localMs: 5900, durationMs: 6000, width, height };
        const texts = textsIn(context(width, height).ctx, spec, at);
        // The buttons of phone apps stand at the right of a tall video.
        const tall = side === "left" ? 0.085 : 0.15;
        const margin = width * (width > height ? 0.055 : width < height ? tall : 0.07);
        for (const name of names) {
          const { ink } = texts.find((r) => r.text === name)!;
          const gap = side === "left" ? ink.x - margin : width - margin - ink.x - ink.w;
          expect(Math.abs(gap), `${name} in ${width}x${height}`).toBeLessThan(width * 0.03);
        }
      }
    },
  );
});

test("figures inside bars that step back can be read in every look", () => {
  const values = [70, 95, 132, 50, 120, 110];
  const bars = values.map((value) => ({ label: `No ${value}`, value, highlight: value === 132 }));
  for (const theme of themes)
    for (const ground of ["base", "alt", "accent", "none"] as const)
      for (const variant of ["columns", "rows"]) {
        const spec = { template: "bars", variant, theme, ground, content: { title: "Six", bars } };
        const at = { localMs: 5900, durationMs: 6000, width: 480, height: 270, captions: true };
        for (const { text, color, on } of textsIn(context(480, 270).ctx, spec, at))
          expect(contrast(color, on), `${theme} ${ground} ${variant}: ${text}`).toBeGreaterThan(
            4.49,
          );
      }
});

test("one long text gets small alone", () => {
  const rows = [
    { label: "Time", left: "11 hours", right: "6 hours" },
    { label: "Carbon", left: "14 kg", right: "182 kg" },
    { label: "Sleep", left: "A real bed with sheets", right: "None" },
  ];
  const content = { left: { name: "Train" }, right: { name: "Plane" }, rows };
  const at = { localMs: 5900, durationMs: 6000, width: 480, height: 270 };
  for (const variant of ["table", "clash"]) {
    const spec = { template: "compare", variant, theme: "signal", content };
    const texts = textsIn(context(480, 270).ctx, spec, at);
    const sizeOf = (text: string) => texts.find((r) => r.text === text)!.size;
    expect(sizeOf("11 hours")).toBeCloseTo(sizeOf("None"));
    expect(sizeOf("11 hours")).toBeGreaterThan(sizeOf("A real bed with sheets") * 1.3);
  }
});

test("two long texts get small alone too", () => {
  const labels = ["Tea", "Beer", "Extraordinarily", "Rice", "Internationally", "Wine", "Milk"];
  const bars = labels.map((label, i) => ({ label, value: 20 + i * 17 }));
  const content = { title: "Water in food", bars };
  const spec = { template: "bars", variant: "columns", theme: "signal", content };
  const at = { localMs: 5900, durationMs: 6000, width: 270, height: 480 };
  const texts = textsIn(context(270, 480).ctx, spec, at);
  const sizeOf = (text: string) => texts.find((r) => r.text === text)!.size;
  expect(sizeOf("Tea")).toBeGreaterThan(sizeOf("Extraordinarily") * 1.5);
});

test("an answer a little longer than the others stays on one line", () => {
  const rows = [
    { label: "Time", left: "eleven hours", right: "six hours" },
    { label: "Carbon", left: "14 kg", right: "182 kg" },
    { label: "Sleep", left: "A real bed", right: "None" },
  ];
  const content = { left: { name: "Train" }, right: { name: "Plane" }, rows };
  for (const [width, height] of SHAPES)
    for (const variant of ["table", "clash"]) {
      const spec = { template: "compare", variant, theme: "riso", content };
      const at = { localMs: 5900, durationMs: 6000, width, height };
      const texts = textsIn(context(width, height).ctx, spec, at);
      const heightOf = (text: string) => texts.find((r) => r.text === text)!.ink.h;
      const where = `${variant} ${width}x${height}`;
      expect(heightOf("eleven hours"), where).toBeLessThanOrEqual(heightOf("six hours"));
    }
});

test("many large figures are shortened where they would be too small", () => {
  const values = [810_000, 1_240_000, 655_300, 948_200, 1_105_000, 720_450, 380_900, 2_310_000];
  const bars = values.map((value, i) => ({ label: `M${i}`, value }));
  const content = { title: "Visitors a month", bars };
  const figures = [
    [1920, 1080, "810,000"],
    [1080, 1920, "810K"],
    [1080, 1080, "810K"],
  ] as const;
  for (const [width, height, figure] of figures) {
    const spec = { template: "bars", variant: "columns", theme: "riso", content };
    const at = { localMs: 5900, durationMs: 6000, width, height };
    expect(textsIn(context(width, height).ctx, spec, at).map((r) => r.text)).toContain(figure);
    expect(lintGraphic(spec, { width, height })).toEqual([]);
  }
});

test.each([
  // Shortened, they would lose their decimals: 12.3 %.
  [[12.34, 9.5, 3.25, 7.75, 11.2, 8.6, 6.05, 10.4], " percent", "12.34 percent"],
  // Shortened, they would still be too small: 98.8K kg.
  [[98_765, 91_234, 84_321, 77_654, 65_432, 54_321, 43_210, 32_109], " kg/year", "98,765 kg/year"],
])("figures stay whole where shortening does not help: %j", (values, suffix, figure) => {
  const bars = values.map((value, i) => ({ label: `M${i}`, value }));
  const content = { title: "Eight figures", bars, suffix };
  for (const [width, height] of SHAPES) {
    const spec = { template: "bars", variant: "columns", theme: "riso", content };
    const at = { localMs: 5900, durationMs: 6000, width, height };
    const texts = textsIn(context(width, height).ctx, spec, at).map((r) => r.text);
    expect(texts, `${width}x${height}`).toContain(figure);
  }
});

test("the dots under Arabic letters stay on their label", () => {
  const size = 1080;
  const frame = (label: string) => {
    const row = (label: string) => ({ label, left: "14", right: "182" });
    const rows = [label, "من", "من"].map(row);
    const content = { left: { name: "القطار" }, right: { name: "الطائرة" }, rows };
    const spec = { template: "compare", variant: "clash", theme: "nocturne", content };
    const { canvas, ctx } = context(size, size);
    drawGraphic(ctx, spec, { localMs: 5900, durationMs: 6000, width: size, height: size });
    return new Uint32Array(new Uint8Array(canvas.data()).buffer);
  };
  const [dots, none] = [frame("في"), frame("من")];
  const changed = dots.map((pixel, i) => (pixel === none[i] ? 0 : Math.floor(i / size)));
  const lowest = Math.max(...new Set(changed));
  // The label is one colour beside its word: follow it down from there to its edge.
  const beside = (y: number) => dots[y * size + size / 2 - 100];
  let edge = lowest - 20;
  while (beside(edge + 1) === beside(lowest - 20)) edge++;
  expect(lowest).toBeLessThan(edge);
});

test("a long figure stays inside its column", () => {
  const bars = Array.from("ABCDEFGH", (label, i) => ({ label, value: 1_000_000 - i * 50_000 }));
  const spec = {
    template: "bars",
    variant: "columns",
    theme: "signal",
    content: { title: "Eight", bars },
  };
  const at = { localMs: 5900, durationMs: 6000, width: 1920, height: 1080 };
  const texts = textsIn(context(1920, 1080).ctx, spec, at);
  // Eight columns with 18 px between them.
  const column = (1920 * 0.89 - 18 * 7) / 8;
  for (const { ink } of texts.filter((r) => r.text.includes(",")))
    expect(ink.w).toBeLessThan(column);
});

describe("while an item waits for its word", () => {
  const beats = [5000, 7000];
  const size = [1920, 1080] as const;
  const seen = (template: string, variant: string, content: object, localMs: number) =>
    textsIn(
      context(...size).ctx,
      { template, variant, theme: "signal", content: { ...content }, beats },
      { localMs, durationMs: 9000, width: size[0], height: size[1], captions: true },
    );

  const bars = {
    title: "Two hills",
    bars: [
      { label: "Leo", value: 122 },
      { label: "Maya", value: 262 },
    ],
  };
  const compare = {
    left: { name: "Year 1" },
    right: { name: "Year 2" },
    rows: [
      { label: "Start", left: "$100", right: "$107" },
      { label: "Growth", left: "$7", right: "$7.49" },
    ],
  };
  test.each([
    ["bars", "rows", bars, ["Leo", "Maya"], ["122", "262"]],
    ["bars", "columns", bars, ["Leo", "Maya"], ["122", "262"]],
    ["compare", "clash", compare, ["Start", "Growth"], ["$100", "$107", "$7", "$7.49"]],
    ["compare", "table", compare, ["Start", "Growth"], ["$100", "$107", "$7", "$7.49"]],
  ])(
    "%s/%s shows its place, and its figure on the word",
    (id, variant, content, names, figures) => {
      const texts = (ms: number) => seen(id, variant, content, ms).map((r) => r.text);
      expect(texts(1500)).toEqual(expect.arrayContaining(names));
      for (const text of texts(4000)) expect(figures).not.toContain(text);
      expect(texts(4000).filter((text) => /^\$?\d/.test(text))).toEqual([]);
      expect(texts(8500)).toEqual(expect.arrayContaining(figures));
      // Two items reach down to the captions.
      const lowest = Math.max(...seen(id, variant, content, 8500).map(({ ink }) => ink.y + ink.h));
      expect(lowest).toBeGreaterThan(size[1] * 0.62);
    },
  );

  test("a number is not shown as zero, and an old value is", () => {
    const content = { value: 9.4, label: "to cross the street" };
    const texts = (more: object, localMs: number) =>
      textsIn(
        context(...size).ctx,
        {
          template: "number",
          variant: "figure",
          theme: "bench",
          content: { ...content, ...more },
          beats: [5000],
        },
        { localMs, durationMs: 9000, width: size[0], height: size[1] },
      ).map((r) => r.text);
    expect(texts({}, 2000)).toEqual(["to cross the street"]);
    expect(texts({ from: 7 }, 2000)).toContain("7.0");
    expect(texts({}, 6000)).toContain("9.4");
    // It counts up to its landing at 5 seconds, but a time does not.
    const time = { value: 12, suffix: " h 25 min" };
    expect(texts({ value: 12, suffix: " h" }, 3700)).not.toContain("12 h");
    expect(texts(time, 3700)).toContain("12 h 25 min");
  });
});

test("a cue is never counted as words that are missing", () => {
  const content = { value: 9, label: "seconds", context: "to cross", source: "City", cue: "nine" };
  const spec: GraphicSpec = { template: "number", theme: "bench", content, beats: [5000] };
  const size = { width: 1920, height: 1080, durationMs: 9000 };
  expect(lintGraphic(spec, size)).toEqual([]);
});

test("a long word gets smaller before it is cut, and lint tells when it is cut", () => {
  const item = (text: string): GraphicSpec => ({
    template: "process",
    theme: "signal",
    content: {
      steps: [{ text }, { text: "Two" }, { text: "Three" }, { text: "Four" }, { text: "Five" }],
    },
  });
  for (const shape of SHAPES)
    for (const { text, broken } of textsOf(item("Telecommunication"), 5000, shape))
      expect(broken, text).toBeFalsy();
  const size = { width: 1920, height: 1080 };
  expect(lintGraphic(item("Donaudampfschifffahrtsgesellschaftskapitan"), size).join()).toMatch(
    /content.steps.0.text: a long word is cut in two/,
  );
});

test("a source has no English word beside it in any language, and stands under its title", () => {
  const { ctx } = context(480, 270);
  const draw = (template: string, content: object) => {
    const spec = { template, theme: "nocturne", seed: 1, content } as GraphicSpec;
    return textsIn(ctx, spec, { localMs: 5000, durationMs: 6000, width: 480, height: 270 });
  };
  const bars = [27, 74, 109].map((value, i) => ({ label: ["شاي", "حليب", "قهوة"][i]!, value }));
  for (const source of ["لكل فنجان", "WHO 2024"]) {
    const texts = draw("bars", { title: "كم ماءً يحتاج الفنجان", bars, source });
    const [title, line] = [texts[0]!, texts.find((r) => r.role === "caption")!];
    expect(line.text).toBe(source);
    const right = (r: typeof title) => r.ink.x + r.ink.w;
    expect(Math.abs(right(line) - right(title))).toBeLessThan(8);
  }
  const number = { value: 7, label: "कप पानी", source: "प्रति कप पानी" };
  expect(draw("number", number).some((r) => r.text === number.source)).toBe(true);
  const german = { value: 7, label: "Tassen am Tag", source: "Statistisches Bundesamt" };
  expect(draw("number", german).some((r) => r.text === german.source)).toBe(true);
});

test("Arabic runs from right to left", () => {
  const events = ["1200", "1500", "1900"].map((when) => ({ when, text: "وصول القطار" }));
  for (const variant of ["journey", "whole"]) {
    const spec: GraphicSpec = {
      template: "timeline",
      variant,
      theme: "signal",
      content: { events },
    };
    const drawn = textsOf(spec, variant === "whole" ? 5000 : 900, SHAPES[0]);
    const x = (when: string) => drawn.find((r) => r.text === when)!.ink.x;
    expect(x("1200"), variant).toBeGreaterThan(x("1500"));
  }
});

test("a chapter outside the count is refused", () => {
  const content = { number: 0, of: 3, title: "Before the start" };
  expect(parseGraphic({ template: "chapter", theme: "riso", content }).ok).toBe(false);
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

describe("a saved graphic with texts longer than its template allows now", () => {
  const size = { width: 1920, height: 1080, durationMs: 9000, localMs: 8000 };
  const { ctx } = context(size.width, size.height);

  test("is drawn with the whole text", () => {
    const label = "Everything that was put in, *year after year*, and never taken out";
    const bars = [
      { label, value: 107 },
      { label: "Put in", value: 100 },
    ];
    const saved = { template: "bars", theme: "storybook", content: { title: "One year", bars } };
    // New content still has to keep to the limit.
    expect(parseGraphic(saved).ok).toBe(false);
    const spec = readGraphic(saved)!;
    expect(spec.content).toMatchObject({ bars });
    expect(saved.content.bars).toBe(bars);
    const seen = textsIn(ctx, spec, size).map((t) => t.text);
    expect(seen.join(" ")).toContain("Everything");
  });

  test("is drawn by every template", () => {
    const longer = (value: unknown, key = ""): unknown => {
      if (typeof value === "string")
        return /^(cue|image|prefix|suffix)$/.test(key) ? value : `${value} and ${value}`;
      if (Array.isArray(value)) return value.map((item) => longer(item, key));
      if (value && typeof value === "object")
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, longer(v, k)]));
      return value;
    };
    let helped = 0;
    for (const { id, example } of Object.values(TEMPLATES))
      for (const [name, value] of Object.entries(example as Record<string, unknown>)) {
        const content = { ...(example as object), [name]: longer(value, name) };
        const saved = { template: id, theme: "signal", content };
        const spec = !parseGraphic(saved).ok && readGraphic(saved);
        if (!spec) continue;
        helped++;
        expect(() => drawGraphic(ctx, spec, size), `${id}.${name}`).not.toThrow();
      }
    expect(helped).toBeGreaterThan(20);
  });

  test("is still not drawn when something else is wrong", () => {
    const content = {
      title: "A title that is much longer than sixty letters, so it is over the limit",
    };
    expect(readGraphic({ template: "bars", theme: "storybook", content })).toBeNull();
    expect(readGraphic({ template: "gone", theme: "storybook", content })).toBeNull();
    expect(readGraphic({ template: "bars", theme: "storybook" })).toBeNull();
  });
});
