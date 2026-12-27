import { TEMPLATES } from "@picassio/graphics";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { drawScenes } from "../src/studio/artist.ts";
import {
  chartProblems,
  inventedNumbers,
  misspelledNames,
  numbersIn,
  shows,
  thinProblems,
} from "../src/studio/facts.ts";
import { fillEarly, fullness, longestEmptyMs } from "../src/studio/pace.ts";
import { Plan } from "../src/studio/plan.ts";
import { testServer } from "./helpers.ts";
import { streamed } from "./provider.ts";

/** Only the provider is replaced: `answers` holds what it says next. */
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let asked: string[] = [];
let answers: object[] = [];

beforeAll(async () => {
  server = await testServer({ ANTHROPIC_API_KEY: "test-key" });
  ownerId = (await server.signUp("ana")).userId;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)).model);
    return streamed(JSON.stringify(answers.shift()));
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

const SMALL = "claude-haiku-5-5";
const STRONG = "claude-opus-5-6";
const plan = Plan.parse({
  ...{ version: 1, title: "Rivers", chapters: [{ title: "Bends", goal: "Explain" }] },
  bible: {
    ...{ message: "Banks differ", audience: "Adults", tone: ["calm"], arc: "Cause, result" },
    ...{ theme: "newsprint", pace: "steady", music: "calm" },
    ...{ cast: [], facts: [], avoid: [], say: [] },
  },
  scenes: ["The outer bank wears away.", "The inner bank fills up."].map((narration, i) => ({
    ...{ id: `s0${i + 1}`, chapter: 0, narration, headline: `Bank ${i + 1}`, show: "A bank" },
    ...{ templates: ["title"], mustShow: [], picture: "graphic", continues: false },
  })),
});
const title = (id: string, words: string) => ({ id, template: "title", content: { title: words } });
const draw = (replies: object[]) => {
  asked = [];
  answers = replies;
  return drawScenes(["s01", "s02"], {
    ...{ ai: server.services.ai, plan, brief: "Why rivers bend", theme: "newsprint" },
    ...{ model: `anthropic/${SMALL}`, strong: `anthropic/${STRONG}`, captions: true, earlier: [] },
    spend: { ownerId, projectId: null, purpose: "draw" },
    signal: AbortSignal.timeout(10_000),
    canvas: { width: 1920, height: 1080 },
    timings: new Map(plan.scenes.map((s) => [s.id, { words: [], durationMs: 5000 }])),
  });
};

test("a scene is repaired, then given to the strong model, and is a plain title when nothing helps", async () => {
  const right = [title("s01", "Outside"), title("s02", "Inside")];
  const good = await draw([{ scenes: right }]);
  expect(good.drawn.map((d) => d.by)).toEqual(["first", "first"]);
  expect(asked).toEqual([SMALL]);

  const wrong = { id: "s02", template: "pie", content: {} };
  const fixed = await draw([{ scenes: [right[0], wrong] }, { scenes: [right[1]] }]);
  expect(fixed.drawn.map((d) => d.by)).toEqual(["first", "repair"]);

  const all = [{ scenes: [right[0], wrong] }, { scenes: [wrong] }];
  const saved = await draw([...all, { scenes: [right[1]] }]);
  expect(saved.drawn.map((d) => d.by)).toEqual(["first", "strong"]);
  expect(asked).toEqual([SMALL, SMALL, STRONG]);

  const plain = await draw([...all, { scenes: [wrong] }]);
  expect(plain.drawn[1]).toMatchObject({
    by: "fallback",
    graphic: { content: { title: "Bank 2" } },
  });
});

test("reads numbers in figures and in words", () => {
  expect(numbersIn("$1,000 at 7%")).toEqual([1000, 7]);
  expect(numbersIn("twenty-five people")).toEqual([25]);
  expect(numbersIn("1.5 million")).toEqual([1.5, 1_500_000]);
});

