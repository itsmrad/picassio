import { expect, test } from "vitest";
import { TEMPLATES, textsIn } from "../src/index.ts";
import { talking } from "../src/people.ts";
import type { Speech, Stage } from "../src/stage.ts";
import { context } from "./templates.ts";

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

test("a crowd shows as many people as it says, and those who leave are gone", () => {
  const content = { headline: "2 in 6 left", count: 2, of: 6 };
  const people = (variant: string, localMs: number) => {
    const { ctx } = context(1920, 1080);
    let shadows = 0;
    const ellipse = ctx.ellipse.bind(ctx);
    ctx.ellipse = (...args) => {
      shadows++;
      ellipse(...args);
    };
    const spec = { template: "crowd", variant, theme: "riso", seed: 1, content };
    textsIn(ctx, spec, { localMs, durationMs: 8000, width: 1920, height: 1080 });
    return shadows;
  };
  expect(people("step", 700)).toBe(6);
  expect(people("step", 7000)).toBe(6);
  expect(people("leave", 700)).toBe(6);
  expect(people("leave", 7000)).toBe(4);
});
