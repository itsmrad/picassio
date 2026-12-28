import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { EditSession, mediaRun, type SessionOptions } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { LimitReached } from "../src/agent/tools/plan.ts";
import { budgets } from "../src/db/schema.ts";
import { saveKey, testServer } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

/** What the voices of a scene may cost, and who agrees to it. Nothing is really spoken here. */
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;

beforeAll(async () => {
  server = await testServer({ ANTHROPIC_API_KEY: "test", PLATFORM_LIMIT_USD: "1000" });
  ({ userId: ownerId } = await server.signUp("ana"));
  await saveKey(server.services, ownerId, "sarvam", "anas-own-sarvam-key-0123456789");
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const checked = findsNobody(String(input).split("?")[0]!, init);
    if (!checked) throw new Error(`Unexpected call to ${input}`);
    return checked;
  });
}, 60_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await server?.close();
});

const says = (text: string) => ({
  ...{ place: "yard", camera: { on: "ivy", size: "close" } },
  says: [{ who: "ivy", text }],
});
const STORY = {
  title: "The bone",
  cast: { ivy: { kind: "person" } },
  places: { yard: { ground: "grass", people: { ivy: { at: [0, 0], facing: 0 } } } },
  shots: [
    { id: "one", ...says("That bone is mine!") },
    { id: "two", ...says("Give it back to me now.") },
  ],
};

async function newStory(limitUsd?: number, options: Partial<SessionOptions> = {}) {
  const { chats, database, projects, scenes, spending } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Story");
  const id = `bdg_${crypto.randomUUID()}`;
  const budget = { id, limitUsd: limitUsd ?? 0, items: [], createdAt: new Date() };
  if (limitUsd !== undefined) {
    const { id: chatId } = await chats.create(ownerId, projectId);
    await database.db.insert(budgets).values({ ...budget, ownerId, chatId });
  }
  const groupId = crypto.randomUUID();
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId, ...(limitUsd !== undefined && { budget }), ...options },
  });
  const use = (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input), new AbortController().signal);
  };
  await use("scene", STORY);
  const [name] = /^[^:\n]+(?=: )/m.exec(
    (await use("scene_voices", { voices: {} })).text.replace(/^Voices:\n/, ""),
  )!;
  const speak = () => use("scene_voices", { voices: { ivy: name } });
  const voiced = async () => {
    const [scene] = await scenes.list(ownerId, projectId);
    return scene!.film.shots.filter((shot) => shot.says?.[0]?.voice).length;
  };
  return { session, speak, voiced, budget, run: mediaRun(groupId), spending };
}

test("no voice is made while a plan waits for the yes, and the list can still be read", async () => {
  const { speak, voiced, run, spending } = await newStory(undefined, { waitsForYes: true });
  await expect(speak()).rejects.toThrow("waits for a yes");
  expect(await voiced()).toBe(0);
  expect(await spending.runTotal(run)).toBe(0);
});

test("voices are paid from what the person agreed to, also when it is more than one message may spend", async () => {
  const { speak, voiced, budget, run, spending } = await newStory(3);
  const before = { ownerId, purpose: "video", runId: run, budgetId: budget.id };
  const call = { provider: "fal", model: "x", paidBy: "platform", maxUsd: 1.5 } as const;
  await spending.reserve(before, call);
  const { text } = await speak();
  expect(text).toContain("Making 2 voices for less than $0.01");
  expect(await voiced()).toBe(2);
  expect(await spending.budgetTotal(budget.id)).toBeGreaterThan(1.5);
});

test("at the limit all voices are refused together, with a button to go on", async () => {
  for (const [limitUsd, why] of [
    [0, "This costs money, and the plan did not."],
    [undefined, "Stopped at the limit of $1.00."],
  ] as const) {
    const { speak, voiced, budget, run, spending } = await newStory(limitUsd);
    if (limitUsd === undefined) {
      const call = { provider: "fal", model: "x", paidBy: "platform", maxUsd: 0.9999 } as const;
      await spending.reserve({ ownerId, purpose: "video", runId: run, runLimitUsd: 1 }, call);
    }
    const refused = await speak().catch((error) => error);
    expect(refused).toBeInstanceOf(LimitReached);
    expect(refused.message).toContain(why);
    const { offer } = refused as LimitReached;
    expect(offer).toMatchObject({ kind: "more", status: "open" });
    expect(offer.items).toMatchObject([{ kind: "voice", count: 2 }]);
    expect(offer.upToUsd).toBeGreaterThan(0);
    await expect(speak()).rejects.toThrow("the limit is reached");
    expect(await voiced()).toBe(0);
    expect(await spending.budgetTotal(budget.id)).toBe(0);
  }
});

test("without a service that can speak, it says what to add, and the film needs no voice", async () => {
  const { speak, session } = await newStory();
  await server.services.ai.keys.remove(ownerId, "sarvam");
  try {
    await expect(speak()).rejects.toThrow("Nothing here can make voices yet.");
    const scene = agentTools(server.services).find((t) => t.name === "scene")!;
    const { text } = await scene.run(session, scene.input.parse({ title: "Mine" }));
    expect(text).not.toContain("scene_voices");
  } finally {
    await saveKey(server.services, ownerId, "sarvam", "anas-own-sarvam-key-0123456789");
  }
});
