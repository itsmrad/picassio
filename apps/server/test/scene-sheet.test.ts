import { createCanvas } from "@napi-rs/canvas";
import type { FilmPlan } from "@picassio/scenes";
import { expect, test } from "vitest";
import type { SceneCamera } from "../src/scenes/browser.ts";
import { storySheets } from "../src/scenes/sheet.ts";

const shots = Array.from({ length: 20 }, (_, i) => ({
  ...{ id: `shot${i}`, from: i * 24, frames: 24, seconds: 1 },
  ...{ does: [], hits: [], says: [], camera: {} },
}));
const sound = { lines: [], noises: [] };
const plan = { shape: "9:16", shots, seconds: 20, sound, hasMusic: false } as unknown as FilmPlan;
const picture = createCanvas(180, 320).toBuffer("image/jpeg").toString("base64");
const camera = {
  open: async () => {},
  sheet: async () => ({ picture, notes: [], dark: [] }),
} as unknown as SceneCamera;
const look = (until?: number) =>
  storySheets(
    camera,
    plan,
    { title: "Many" },
    shots.map(() => []),
    shots.map((_, i) => i),
    until,
  );

test("a look that takes too long answers with the shots it has, and says how many", async () => {
  const all = await look();
  expect(all).toMatchObject({ shown: 20 });
  const some = await look(Date.now() - 1);
  expect(some.pictures).toHaveLength(1);
  expect(some.shown).toBeGreaterThan(0);
  expect(some.shown).toBeLessThan(20);
  expect(all.pictures[0]).toEqual(some.pictures[0]);
});
