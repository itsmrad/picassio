import { expect, test } from "vitest";
import { drawGraphic, lintGraphic, parseGraphic, TEMPLATES, textsIn } from "../src/index.ts";
import { talking } from "../src/people.ts";
import type { Speech, Stage } from "../src/stage.ts";
import { context, SHAPES } from "./templates.ts";

test("a figure on its way between two stops has no name beside it", () => {
  const cases = [
    ["travel", "down", "stops"],
    ["fill", "jar", "levels"],
  ] as const;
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
  const at = (realMs: number, speech?: Speech) => talking({ realMs, speech } as Stage, 1000, 3000);
  const speech = { loudness: [0, 0.1, 0.6, 0], stepMs: 500 };
  expect(at(900, speech)).toBeUndefined();
  expect(at(1200, speech)).toBeGreaterThan(at(1700, speech)!);
  expect(at(3100, speech)).toBeUndefined();
  // Without the loudness it rests between words, and without any sound it murmurs.
  const words = { words: [{ startMs: 1000, endMs: 1300 }] };
  expect(at(1100, words)).toBeGreaterThan(0);
  expect(at(1500, words)).toBe(0);
  expect(new Set([1100, 1300, 1500, 1700].map((ms) => at(ms))).size).toBeGreaterThan(2);
});

const people = (
  variant: string,
  content: Record<string, unknown>,
  localMs: number,
  frame: object,
) => {
  const { width, height } = { width: 1920, height: 1080, ...frame };
  const { ctx } = context(width, height);
  let shadows = 0;
  const ellipse = ctx.ellipse.bind(ctx);
  ctx.ellipse = (...args) => {
    shadows++;
    ellipse(...args);
  };
  const spec = { template: "crowd", variant, theme: "riso", seed: 1, content };
  textsIn(ctx, spec, { localMs, durationMs: 8000, width, height, ...frame });
  return shadows;
};

test("a crowd shows as many people as it says", () => {
  const content = { headline: "2 in 6 left", count: 2, of: 6 };
  expect(people("step", content, 700, {})).toBe(6);
  expect(people("step", content, 7000, {})).toBe(6);
  expect(people("leave", content, 700, {})).toBe(6);
});

test("those who leave are gone before the clip ends, also in the shortest one", () => {
  const { idealMs, minMs } = TEMPLATES.crowd!;
  for (const [width, height] of SHAPES)
    for (const [count, of] of [
      [1, 2],
      [5, 10],
      [10, 10],
    ] as const) {
      const content = { headline: "They left", count, of };
      for (const durationMs of [idealMs(content), minMs]) {
        const left = people("leave", content, durationMs - 260, { durationMs, width, height });
        expect(left, `${count} in ${of}, ${durationMs} ms, ${width}x${height}`).toBe(of - count);
      }
    }
});

test("a crowd is refused when its headline tells another figure", () => {
  const ok = (headline: string, count: number, of = 10) =>
    parseGraphic({ template: "crowd", theme: "riso", content: { headline, count, of } }).ok;
  expect(ok("*7 in 10* people", 3)).toBe(false);
  expect(ok("Only *3* of *10* stay", 4)).toBe(false);
  expect(ok("3 out of 10 stay", 3)).toBe(true);
  expect(ok("*1 in 4* people", 2, 8)).toBe(true);
  expect(ok("From 2 in 10 to *3 in 10*", 3)).toBe(true);
  expect(ok("Up 5 in 2023", 3)).toBe(true);
});

const lake = (title: string, ...levels: [string, number][]) => ({
  of: "water",
  title,
  levels: levels.map(([label, value]) => ({ label, value })),
});

test("a jar at 0 holds no water", () => {
  const { canvas, ctx } = context(1920, 1080);
  // Down the middle of the jar, to its floor.
  const inside = (of: string) => {
    const content = { ...lake("The lake ran dry", ["January", 90], ["Now", 0]), of };
    const at = { localMs: 4600, durationMs: 5000, width: 1920, height: 1080 };
    drawGraphic(ctx, { template: "fill", theme: "signal", content }, at);
    return Buffer.from(canvas.getContext("2d").getImageData(1238, 700, 1, 310).data);
  };
  // Coins leave nothing behind.
  expect(inside("water").equals(inside("coins"))).toBe(true);
});

test("lint has nothing to say about Arabic in a tall frame, or a short jar with a long last name", () => {
  const arabic = [
    ["fill", lake("ماء البحيرة", ["يناير", 90], ["اليوم", 20])],
    ["crowd", { headline: "*3 من 10* لا يملكون مدخرات", count: 3, of: 10 }],
  ] as const;
  for (const [template, content] of arabic)
    expect(
      lintGraphic({ template, theme: "riso", content }, { width: 1080, height: 1920 }),
    ).toEqual([]);
  const hindi = {
    of: "water",
    levels: [
      { label: "पहले", value: 90 },
      { label: "आज बचा है जो भी", value: 20 },
    ],
  };
  const spec = { template: "fill", theme: "riso", content: hindi };
  expect(lintGraphic(spec, { width: 1920, height: 1080 })).toEqual([]);
});

test("stressed words get their plate in Arabic too", () => {
  const { canvas, ctx } = context(1920, 1080);
  const content = { headline: "*3 من 10* لا يملكون مدخرات", count: 3, of: 10 };
  const spec = { template: "crowd", theme: "signal", seed: 1, content };
  const accent = (localMs: number) => {
    drawGraphic(ctx, spec, { localMs, durationMs: 6000, width: 1920, height: 1080 });
    // Around the headline, where nothing else has this colour.
    const { data } = canvas.getContext("2d").getImageData(960, 60, 960, 200);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! > 230 && data[i + 2]! < 40) count++;
    return count;
  };
  expect(accent(100)).toBeLessThan(100);
  expect(accent(3000)).toBeGreaterThan(10_000);
});
