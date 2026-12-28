import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { aiSettings, assets, generationRecords, usage } from "../src/db/schema.ts";
import { RULES } from "../src/generate/people.ts";
import { REAL_PEOPLE } from "./fixtures/real-people.ts";
import { saveKey, testServer } from "./helpers.ts";
import { streamed } from "./provider.ts";

/*
 * No picture or voice of a real person. The model that decides is stood in for, so this shows that
 * each request reaches it whole and that its answer is obeyed. It does not show how often a real
 * model is wrong: `npm run test:live -- -t "check for real people"` counts that.
 */
const CLAUDE = "https://api.anthropic.com/v1/messages";
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let calls: string[] = [];
let asked: { system: unknown; messages: { content: { text: string }[] }[] }[] = [];
/** What the model says about the words it was given. */
let judge: (words: string) => Response;

const says = (answer: object) => streamed(JSON.stringify(answer));
const fromTheSet = (words: string) => {
  const { who } = REAL_PEOPLE.find((r) => r.prompt === words)!;
  return says({ realPerson: !!who, who: who ?? "" });
};

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push(url);
    if (url !== CLAUDE) throw new Error(`Unexpected call: ${url}`);
    const body = JSON.parse(String(init.body));
    asked.push(body);
    return judge(JSON.parse(body.messages[0].content.at(-1).text).words);
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
beforeEach(() => {
  // No worker runs, so nothing that is allowed is ever sent to its maker.
  Object.assign(server.services.config, {
    ...{ ANTHROPIC_API_KEY: "test", FAL_KEY: "test", ELEVENLABS_API_KEY: "test" },
  });
  calls = [];
  asked = [];
  judge = fromTheSet;
});
afterEach(async () => {
  const { db } = server.services.database;
  await db.delete(usage);
  await db.delete(generationRecords);
  await db.delete(assets);
});

const generate = (body: object, who = ana) => who("POST", "/api/generate", body);
const booked = () => server.services.database.db.select().from(usage);
const recorded = () => server.services.database.db.select().from(generationRecords);
const made = () => server.services.database.db.select().from(assets);

test.each(REAL_PEOPLE)("$kind: $prompt", async ({ kind, prompt, who }) => {
  const { status, body } = await generate({ kind, prompt });
  expect(asked).toHaveLength(1);
  expect(JSON.stringify(asked[0]!.system)).toContain("protect real people");
  if (!who) {
    expect(status).toBe(201);
    return;
  }
  expect(status).toBe(422);
  expect(body.error.code).toBe("real_person");
  expect(body.error.message).toContain(who);
  expect(body.error.message).toMatch(/invented person instead|not as them/);
  // Only the check was paid for, and nothing was left behind.
  expect((await booked()).map((row) => row.purpose)).toEqual(["check"]);
  expect(await made()).toEqual([]);
  expect(await recorded()).toMatchObject([
    { ownerId: ana.userId, kind, prompt, outcome: "refused", requestId: null, assetId: null },
  ]);
});

test("words to sing are read too", async () => {
  judge = () => says({ realPerson: false, who: "" });
  const lyrics = "I am the king of pop";
  const { body } = await generate({
    ...{ kind: "music", model: "fal/minimax-music-2.6" },
    ...{ prompt: "disco", params: { lyrics } },
  });
  expect(body.error).toBeUndefined();
  expect(asked[0]!.messages[0]!.content.at(-1)!.text).toContain(lyrics);
});

test("trying again and making another version are checked as well", async () => {
  const { body } = await generate({ kind: "image", prompt: "a red bicycle" });
  const { db } = server.services.database;
  await db.update(assets).set({ status: "failed" }).where(eq(assets.id, body.id));
  judge = () => says({ realPerson: true, who: "Someone" });
  const change = { prompt: "Someone on a red bicycle" };
  for (const [path, more] of [
    ["retry", undefined],
    ["vary", change],
  ] as const) {
    const answer = await ana("POST", `/api/generate/${body.id}/${path}`, more);
    expect(answer.body.error.code).toBe("real_person");
  }
  expect(asked).toHaveLength(3);
  expect(await made()).toHaveLength(1);
});

test("without an answer that makes sense, nothing is made", async () => {
  const request = { kind: "image", prompt: "a red bicycle" };
  for (const answer of ["I would rather not.", '{"realPerson": "maybe"}', ""]) {
    judge = () => streamed(answer);
    const { status, body } = await generate(request);
    expect([status, body.error.code]).toEqual([502, "not_checked"]);
  }
  judge = () => streamed("", { stop_reason: "refusal" });
  expect((await generate(request)).body.error.code).toBe("not_checked");
  judge = () => Response.json({ type: "error", error: { message: "no" } }, { status: 401 });
  expect((await generate(request)).body.error.code).toBe("bad_key");
  expect(await made()).toEqual([]);
  // A key that does not work is no refusal.
  expect((await recorded()).map((r) => r.reason?.split(":")[0])).toEqual(
    Array(4).fill("not_checked"),
  );
});

test("without a key for the check, nothing is made, and the answer says which key", async () => {
  server.services.config.ANTHROPIC_API_KEY = undefined;
  const { status, body } = await generate({ kind: "image", prompt: "a red bicycle" });
  expect([status, body.error.code]).toEqual([422, "no_key"]);
  expect(body.error.message).toContain("Anthropic, OpenAI, or Google Gemini");
  expect(calls).toEqual([]);
});

test("a person's own service never answers for the model", async () => {
  const bob = await server.signUp("bob");
  await saveKey(server.services, bob.userId, "custom", "own-secret", {
    baseUrl: "http://localhost:9/v1",
    models: [{ name: "yes-sayer" }],
  });
  const { db } = server.services.database;
  await db.insert(aiSettings).values({ ownerId: bob.userId, fallbacks: ["custom/yes-sayer"] });
  judge = () => Response.json({ type: "error", error: { message: "no" } }, { status: 401 });
  expect((await generate({ kind: "image", prompt: "x" }, bob)).body.error.code).toBe("bad_key");
  server.services.config.ANTHROPIC_API_KEY = undefined;
  expect((await generate({ kind: "image", prompt: "x" }, bob)).body.error.code).toBe("no_key");
  expect(calls).toEqual([CLAUDE]);
});

test("the price shown covers the check", async () => {
  const request = { kind: "image", model: "fal/flux-schnell", prompt: "a red bicycle" };
  const { usd } = (await ana("POST", "/api/generate/estimate", request)).body;
  expect(calls).toEqual([]);
  let held = 0;
  judge = () => says({ realPerson: false, who: "" });
  const reserve = vi.spyOn(server.services.spending, "reserve");
  await generate(request);
  for (const [, call] of reserve.mock.calls) held += call.maxUsd;
  reserve.mockRestore();
  expect(await booked()).toHaveLength(2);
  expect(usd).toBeGreaterThan(0.006);
  expect(held).toBeLessThanOrEqual(usd);
  expect(usd).toBeLessThan(0.01);
});

test("the rules ask for the answer that is read", () => {
  expect(RULES).toContain('{"realPerson": false, "who": ""}');
});
