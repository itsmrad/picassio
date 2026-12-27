import { expect, test } from "vitest";
import { combine } from "../../src/style/combine.ts";
import { type Measures, measure } from "../../src/style/fields.ts";

const from = (...all: Measures[]) => combine(all.map((measures, i) => ({ id: `e${i}`, measures })));

test("one odd example does not move a number, and agreement makes it surer", () => {
  const shot = (ms: number, sure = 0.7) => ({ "pace.shotMs": measure(ms, sure) });
  const agreed = from(shot(1000), shot(1050), shot(980), shot(9000))["pace.shotMs"]!;
  expect(agreed.value).toBeGreaterThan(950);
  expect(agreed.value).toBeLessThan(1100);
  const alike = from(shot(1000), shot(1010), shot(1005))["pace.shotMs"]!;
  const apart = from(shot(500), shot(3000), shot(7000))["pace.shotMs"]!;
  expect(alike.confidence).toBeGreaterThan(0.7);
  expect(apart.confidence).toBeLessThan(0.55);
});

test("a sure example outweighs a guess", () => {
  const both = from(
    { "captions.on": measure(true, 0.9), "music.bpm": measure(120, 0.9) },
    { "captions.on": measure(false, 0.3), "music.bpm": measure(80, 0.2) },
  );
  expect(both["captions.on"]!.value).toBe(true);
  expect(both["music.bpm"]!.value).toBe(120);
});

test("shared colours come first, and evidence names its example", () => {
  const seen = [{ atMs: 5 }];
  const both = from(
    {
      "color.palette": measure(["#ff0000", "#00ff00"], 0.8, seen),
      "captions.box": measure(null, 0.8),
    },
    {
      "color.palette": measure(["#0000ff", "#fa0505"], 0.8, seen),
      "captions.box": measure(null, 0.6),
    },
  );
  expect(both["color.palette"]!.value[0]).toBe("#ff0000");
  expect(both["captions.box"]!.value).toBeNull();
  expect(both["color.palette"]!.evidence.map((e) => e.exampleId)).toEqual(["e0", "e1"]);
});