test("finds figures and names on screen that the script does not have", () => {
  const known =
    "Marie Curie won 2 prizes, 8 years apart. The first was in 1903. 40% of it was hers.";
  const invented = (content: object) => inventedNumbers(content, known);
  expect(invented({ title: "1903", rows: [{ left: "40%", right: "60%" }] })).toEqual([]);
  expect(invented({ title: "In 1911", value: 73, cue: "in 1999" })).toEqual([1911, 73]);
  expect(misspelledNames({ title: "Marie Curei" }, known)).toEqual([
    { wrong: "Curei", right: "Curie" },
  ]);
  expect(misspelledNames({ title: "Curies" }, known)).toEqual([]);
  expect(shows({ title: "Marie *Curie*", value: 1903 }, "Curie, 1903")).toBe(true);
  expect(shows({ value: 11, suffix: " km/s" }, "11 kilometers per second")).toBe(true);
  expect(shows({ cue: "Marie Curie" }, "Marie Curie")).toBe(false);
  expect(shows({ label: "Paid in", value: 12000 }, "$12,000 paid in")).toBe(true);
  expect(shows({ label: "Year 40", value: 26200 }, "Year 40: $262,000")).toBe(false);
  expect(shows({ value: 1.5, suffix: " million" }, "1.5 million people")).toBe(true);
});

test("a chart holds only figures that were said, and parts that add up", () => {
  const said = "After 10 years it is $17,300, and you paid in $12,000.";
  const points = (extra: object) => ({
    points: [
      { x: "10", y: 17300 },
      { x: "20", ...extra },
    ],
  });
  expect(chartProblems("trend", points({ y: 12000 }), said)).toEqual([]);
  expect(chartProblems("trend", points({ y: 9000 }), said)[0]).toContain("9000");
  expect(chartProblems("trend", points({ y: 0 }), said)).toEqual([]);
  expect(chartProblems("trend", points({ y: 12000, y2: 17300, note: "Here" }), said)[0]).toContain(
    "first line only",
  );
  const parts = [
    { label: "Paid in", value: 12000 },
    { label: "Growth", value: 5300 },
    { label: "After 10 years", value: 17300 },
  ];
  expect(chartProblems("share", { parts }, `${said} 5300`)[0]).toContain("After 10 years");
  expect(thinProblems("compare", { rows: [{}] })).toHaveLength(1);
  const twice = { rows: [{ left: "The smaller part" }, { left: "The smaller part" }] };
  expect(thinProblems("compare", twice)[0]).toContain("twice");
  const both = { rows: [{ left: "$100 a month", right: "$100 a month" }, {}] };
  expect(thinProblems("compare", both)).toEqual([]);
  const balls = {
    ...{ left: { name: "Small ball" }, right: { name: "Giant ball" } },
    rows: [
      { left: "Small", right: "Giant" },
      { left: "A handful", right: "A truckload" },
    ],
  };
  expect(thinProblems("compare", balls)).toHaveLength(2);
  const bars = [{ label: "$17,300" }, { label: "1990" }, { label: "Growth on $262,000" }];
  expect(thinProblems("bars", { bars })).toEqual([expect.stringContaining('"$17,300"')]);
});

test("nobody waits in front of an empty picture", () => {
  const content = TEMPLATES.causes!.example as Record<string, unknown>;
  const slow = { template: "causes", theme: "newsprint", content };
  const shot = { width: 1920, height: 1080, durationMs: 12_000 };
  const late = { ...slow, beats: [4000, 6000, 8000, 10_000] };
  expect(longestEmptyMs(late, shot)).toBeGreaterThan(3500);
  const better = fillEarly(late, shot);
  expect(longestEmptyMs(better, shot)).toBeLessThan(longestEmptyMs(late, shot) - 1500);
  expect(fullness(better, shot, [600])[0]).toBeGreaterThan(0);
  // Items that already come soon enough stay with the narrator.
  const soon = { ...slow, beats: [150, 700, 1300, 1900] };
  expect(fillEarly(soon, shot)).toEqual(soon);
});
