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

const orderFox = (more = "", signal?: AbortSignal) =>
  server.services.generate.start(
    { ownerId, purpose: "image" },
    GenerateRequest.parse({ kind: "image", prompt: `a fox ${more}` }),
    undefined,
    signal,
  );
const files = (projectId?: string) => server.services.assets.list(ownerId, { projectId });

test("many checks at once start one program at a time", async () => {
  mostAtOnce = 0;
  const orders = () => Promise.all([1, 2, 3, 4].map((i) => orderFox(String(i))));
  await actAs(null, orders, true);
  expect(asked).toHaveLength(4);
  expect(mostAtOnce).toBe(1);
});

test("an order does not wait behind long questions", async () => {
  const { ai } = server.services;
  const stop = new AbortController();
  // The stand-in program takes its time with these rules only.
  const rules = 'You protect real people "code": "a"';
  const request = [JSON.stringify({ words: "runs for ever" })];
  const long = { model: LINKED, rules, request, signal: stop.signal };
  await actAs(
    null,
    async () => {
      const questions = [1, 2, 3].map(() => ai.askLinked(ownerId, long).catch(() => "stopped"));
      await until(async () => asked.length === 2);
      const quick = AbortSignal.timeout(10_000);
      expect((await orderFox("beside a video", quick)).status).toBe("processing");
      stop.abort();
      expect(await Promise.all(questions)).toEqual(["stopped", "stopped", "stopped"]);
    },
    true,
  );
});

test("a call that is given up while it is checked orders nothing, so a second one is the only one", async () => {
  const before = (await files()).length;
  const order = async () => {
    const giveUp = new AbortController();
    const first = orderFox("that runs for ever", giveUp.signal);
    // One is being checked, and the next one waits for its turn.
    const second = orderFox("in line", giveUp.signal);
    await until(async () => asked.length === 1);
    giveUp.abort(new Error("The program left."));
    const [left, waited] = await Promise.allSettled([first, second]);
    expect(String((left as PromiseRejectedResult).reason)).toContain("The program left.");
    expect(waited.status).toBe("rejected");
    await orderFox("again");
  };
  await actAs(null, order, true);
  expect((await files()).length).toBe(before + 1);
}, 20_000);

test("what is being checked when Stop is pressed is not ordered", async () => {
  const projectId = await newProject();
  const { id: chatId } = (await ana("POST", "/api/chats", { projectId })).body;
  const url = `/api/chats/${chatId}`;
  const last = async () => (await ana("GET", url)).body.messages.at(-1);
  const linked = server.services.ai.linked!;
  const real = vi.mocked(linked.answer).getMockImplementation()!;
  vi.mocked(linked.answer).mockImplementationOnce(async (owner, question) => {
    await ana("POST", `${url}/messages/${(await last()).id}/stop`, {});
    // The stop reaches it at the last moment, and the check says yes all the same.
    await until(async () => question.signal?.aborted, 3000).catch(() => {});
    return real(owner, { ...question, signal: undefined });
  });
  tool = { name: "generate_media", input: fox };
  const message = { text: "Make a fox", model: "openrouter/some/model" };
  expect((await ana("POST", `${url}/messages`, message)).status).toBe(201);
  const answer = await until(async () => {
    const now = await last();
    return now.status === "stopped" && now.context?.stopped && now;
  }, 20_000);
  expect(asked).toEqual(["local/claude-code/haiku"]);
  expect(await files(projectId)).toEqual([]);
  expect(JSON.stringify(answer.parts)).not.toContain("Not made");
});

test("an answer from before an update says to try again, and that works", async () => {
  const { jobs } = server.services;
  const chat = (await ana("POST", "/api/chats", { projectId: await newProject() })).body;
  const url = `/api/chats/${chat.id}`;
  const ended = () =>
    until(async () => {
      const last = (await ana("GET", url)).body.messages.at(-1);
      return !["queued", "running"].includes(last.status) && last;
    }, 20_000);
  // Its job was saved by a server that did not write down where it was asked from.
  const enqueue = jobs.enqueue.bind(jobs);
  const old = vi
    .spyOn(jobs, "enqueue")
    .mockImplementationOnce((input, tx) => enqueue({ ...input, askedHere: false }, tx));
  await ana("POST", `${url}/messages`, { text: "Hello", model: LINKED });
  const failed = await ended();
  old.mockRestore();
  expect([failed.status, failed.error]).toEqual([
    "failed",
    "Claude Code answers only on the computer that runs Picassio. If this is that computer, try again. If not, pick another model.",
  ]);
  expect((await ana("POST", `${url}/messages/${failed.id}/retry`, {})).status).toBe(200);
  expect(await ended()).toMatchObject({ status: "done", error: null });
});
