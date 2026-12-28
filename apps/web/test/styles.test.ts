import { expect, test } from "vitest";
import { FIELDS } from "../../server/src/style/fields.ts";
import { kindOf, rhythm, SECTIONS, sharesOf, unitOf } from "../src/styles-ui/fields.ts";
import { PRESETS } from "../src/styles-ui/presets.ts";

test("every field of a style has a place on the page", () => {
  const starts = SECTIONS.flatMap((s) => s.starts);
  const lost = Object.keys(FIELDS).filter((key) => !starts.includes(key.split(".")[0]!));
  expect(lost).toEqual([]);
});

test("ready-made styles only use values the server accepts", () => {
  for (const { values } of PRESETS) {
    for (const [key, value] of Object.entries(values)) {
      const checked = FIELDS[key as keyof typeof FIELDS]?.schema.safeParse(value);
      expect(checked?.success, `${key}: ${value}`).toBe(true);
    }
  }
});

test("the cut strip follows the typical shot and the curve, and fills the time", () => {
  const even = rhythm({ "pace.shotMs": 1000 }, 10_000);
  expect(even).toEqual(Array(10).fill(1000));
  const curve = [0.5, 0.5, 0.5, 0.5, 0.5, 2, 2, 2, 2, 2];
  const bent = rhythm({ "pace.shotMs": 1000, "pace.curve": curve }, 10_000);
  expect(bent.slice(0, 10)).toEqual(Array(10).fill(500));
  expect(bent.slice(10)).toEqual([2000, 2000, 1000]);
  expect(rhythm({}, 1000).reduce((a, b) => a + b)).toBe(1000);
});

test("values are shown the way people say them", () => {
  const field = (key: string, accepts: object) => ({ key, label: "", accepts });
  const color = { type: "string", pattern: "^#[0-9a-f]{6}$" };
  expect(kindOf(field("a", { anyOf: [color, { type: "null" }] }))).toBe("color");
  expect(kindOf(field("a", { type: "string", enum: ["x"] }))).toBe("choice");
  expect(kindOf(field("a", { type: "object" }))).toBe("shown");
  expect(unitOf(field("pace.shotMs", { type: "number" }))).toMatchObject({
    unit: " s",
    scale: 1000,
  });
  expect(unitOf(field("cuts.jump", { type: "number", minimum: 0, maximum: 1 })).unit).toBe("%");
  expect(sharesOf({ cut: 0.2, crossfade: 0.795, wipe: 0.005 })).toEqual([
    ["crossfade", 0.795],
    ["cut", 0.2],
  ]);
});
