import { expect, test } from "vitest";
import { figureAt } from "../src/data.ts";
import { drawGraphic, lintGraphic, TEMPLATES, THEMES, textsIn } from "../src/index.ts";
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

const arabic = ["السنة الأولى", "مدينة الرباط", "الوصول إلى دبي", "جبال الأطلس", "نهاية الرحلة"];

test("a journey keeps all its signs, and its words stay off them and off the sun", () => {
  const bad: string[] = [];
  const short = savings.stops.slice(1);
  const arabicStops = savings.stops.map((stop, i) => ({ ...stop, label: arabic[i]! }));
  for (const thing of THING_NAMES)
    for (const variant of ["down", "up", "along"])
      for (const content of [
        { stops: short },
        { prefix: "$", title: "رحلة طويلة عبر البلاد", stops: arabicStops },
        { prefix: "$", stops: savings.stops.map((stop, i) => ({ ...stop, label: names[i]! })) },
        { title: "رحلة طويلة عبر البلاد", stops: arabic.map((label) => ({ label })) },
      ])
        for (const [width, height] of SHAPES)
          for (const captions of [false, true]) {
            const where = `${thing} ${variant} ${content.stops[0]!.label} ${"value" in content.stops[0]!} ${width}x${height} ${captions}`;
            const { ctx } = context(width, height);
            const suns: { x: number; y: number; r: number }[] = [];
            const watched = new Proxy(ctx, {
              get: (target, key) => {
                const value = Reflect.get(target, key);
                if (typeof value !== "function") return value;
                return (...args: number[]) => {
                  if (key === "arc" && !suns.length)
                    if (args[2]! > 0.1 * Math.min(width, height))
                      suns.push({ x: args[0]!, y: args[1]!, r: args[2]! });
                  return value.apply(target, args);
                };
              },
              set: (target, key, value) => Reflect.set(target, key, value),
            });
            const spec = journey({ thing, ...content }, { variant });
            const frame = { localMs: 6400, durationMs: 7000, width, height, captions };
            const texts = textsIn(ctx, spec, frame).filter((r) => !r.prop);
            const signs = content.stops
              .slice(0, -1)
              .filter(({ label }) => texts.some((r) => r.role === "label" && r.text === label));
            if (signs.length < content.stops.length - 1)
              bad.push(`${where}: ${signs.length} of ${content.stops.length - 1} signs`);
            const small =
              signs.length && texts.find((r) => r.role === "label" && r.size < r.minSize);
            if (small && variant === "down" && width > height)
              bad.push(`${where}: ${small.text} is too small to read`);
            // The words of the story are drawn last.
            const words = texts.slice(texts.findIndex((r) => r.role === "heading"));
            if (content.stops.every((stop) => "value" in stop)) {
              const rights = words.map((r) => r.ink.x + r.ink.w);
              const lefts = words.map((r) => r.ink.x);
              if (words.length !== 3) bad.push(`${where}: ${words.length} words`);
              const spread = Math.min(
                Math.max(...rights) - Math.min(...rights),
                Math.max(...lefts) - Math.min(...lefts),
              );
              if (spread > width * 0.03) bad.push(`${where}: words come apart by ${spread}`);
            }
            // The sky is the same behind every thing.
            for (const localMs of thing === "ball" || thing === "ship" ? [900, 3000, 6400] : []) {
              suns.length = 0;
              drawGraphic(watched, spec, { ...frame, localMs });
              const sun = suns[0]!;
              const all = textsIn(ctx, spec, { ...frame, localMs });
              for (const { text, ink } of all.slice(all.findIndex((r) => r.role === "heading"))) {
                const dx = sun.x - Math.max(ink.x, Math.min(sun.x, ink.x + ink.w));
                const dy = sun.y - Math.max(ink.y, Math.min(sun.y, ink.y + ink.h));
                if (Math.hypot(dx, dy) < sun.r) bad.push(`${where}: ${text} on the sun`);
              }
            }
          }
  expect(bad).toEqual([]);
}, 120_000);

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
    for (const [i, theme] of Object.keys(THEMES).entries()) {
      const [width, height] = SHAPES[i % SHAPES.length]!;
      const { ctx } = context(width, height);
      const sizes = new Set<number>();
      for (let localMs = 300; localMs < 6400; localMs += 99) {
        const frame = { localMs, durationMs: 7000, width, height };
        for (const { role, text, size } of textsIn(ctx, journey(content, { theme }), frame)) {
          if (role !== "hero") continue;
          sizes.add(size);
          expect(text.length, text).toBeLessThan(9);
        }
      }
      expect(sizes.size, theme).toBe(1);
    }
});

test("a figure that falls to a small amount never passes zero", () => {
  const stops = [
    { value: 10_000, fromMs: 0, untilMs: 100 },
    { value: 5, fromMs: 1000, untilMs: 1800 },
  ];
  for (let ms = 1000; ms <= 1800; ms += 5)
    expect(figureAt(ms, stops).value).toBeGreaterThanOrEqual(5);
  expect(figureAt(10, stops).value).toBeGreaterThan(0);
  expect(figureAt(1, stops).value).toBe(0);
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

test("every theme has room for all signs of a journey down, also in a square with captions", () => {
  const bad: string[] = [];
  const years = ["Year 1", "Year 10", "Year 20", "Year 25", "Year 30"];
  const amounts = [1200, 17300, 54000, 122000, 198000];
  for (const theme of Object.keys(THEMES))
    for (const thing of ["ball", "train"])
      for (const labels of [years.slice(0, 4), years, arabic]) {
        const stops = labels.map((label, i) => ({ label, value: amounts[i]! }));
        const title = labels === arabic ? "رحلة طويلة عبر البلاد" : "Small savings pick up *speed*";
        const spec = journey({ title, thing, prefix: "$", stops }, { theme });
        const frame = { localMs: 9600, durationMs: 10000, width: 270, height: 270, captions: true };
        const shown = textsIn(context(270, 270).ctx, spec, frame).map((r) => r.text);
        const lost = labels.filter((label) => !shown.includes(label));
        if (lost.length) bad.push(`${theme} ${thing} of ${labels.length}: ${lost}`);
        // A wide frame has room beside the words too, so nothing there has to be tiny.
        const wide = { width: 1920, height: 1080, durationMs: 10000, captions: true };
        for (const said of lintGraphic(spec, wide))
          if (/to read/.test(said))
            bad.push(`${theme} ${thing} of ${labels.length}, wide: ${said}`);
      }
  expect(bad).toEqual([]);
}, 60_000);
