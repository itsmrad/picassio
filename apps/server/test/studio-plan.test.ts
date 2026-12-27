import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { usage } from "../src/db/schema.ts";
import { ask, read } from "../src/studio/ask.ts";
import {
  changeScenes,
  type Menu,
  needsOutline,
  writeChapter,
  writeOutline,
  writePlan,
} from "../src/studio/director.ts";
import { chooseSetup } from "../src/studio/mode.ts";
import { checkScenes, SceneDraft, StudioRequest } from "../src/studio/plan.ts";
import { testServer } from "./helpers.ts";

/** Only the provider is replaced: `answers` holds what it says next. */

interface Asked {
  system: { text: string; cache_control?: unknown }[];
  messages: { role: string; content: { type: string; text: string }[] }[];
}
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let asked: Asked[] = [];
let answers: unknown[] = [];

beforeAll(async () => {
  server = await testServer({ ANTHROPIC_API_KEY: "test-key" });
  ownerId = (await server.signUp("ana")).userId;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    const next = answers.shift();
    const { stop_reason = "end_turn", ...answer } = next as { stop_reason?: string };
    return Response.json({
      ...{ id: "msg_1", type: "message", role: "assistant", model: "m", stop_sequence: null },
      content: [{ type: "text", text: JSON.stringify(answer) }],
      stop_reason,
      usage: { input_tokens: 1000, output_tokens: 500 },
    });
  });
});
afterEach(() => {
  asked = [];
  answers = [];
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

const menu: Menu = {
  templates: "- title: a big idea\n- list: a few points",
  templateIds: new Set(["title", "list", "number", "quote"]),
  themes: "- newsprint: news",
  themeNames: new Set(["newsprint"]),
};
const ask_ = () => ({
  ai: server.services.ai,
  spend: { ownerId, purpose: "script" },
  model: "anthropic/claude-haiku-5-5",
  signal: new AbortController().signal,
});
const direction = (request: object) => ({
  ...ask_(),
  menu,
  request: StudioRequest.parse({ projectId: "p", brief: "Why rivers bend", ...request }),
  canvas: { width: 1920, height: 1080 },
});
const said = (index: number) => asked[index]!.messages.at(-1)!.content[0]!.text;

const draft = (narration: string, extra = {}) =>
  SceneDraft.parse({
    ...{ narration, headline: "Point", show: "A thing", templates: ["title"] },
    ...extra,
  });
const bible = {
  ...{ message: "Banks differ", audience: "Adults", tone: ["calm"], arc: "Question, answer" },
  ...{
    theme: "newsprint",
    cast: [],
    facts: [],
    avoid: [],
    say: [],
    pace: "steady",
    music: "Piano",
  },
};
/** Scenes of 25 different words. */
const scenes = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) =>
    draft(`${"river ".repeat(24)}${from + i}.`, {
      templates: [["title", "list", "number", "quote"][i % 4]],
    }),
  );

test("a script is checked for length, templates, repetition, and what must be avoided", () => {
  const options = {
    words: 20,
    templates: menu.templateIds,
    avoid: ["cheap"],
    media: "none" as const,
  };
  const good = [
    draft("One two three four five six seven eight nine ten."),
    draft("Ten nine eight seven six five four three two one.", { templates: ["list"] }),
  ];
  expect(checkScenes(good, options)).toEqual([]);
  const bad = [good[0]!, good[0]!, draft("So cheap", { templates: ["pie"], picture: "video" })];
  const problems = checkScenes(bad, options).join("\n");
  for (const part of ["repeats scene 1", "pie", '"video"', '"cheap"'])
    expect(problems).toContain(part);
  expect(checkScenes([good[0]!], options)[0]).toContain("10 words in total");
  const same = ["a", "b", "c", "d"].map((n) => draft(`${n} `.repeat(5)));
  const dull = checkScenes(same, options).join("\n");
  expect(dull).toContain('4 scenes have the template "title" first');
  expect(dull).toContain('Scene 3 is the third in a row with the template "title"');
});

test("a repair changes, adds, and removes only the scenes it names", () => {
  const before = ["a", "b", "c"].map((n) => draft(n));
  const changes = [
    { scene: 1, narration: "A" },
    { scene: 3, remove: true },
    { after: 2, narration: "new" },
  ];
  const after = changeScenes(before, { changes }).map((s) => (s as SceneDraft).narration);
  expect(after).toEqual(["A", "b", "new"]);
  expect(changeScenes(before, {})).toEqual(before);
});

test("an answer may have text around its JSON, and says what is wrong with it", () => {
  const schema = SceneDraft.pick({ headline: true });
  expect(read('Here:\n```json\n{"headline": "Hi"}\n```', { schema }).value).toEqual({
    headline: "Hi",
  });
  expect(read("Sorry", { schema }).problems[0]).toContain("not valid JSON");
  expect(read("{}", { schema }).problems[0]).toMatch(/^headline: /);
});

