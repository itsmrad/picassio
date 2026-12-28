import { TEMPLATES } from "@picassio/graphics";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { drawScenes } from "../src/studio/artist.ts";
import { checkRequest } from "../src/studio/director.ts";
import { fillEarly, fullness, keepWithVoice, longestEmptyMs } from "../src/studio/pace.ts";
import { Plan } from "../src/studio/plan.ts";
import { testServer } from "./helpers.ts";
import { streamed } from "./provider.ts";

/** Only the provider is replaced: `answers` holds what it says next. */
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let asked: string[] = [];
type Reply = object | Response | (() => void);
let answers: Reply[] = [];

beforeAll(async () => {
  server = await testServer({ ANTHROPIC_API_KEY: "test-key" });
  ownerId = (await server.signUp("ana")).userId;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)).model);
    const answer = answers.shift();
    if (answer instanceof Response) return answer;
    if (typeof answer === "function") answer();
    return streamed(JSON.stringify(answer));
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
const draw = (replies: Reply[], other: object = {}) => {
  asked = [];
  answers = replies;
  return drawScenes(["s01", "s02"], {
    ...{ ai: server.services.ai, plan, brief: "Why rivers bend", theme: "newsprint" },
    ...{
      language: "en",
      model: `anthropic/${SMALL}`,
      strong: `anthropic/${STRONG}`,
      captions: true,
      earlier: [],
    },
    spend: { ownerId, projectId: null, purpose: "draw" },
    signal: AbortSignal.timeout(10_000),
    canvas: { width: 1920, height: 1080 },
    timings: new Map(plan.scenes.map((s) => [s.id, { words: [], durationMs: 5000 }])),
    ...other,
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

test("a drawn thing that the scene does not name never reaches the screen", async () => {
  const stops = [{ label: "Outer bank" }, { label: "Inner bank" }];
  const ship = { id: "s01", template: "travel", content: { thing: "ship", stops } };
  const [one, two] = [title("s01", "Outside"), title("s02", "Inside")];
  const { drawn, tries } = await draw([{ scenes: [ship, two] }, { scenes: [one] }]);
  expect(tries[0]!.join()).toContain(
    's01: it draws a ship, which the scene does not name. Use "title"',
  );
  expect(drawn[0]).toMatchObject({ by: "repair", graphic: { template: "title" } });
});

test("what is right is kept when the strong model does not answer", async () => {
  const right = title("s01", "Outside");
  const wrong = { id: "s02", template: "pie", content: {} };
  const tries = [{ scenes: [right, wrong] }, { scenes: [wrong] }];
  for (const status of [400, 402, 422]) {
    const { drawn } = await draw([...tries, new Response("{}", { status })]);
    expect(drawn.map((d) => d.by)).toEqual(["first", "fallback"]);
    expect(asked.at(-1)).toBe(STRONG);
  }
  const stop = new AbortController();
  const stopped = draw([...tries, () => stop.abort(new Error("Stopped"))], { signal: stop.signal });
  await expect(stopped).rejects.toThrow();
});

test("one odd field costs only its own scene, and a second answer is a repair", async () => {
  const [one, two] = [title("s01", "Outside"), title("s02", "Inside")];
  const nulls = { ...one, variant: null, prompt: null };
  const { drawn } = await draw([{ scenes: [nulls, { ...two, content: null }] }, { scenes: [two] }]);
  expect(drawn.map((d) => d.by)).toEqual(["first", "repair"]);
  const late = await draw([{ nothing: true }, { scenes: [one, two] }]);
  expect(late.drawn.map((d) => d.by)).toEqual(["repair", "repair"]);
});

test("a language without a font is refused before anything is paid", () => {
  const menu = {
    templates: "",
    templateIds: new Set<string>(),
    themes: "",
    themeNames: new Set<string>(),
  };
  for (const language of ["en", "de", "hi", "ru", "ar", "pt-BR"])
    expect(() => checkRequest({ language }, menu), language).not.toThrow();
  for (const language of ["am", "ka", "??"])
    expect(() => checkRequest({ language }, menu), language).toThrow("Choose another language");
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

test("a lone figure waits for its word, and is not asked for again", async () => {
  const words = "Because of all that, seven percent of it comes to more than $18,000."
    .split(" ")
    .map((text, i) => ({ text, startMs: i * 600, endMs: i * 600 + 500 }));
  const said = { ...plan.scenes[0]!, narration: words.map((w) => w.text).join(" ") };
  const content = { value: 18, prefix: "$", label: "in one year, in thousands", cue: "Because" };
  const { drawn } = await draw([{ scenes: [{ id: "s01", template: "number", content }] }], {
    plan: { ...plan, scenes: [said] },
    timings: new Map([["s01", { words, durationMs: 9000 }]]),
    // The emptiest picture there is.
    canvas: { width: 1080, height: 1080 },
    theme: "inkwell",
  });
  expect(asked).toEqual([SMALL]);
  expect(drawn[0]!.graphic).toMatchObject({
    content: { value: 18000, label: "in one year" },
    beats: [words.at(-1)!.startMs],
  });
});

test("a ring never shows one part's figure while another is said", () => {
  const parts = [
    { label: "Growth", value: 86000 },
    { label: "Paid in", value: 36000 },
  ];
  const ring = (beats: number[]) => ({
    ...{ template: "share", theme: "storybook", beats },
    content: { title: "Most of it is growth", prefix: "$", parts },
  });
  const one = "Now look again. About $86,000 of it is growth.";
  const early = keepWithVoice(ring([3660, 5734]), one, "en");
  expect(early).toMatchObject({ variant: "ring" });
  // The last part has come and gone from the middle before the narrator says the first.
  expect(early.beats!.at(-1)! + 1400).toBeLessThanOrEqual(3660);
  expect(keepWithVoice(ring([1060, 4500]), one, "en")).toMatchObject({ variant: "block" });
  const second = "He paid in $36,000.";
  expect(keepWithVoice(ring([3660, 5734]), second, "en")).toMatchObject({ variant: "block" });
  const block = { ...ring([3660, 5734]), variant: "block" };
  expect(keepWithVoice(block, one, "en")).toBe(block);
  const both = ring([1000, 4000]);
  expect(keepWithVoice(both, `${one} ${second}`, "en")).toBe(both);
});
