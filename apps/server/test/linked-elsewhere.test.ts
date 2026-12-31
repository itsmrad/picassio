import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { newId } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { TURN_JOB } from "../src/agent/chats.ts";
import { budgets, chatMessages, jobs as jobTable } from "../src/db/schema.ts";
import { GenerateRequest } from "../src/generate/request.ts";
import { saveKey, testServer, until } from "./helpers.ts";

/*
 * The linked Claude Code is the subscription of the person at this computer. Nobody who comes through a
 * proxy or a tunnel may use it, also not in work that is done later.
 */
const FAKE = fileURLToPath(new URL("./fixtures/fake-program.mjs", import.meta.url));
const passedOn = { "x-forwarded-for": "203.0.113.7" };
const LINKED = "local/claude-code/opus";
vi.setConfig({ testTimeout: 30_000 });
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let ownerId: string;
/** The models of the subscription that were asked. */
let asked: string[] = [];
let mostAtOnce = 0;
/** The first step of the next answer in the chat. */
let tool: { name: string; input: object } | undefined;
beforeAll(async () => {
  server = await testServer({ LOCAL_AGENTS: "true", CLAUDE_PATH: FAKE, CODEX_PATH: FAKE });
  Object.assign(server.services.config, { FAL_KEY: "test" });
  ana = await server.signUp("ana");
  ({ userId: ownerId } = ana);
  await saveKey(server.services, ownerId, "openrouter", "or-key");
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("openrouter.ai/api/v1/models")) return Response.json({ data: [someModel] });
    return url.includes("openrouter.ai") ? answer() : Response.json({}, { status: 500 });
  });
  const linked = server.services.ai.linked!;
  const real = linked.answer.bind(linked);
  let now = 0;
  vi.spyOn(linked, "answer").mockImplementation(async (owner, question) => {
    asked.push(question.model);
    mostAtOnce = Math.max(mostAtOnce, ++now);
    return real(owner, question).finally(() => now--);
  });
  await server.services.jobs.start(2);
});
afterEach(() => {
  asked = [];
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

const someModel = {
  ...{ id: "some/model", name: "Some", context_length: 200_000 },
  ...{ supported_parameters: ["tools"], pricing: { prompt: "0.000001", completion: "0.000001" } },
};
function answer() {
  const calls = tool && [
    {
      ...{ index: 0, id: "t1", type: "function" },
      function: { name: tool.name, arguments: JSON.stringify(tool.input) },
    },
  ];
  const parts = [
    { delta: { role: "assistant", ...(calls ? { tool_calls: calls } : { content: "Done." }) } },
    { delta: {}, finish_reason: calls ? "tool_calls" : "stop" },
  ].map((choice) => ({
    ...{ id: "c", model: "m", choices: [{ index: 0, finish_reason: null, ...choice }] },
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  }));
  tool = undefined;
  const lines = [...parts.map((part) => JSON.stringify(part)), "[DONE]"];
  return new Response(lines.map((line) => `data: ${line}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}
const fox = { kind: "image", prompt: "a clay fox", name: "Fox" };
const newProject = async () => (await server.services.projects.create(ownerId, "Fox")).id;

test("a whole video that names the linked model is refused", async () => {
  const projectId = await newProject();
  for (const models of [{ lead: LINKED }, { scenes: LINKED }, { reviewer: LINKED }]) {
    const brief = { projectId, brief: "Why the sky is blue", voice: "none", models };
    const { status, body } = await ana("POST", "/api/runs", brief, passedOn);
    expect([status, body.error?.code]).toEqual([403, "other_computer"]);
  }
  expect(await server.services.runs.list(ownerId, projectId)).toEqual([]);
  expect(asked).toEqual([]);
});

test("a run belongs to where it was last continued from", async () => {
  const { runs } = server.services;
  const projectId = await newProject();
  const brief = {
    projectId,
    brief: "Why the sky is blue",
    voice: "none",
    models: { lead: LINKED },
  };
  const { status, body } = await ana("POST", "/api/runs", brief);
  expect(status).toBe(201);
  const isHere = async () => {
    const { askedHere } = await runs.get(body.id, ownerId);
    const steps = await server.services.jobs.list(ownerId, projectId);
    return [askedHere, steps[0]!.askedHere];
  };
  expect(await isHere()).toEqual([true, true]);
  await ana("POST", `/api/runs/${body.id}/cancel`, {});
  await until(async () => (await runs.get(body.id, ownerId)).status === "cancelled");
  const again = await ana("POST", `/api/runs/${body.id}/resume`, {}, passedOn);
  expect(again.status).toBe(200);
  expect(await isHere()).toEqual([false, false]);
  await ana("POST", `/api/runs/${body.id}/cancel`, {});
});

test("a chat with another model cannot reach it through what the answer makes", async () => {
  const chat = (await ana("POST", "/api/chats", { projectId: await newProject() })).body;
  const ask = async (more?: Record<string, string>) => {
    tool = { name: "generate_media", input: fox };
    const message = { text: "Make a fox", model: "openrouter/some/model" };
    const sent = await ana("POST", `/api/chats/${chat.id}/messages`, message, more);
    expect(sent.status).toBe(201);
    return until(async () => {
      const last = (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
      return !["queued", "running"].includes(last.status) && last;
    }, 20_000);
  };
  const [step] = (await ask(passedOn)).parts;
  expect(step.status).toBe("failed");
  expect(step.summary).toContain("Add a key for Anthropic, OpenAI, or Google Gemini");
  expect(asked).toEqual([]);
  // The same from here is checked by it.
  await ask();
  expect(asked).toEqual(["local/claude-code/haiku"]);
});

test("an API key cannot reach it at /mcp", async () => {
  const scopes = ["read", "edit", "generate"];
  const { key } = (await ana("POST", "/api/api-keys", { name: "Laptop", scopes })).body;
  const project = await newProject();
  const make = async (more: Record<string, string>) => {
    const client = new Client({ name: "test", version: "1" });
    const env = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
        fetch: async (url, init) => server.app.request(String(url), init, env),
        requestInit: { headers: { authorization: `Bearer ${key}`, ...more } },
      }),
    );
    const { content } = await client.callTool({
      ...{ name: "generate_media", arguments: { project, ...fox } },
    });
    return JSON.stringify(content);
  };
  expect(await make(passedOn)).toContain("Add a key for Anthropic, OpenAI, or Google Gemini");
  expect(asked).toEqual([]);
  await make({});
  expect(asked).toEqual(["local/claude-code/haiku"]);
});

test("a job that is tried again belongs to who asked last, and nobody means no", async () => {
  const { ai, jobs, database } = server.services;
  const input = { type: "asset.stock", ownerId, payload: {} };
  const job = await actAs(null, () => jobs.enqueue(input), true);
  expect(job.askedHere).toBe(true);
  await database.db.update(jobTable).set({ status: "failed" }).where(eq(jobTable.id, job.id));
  expect((await ana("POST", `/api/jobs/${job.id}/retry`, {}, passedOn)).status).toBe(200);
  expect((await jobs.get(job.id, ownerId)).askedHere).toBe(false);
  await jobs.cancelById(job.id).catch(() => {});

  expect((await jobs.enqueue({ ...input, type: "nobody" })).askedHere).toBe(false);
  await expect(ai.model({ ownerId, purpose: "script" }, LINKED)).rejects.toThrow(
    "Claude Code answers only on the computer that runs Picassio.",
  );
});

test("a chat that goes on by itself stays where it was asked from", async () => {
  const { assets, chats, database, jobs } = server.services;
  const { db } = database;
  for (const isHere of [true, false]) {
    const projectId = await newProject();
    const chat = await chats.create(ownerId, projectId);
    const file = await assets.create({
      ...{ ownerId, projectId, kind: "image", name: "Fox", status: "ready" },
      ...{ source: "upload", mime: "image/png" },
    });
    const input = { type: "nobody", ownerId, projectId, payload: {} };
    const job = await actAs(null, () => jobs.enqueue(input), isHere);
    await db.insert(chatMessages).values({
      ...{ id: newId("msg"), chatId: chat.id, role: "assistant", model: "openrouter/some/model" },
      ...{ jobId: job.id, waitsFor: [file.id] },
    });
    await db.insert(budgets).values({ id: newId("bdg"), ownerId, chatId: chat.id, limitUsd: 0 });
    // Whoever ends the last job does not matter.
    await actAs("key_other", () => chats.goOn(ownerId), !isHere);
    const [next] = await jobs.list(ownerId, projectId, TURN_JOB);
    expect(next).toMatchObject({ askedHere: isHere, keyId: null });
  }
});

test("many checks at once start two programs at a time", async () => {
  mostAtOnce = 0;
  const order = (_: unknown, i: number) =>
    server.services.generate.start(
      { ownerId, purpose: "image" },
      GenerateRequest.parse({ kind: "image", prompt: `a fox ${i}` }),
    );
  await actAs(null, () => Promise.all(Array.from({ length: 6 }, order)), true);
  expect(asked).toHaveLength(6);
  expect(mostAtOnce).toBe(2);
});