test("the mode follows from the length, and a person can overrule it", () => {
  const choose = (request: object) => chooseSetup(direction(request).request, server.services.ai);
  expect(choose({ durationMs: 30_000 }).mode).toBe("single");
  const team = choose({ durationMs: 180_000 });
  expect(team).toMatchObject({ mode: "team", inOrder: false });
  expect(team.scenes).not.toBe(team.lead);
  const small = "anthropic/claude-haiku-5-5";
  expect(choose({ durationMs: 180_000, models: { lead: small } }).mode).toBe("single");
  expect(choose({ durationMs: 180_000, mode: "single" }).scenes).toBe(team.lead);
  expect(choose({ durationMs: 30_000, mode: "team" }).mode).toBe("team");
  expect(() => choose({ models: { scenes: "none/such" } })).toThrow("no model called");
  expect(() => choose({ media: "images", budgetUsd: 0.1 })).toThrow("at least $0.50");
});

test("the budget grows with the length, unless the person sets one", () => {
  const budget = (request: object) => direction(request).request.budgetUsd;
  expect(budget({ durationMs: 60_000 })).toBe(2);
  expect(budget({ durationMs: 600_000 })).toBe(2);
  expect(budget({ durationMs: 20 * 60_000 })).toBe(4);
  expect(budget({ durationMs: 20 * 60_000, budgetUsd: 1 })).toBe(1);
});

test("a script with problems is repaired by sending only what changes", async () => {
  const wrong = [draft(scenes(1)[0]!.narration, { templates: ["pie"] }), ...scenes(1, 5)];
  const chapters = [{ title: "Bends", goal: "Explain", scenes: wrong }];
  answers = [
    { title: "Rivers", bible: { ...bible, theme: "neon" }, chapters },
    { bible: { theme: "newsprint" }, changes: [{ scene: 1, templates: ["list"] }] },
  ];
  const { plan, tries } = await writePlan(direction({ durationMs: 21_000 }));
  expect(said(1)).toContain('There is no theme "neon".');
  expect(said(1)).toContain("Scene 1 uses a template that does not exist: pie.");
  expect(plan.scenes.map((s) => [s.id, s.templates[0]])).toEqual([
    ["s01", "list"],
    ["s02", "title"],
  ]);
  expect(plan.bible).toMatchObject({ theme: "newsprint", message: "Banks differ" });
  expect(tries.map((t) => t.length)).toEqual([2, 0]);
});

test("the conversation only grows, so the provider can cache what came before", async () => {
  const chapters = [{ title: "Bends", goal: "Explain", scenes: scenes(1) }];
  const whole = { title: "Rivers", bible, chapters };
  answers = [whole, {}];
  await writePlan(direction({ durationMs: 21_000 }));
  expect(asked[1]!.system).toEqual(asked[0]!.system);
  expect(asked[1]!.messages[0]).toEqual(asked[0]!.messages[0]);
  expect(asked[0]!.system.every((part) => part.cache_control)).toBe(true);
  expect(asked[0]!.system[0]!.text).not.toContain("Why rivers bend");
});

test("a script that is still unusable after the repair is an error, and both calls are booked", async () => {
  const { db } = server.services.database;
  const before = (await db.select().from(usage)).length;
  answers = [{ nothing: true }, { nothing: true }];
  await expect(writePlan(direction({}))).rejects.toThrow("did not write a usable script");
  const rows = (await db.select().from(usage)).slice(before);
  expect(rows.map((r) => r.status)).toEqual(["spent", "spent"]);
});

test("a refused or cut-off answer is not taken for a script", async () => {
  answers = [{ stop_reason: "refusal" }];
  await expect(writePlan(direction({}))).rejects.toMatchObject({ code: "declined" });
  answers = [{ stop_reason: "max_tokens" }];
  const question = { ...ask_(), effort: "low" as const, rules: "Rules", request: "Go" };
  const schema = SceneDraft.pick({ headline: true });
  const cut = await ask({ ...question, schema, maxOutputTokens: 100 }, 0);
  expect(cut).toMatchObject({ value: null, problems: [expect.stringContaining("cut off")] });
});

test("a long video gets an outline, and each chapter is written knowing the ones before", async () => {
  const long = direction({ durationMs: 450_000 });
  expect(needsOutline(long.request)).toBe(true);
  expect(needsOutline(direction({ durationMs: 60_000 }).request)).toBe(false);
  const chapters = [350, 350, 360].map((words, i) => ({
    ...{ title: `Part ${i + 1}`, goal: "Explain", words, points: ["One"] },
  }));
  answers = [
    { title: "Rivers", bible, chapters },
    { scenes: scenes(14) },
    { scenes: scenes(14, 50) },
  ];
  const outline = await writeOutline(long);
  const first = await writeChapter(long, outline, 0, []);
  await writeChapter(long, outline, 1, [first.scenes]);
  expect(asked).toHaveLength(3);
  expect(said(2)).toContain(`## Part 1\n${first.scenes[0]!.narration}`);
  expect(said(2)).toContain("Do not end the video");
});
