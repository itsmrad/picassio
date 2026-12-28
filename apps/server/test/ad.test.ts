import { contrast, parseGraphic } from "@picassio/graphics";
import { expect, test } from "vitest";
import { madeUp, worn } from "../src/ad/claims.ts";
import { coloursIn, themeOf } from "../src/ad/colors.ts";
import { type AdPicture, type AdWords, planAd } from "../src/ad/plan.ts";

const picture = (id: string, more: Partial<AdPicture> = {}): AdPicture => ({
  ...{ id, width: 1600, height: 1200, isScreen: false },
  ...{ product: { x: 0.5, y: 0.5, w: 0.4, h: 0.6 }, detail: { x: 0.4, y: 0.4 } },
  ...more,
});
const three = [picture("a"), picture("b"), picture("c")];
const words: AdWords = {
  ...{
    hook: "Slow evenings start here",
    promise: "Lit by hand",
    points: [{ text: "One by one", image: "c" }],
  },
  ...{ price: "₹499", name: "Handmade candles", action: "Message to order" },
};
const every = (ms: number) => Array.from({ length: 200 }, (_, i) => i * ms);

test("every cut of an ad falls on a beat, and nothing is missing or black between", () => {
  for (const beat of [429, 500, 727])
    for (const lengthMs of [10_000, 15_000, 20_000, 30_000]) {
      const { shots } = planAd(words, three, every(beat), lengthMs);
      let at = 0;
      for (const shot of shots) {
        expect(shot.startMs).toBe(at);
        expect(shot.durationMs).toBeGreaterThan(300);
        expect(shot.startMs % beat).toBe(0);
        for (const ms of shot.beats) expect((shot.startMs + ms) % beat).toBe(0);
        at += shot.durationMs;
      }
      expect(at).toBe(lengthMs);
      expect(shots[0]!.part).toBe("hook");
      expect(shots.at(-1)!.part).toBe("end");
      expect(shots.at(-1)!.durationMs).toBeGreaterThan(2400);
      expect(shots.some((s) => s.content.price === "₹499")).toBe(true);
    }
});

test("the best picture opens and closes the ad, and none comes twice in a row", () => {
  const { shots } = planAd(words, three, every(500), 20_000);
  const seen = shots.map((s) => s.content.image);
  expect(seen[0]).toBe("a");
  expect(seen.at(-1)).toBe("a");
  expect(new Set(seen).size).toBe(3);
  expect(shots.find((s) => s.part === "point")!.content.image).toBe("c");
  seen.slice(1).forEach((id, i) => {
    expect(id).not.toBe(seen[i]);
  });
  expect(planAd(words, [picture("a")], every(500), 20_000).shots.length).toBeGreaterThan(3);
});

test("what is sold and its price are said within the first shot, and what to do next twice", () => {
  const { shots } = planAd(words, three, every(500), 20_000);
  expect(shots[0]!.content.note).toBe("Handmade candles, ₹499");
  expect(shots.filter((s) => JSON.stringify(s.content).includes("Message to order"))).toHaveLength(
    2,
  );
});

test("points that would be too quick to read are left out and named", () => {
  const many = { ...words, points: ["One", "Two", "Three"].map((text) => ({ text })) };
  const { shots, left } = planAd(many, three, every(500), 9_000);
  expect(left.length).toBeGreaterThan(0);
  expect(shots.filter((s) => s.part === "point")).toHaveLength(3 - left.length);
});

test("without a price there is no price, and music without a beat still gives an ad", () => {
  const { price: _, ...free } = words;
  const { shots } = planAd(free, three, [], 20_000);
  expect(shots.some((s) => s.part === "price" || s.content.price)).toBe(false);
  expect(shots.reduce((sum, s) => sum + s.durationMs, 0)).toBe(20_000);
});

test("after the opening, a picture of a phone's screen is shown in a phone", () => {
  const { shots } = planAd(words, [picture("s", { isScreen: true }), picture("b")], [], 15_000);
  for (const { part, content, variant } of shots)
    expect(variant === "phone").toBe(content.image === "s" && part !== "hook");
});

const flat = (...colors: number[][]) =>
  new Uint8Array(colors.flatMap((c) => Array(50).fill(c).flat()));

test("an ad takes the strongest colour of its pictures, and every ground can be read", () => {
  expect(coloursIn(flat([230, 120, 20], [20, 20, 20])).hue).toBeCloseTo(25, -1);
  const kinds = [
    flat([230, 120, 20], [10, 8, 5]),
    flat([250, 250, 250], [30, 90, 220]),
    flat([128, 128, 128]),
  ];
  for (const pixels of kinds)
    for (const feel of ["warm", "bold", "clean"] as const)
      for (const brand of [undefined, "#ffe600", "#101010"]) {
        const theme = themeOf(pixels, feel, brand);
        const content = { image: "a", title: "Yours for", price: "₹499" };
        const parsed = parseGraphic({ template: "product", theme, content });
        expect(parsed.ok).toBe(true);
        for (const ground of Object.values(theme.colors))
          expect(contrast(ground.bg, ground.accent)).toBeGreaterThan(1);
      }
});

test("figures and claims must come from the seller", () => {
  const asked = "make a 20 second ad for my handmade candles, 1,499 rupees";
  expect(madeUp(["Handmade candles", "₹1499", "Message to order"], asked)).toEqual([]);
  expect(madeUp(["Burns 40 hours", "100% natural soy"], asked)).toEqual([
    "40",
    "100",
    "natural",
    "soy",
  ]);
  expect(madeUp(["Loved by 500 customers"], asked)).toContain("loved by");
  expect(madeUp(["Free delivery"], `${asked}, free delivery`)).toEqual([]);
});

test("worn phrases are named", () => {
  expect(worn(["Introducing our candles", "Elevate your evening"])).toEqual([
    "introducing",
    "elevate",
  ]);
  expect(worn(["Slow evenings start here"])).toEqual([]);
});

test("the second order of the layouts opens and goes on differently, with the same words", () => {
  const [one, two] = [false, true].map(
    (swapped) => planAd(words, three, every(500), 20_000, { swapped }).shots,
  );
  expect(two!.map((s) => s.content.title)).toEqual(one!.map((s) => s.content.title));
  expect(two![0]!.content.views).not.toEqual(one![0]!.content.views);
  expect(two![1]!.variant).not.toBe(one![1]!.variant);
});

test("an ad opens on a picture that fills the frame and in which something moves, never on words alone", () => {
  const phone = picture("s", { width: 1170, height: 2532, isScreen: true, alive: "tap" });
  const flame = picture("f", { alive: "flame" });
  for (const swapped of [false, true])
    for (const [first, alive] of [
      [phone, "tap"],
      [flame, "lighting"],
    ] as const) {
      const [hook, ...rest] = planAd(words, [first, ...three], every(500), 20_000, {
        swapped,
      }).shots;
      expect(hook!.variant).toBe("full");
      expect(hook!.content.alive).toBe(alive);
      expect(hook!.beats[1]).toBeLessThanOrEqual(1500);
      expect(rest.some((s) => s.content.alive === "lighting")).toBe(false);
    }
});
