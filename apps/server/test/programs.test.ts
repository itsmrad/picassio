import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AssetRef, Op, type OpInput, projectDurationMs } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, aroundEach, beforeAll, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { PER_MINUTE } from "../src/access/limits.ts";
import { harmless } from "../src/agent/programs.ts";
import { Assets } from "../src/assets/service.ts";
import { budgets, chatMessages } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { whatIsReady } from "../src/generate/ready.ts";
import { GenerateRequest } from "../src/generate/request.ts";
import { testServer, until } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-program.mjs", import.meta.url));
const PROGRAMS = ["local/claude-code", "local/codex"];
// Stopping takes a few seconds, and starting a program takes long on a busy computer.
vi.setConfig({ testTimeout: 30_000 });
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  process.env.ANTHROPIC_API_KEY = "sk-of-the-server";
  server = await testServer({ LOCAL_AGENTS: "true", CLAUDE_PATH: FAKE, CODEX_PATH: FAKE });
  Object.assign(PER_MINUTE, { generate: 1000 });
  ana = await server.signUp("ana");
  await server.services.jobs.start(3);
});
// The tests ask as the person at this computer, unless a request says otherwise.
aroundEach((run) => actAs(null, run, true));
afterAll(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  await server.close();
});

/** Ten seconds of video, and a chat about it. */
async function newChat() {
  const { projects, assets } = server.services;
  const ownerId = ana.userId;
  const project = await projects.create(ownerId, "Talk");
  const asset = await assets.create({
    ...{ ownerId, projectId: project.id, kind: "video", name: "talk.mp4", status: "ready" },
    ...{ source: "upload", mime: "video/mp4", durationMs: 10_000, width: 1920, height: 1080 },
  });
  const clip = { type: "video", id: "clip_aaa111", assetId: asset.id } as const;
  const ops: OpInput[] = [
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
    { type: "clip.add", trackId: "trk_main", clip: { ...clip, startMs: 0, durationMs: 10_000 } },
  ];
  const byHand = (changes: OpInput[]) =>
    projects.commit({
      ...{ projectId: project.id, ownerId, author: "user", label: "By hand" },
      ops: changes.map((op) => Op.parse(op)),
    });
  await byHand(ops);
  const chat = (await ana("POST", "/api/chats", { projectId: project.id })).body;
  const ask = (model: string, plan: object[], more = {}) =>
    ana("POST", `/api/chats/${chat.id}/messages`, {
      text: `Do this: PLAN${JSON.stringify(plan)}`,
      model,
      ...more,
    });
  const last = async () => (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
  const answered = () =>
    until(async () => {
      const message = await last();
      return !["queued", "running"].includes(message.status) && message;
    }, 20_000);
  const seconds = async () =>
    projectDurationMs((await projects.get(project.id, ownerId)).doc) / 1000;
  const url = (id: string, action: string) => `/api/chats/${chat.id}/messages/${id}/${action}`;
  return { project, chat, ask, last, answered, seconds, byHand, url };
}
const cut = (from: number, to: number) => ({ tool: "cut", input: { ranges: [{ from, to }] } });
const textOf = (message: { parts: { type: string; text?: string }[] }) =>
  message.parts.map((p) => p.text ?? "").join("\n");
const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test.each(PROGRAMS)("%s edits through the chat, and its answer is one undo", async (model) => {
  const { project, ask, answered, seconds } = await newChat();
  await ask(model, [{ say: "I will trim it." }, cut(0, 3), cut(0, 1), { say: "Four are gone." }]);
  const answer = await answered();
  expect(answer).toMatchObject({ status: "done", error: null, model, costUsd: null });
  expect(answer.parts).toMatchObject([
    { type: "text", text: "I will trim it." },
    { type: "tool", name: "cut", status: "done", said: "Cut 0:00 to 0:03, now 0:07 long" },
    { type: "tool", name: "cut", status: "done" },
    { type: "text", text: "Four are gone." },
  ]);
  expect(await seconds()).toBe(6);
  await ana("POST", `/api/projects/${project.id}/undo`, {});
  expect(await seconds()).toBe(10);
});

test.each(PROGRAMS)("%s gets none of our secrets, and none of its own tools", async (model) => {
  const { ask, answered } = await newChat();
  await ask(model, [{ say: "Hello." }]);
  await answered();
  await ask(model, [{ show: true }]);
  const { args, env, prompt } = JSON.parse(textOf(await answered()));
  expect(env).toContain("PATH");
  expect(env.join()).not.toMatch(/ANTHROPIC|SECRET|ENCRYPTION|DATABASE|AWS|FAL_KEY/);
  // Other people on the computer can read arguments, but not the environment.
  expect(args.join(" ")).not.toMatch(/Bearer [\w-]{20}/);
  if (model === "local/codex") {
    expect(args.join(" ")).toContain("--ignore-user-config --ignore-rules --sandbox read-only");
    expect(args.join(" ")).toContain("--disable shell_tool --disable unified_exec");
  } else {
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
  }
  // It remembers nothing itself, so what was said before comes with the request.
  expect(prompt).toMatch(/<conversation>\nUser: Do this[\s\S]*You: Hello\.\n<\/conversation>/);
});

test("a plan with nothing to pay says who does the work, and a long one is not cut short", async () => {
  const { chat, ask, answered } = await newChat();
  const lines = [{ label: "Story", text: "Drawn scenes about rice." }];
  await ask(PROGRAMS[0]!, [{ tool: "show_plan", input: { lines, make: [] } }]);
  const first = await answered();
  const { offer, id: partId } = first.parts[0];
  expect(offer).toMatchObject({ kind: "plan", items: [], usd: 0, upToUsd: 0 });
  expect(offer.free).toBe("Script, scenes, captions, and library music: your Claude Code plan");
  const yes = { accept: true, partId, upToUsd: 0 };
  const url = `/api/chats/${chat.id}/messages/${first.id}/offer`;
  expect((await ana("POST", url, yes)).status).toBe(200);
  await answered();
  const { messages } = (await ana("GET", `/api/chats/${chat.id}`)).body;
  expect(messages.at(-2).parts[0].text).toBe("Yes, make it.");

  const reads = ["read_project", "read_transcript"].map((tool) => ({ tool, input: {} }));
  const sent = vi.spyOn(server.services.events, "publish");
  await ask(PROGRAMS[0]!, [...Array(30).fill(reads).flat(), { say: "All of it is done." }]);
  const long = await answered();
  expect(long).toMatchObject({ status: "done", error: null });
  expect(long.parts.filter((p: { status?: string }) => p.status === "done")).toHaveLength(60);
  // Each step is sent by itself, not with all those before it.
  const sizes = sent.mock.calls
    .filter(([event]) => event.type === "chat.step")
    .map(([{ data }]) => JSON.stringify(data).length);
  expect(sizes).toHaveLength(120);
  expect(Math.max(...sizes)).toBeLessThan(10_000);
  sent.mockRestore();
}, 60_000);

test("without a key for it, the program checks requests for real people, apart from the chat", async () => {
  const { generate, config, ai } = server.services;
  const ownerId = ana.userId;
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 500 }));
  const keys = { FAL_KEY: config.FAL_KEY, ANTHROPIC_API_KEY: config.ANTHROPIC_API_KEY };
  Object.assign(config, { FAL_KEY: "test", ANTHROPIC_API_KEY: undefined });
  const asks = vi.spyOn(ai, "model");
  try {
    const order = (prompt: string) =>
      generate.start(
        { ownerId, purpose: "image" },
        GenerateRequest.parse({ kind: "image", prompt }),
      );
    expect((await whatIsReady(server.services, ownerId)).image.problem).toBeUndefined();
    await expect(order("Asha Rao waves")).rejects.toThrow("a real person (Asha Rao)");
    await expect(order("something unclear")).rejects.toThrow("could not check this");
    expect((await order("a clay fox")).status).toBe("processing");
    const input = GenerateRequest.parse({ kind: "image", prompt: "a fox" });
    expect((await generate.price(input, ownerId)).check).toEqual({ usualUsd: 0, mostUsd: 0 });
    expect(asks).not.toHaveBeenCalled();
  } finally {
    Object.assign(config, keys);
    asks.mockRestore();
    vi.unstubAllGlobals();
  }
});

test("a program that asks the same again and again is told to end", async () => {
  const { ask, answered } = await newChat();
  await ask(PROGRAMS[0]!, [
    ...Array(22).fill({ tool: "read_project", input: {} }),
    { say: "Bye." },
  ]);
  const { status, parts } = await answered();
  expect(status).toBe("done");
  expect(parts.filter((p: { type: string }) => p.type === "tool")).toHaveLength(20);
});

test("stopping ends the program, even one that does not listen, and keeps its edits", async () => {
  const { ask, last, answered, seconds, url } = await newChat();
  const { answer } = (await ask(PROGRAMS[0]!, [cut(0, 3), { show: true }, { hangs: true }])).body;
  const shown = await until(async () => {
    const text = textOf(await last());
    return text.endsWith("}") && JSON.parse(text.slice(text.indexOf("{")));
  });
  expect(isRunning(shown.pid)).toBe(true);
  await ana("POST", url(answer.id, "stop"));
  expect(await answered()).toMatchObject({ status: "stopped" });
  expect(isRunning(shown.pid)).toBe(false);
  expect(await seconds()).toBe(7);
});

test("an answer is done when the program says so, even if it does not leave", async () => {
  const { ask, answered } = await newChat();
  const started = Date.now();
  await ask(PROGRAMS[0]!, [{ say: "Done." }, { lingers: true }]);
  expect(await answered()).toMatchObject({ status: "done", error: null });
  await ask(PROGRAMS[1]!, [{ say: "Done." }, { leavesBehind: true }]);
  expect(await answered()).toMatchObject({ status: "done", error: null });
  expect(Date.now() - started).toBeLessThan(15_000);
});

test("an edit that is under way when the program ends is part of the answer", async () => {
  const { ask, answered, seconds } = await newChat();
  const { projects } = server.services;
  const commit = projects.commit.bind(projects);
  let saved = 0;
  const slow = vi.spyOn(projects, "commit").mockImplementation(async (input) => {
    await new Promise((r) => setTimeout(r, 700));
    const result = await commit(input);
    saved = Date.now();
    return result;
  });
  await ask(PROGRAMS[0]!, [{ ...cut(0, 3), leaves: true }]);
  const answer = await answered();
  slow.mockRestore();
  expect(saved).toBeGreaterThan(0);
  expect(answer.status).toBe("failed");
  expect(answer.parts).toMatchObject([{ type: "tool", name: "cut", status: "done" }]);
  expect(await seconds()).toBe(7);
});

test("text from a video cannot name files or skills for the program to load", () => {
  expect(harmless('talk @/home/me/a.txt, @~/b, @"c d", @../e, $skill, $3d-skill')).toBe(
    'talk @ /home/me/a.txt, @ ~/b, @ "c d", @ ../e, $ skill, $ 3d-skill',
  );
  const usual = "Mail me@example.com, follow @rice, and pay $5 or $1,200.50.";
  expect(harmless(usual)).toBe(usual);
});

test("our tools are never reached through a proxy", async () => {
  vi.stubEnv("HTTP_PROXY", "http://127.0.0.1:9");
  vi.stubEnv("NO_PROXY", "example.com");
  try {
    const { ask, answered } = await newChat();
    await ask(PROGRAMS[0]!, [{ show: true }]);
    const { noProxy } = JSON.parse(textOf(await answered()));
    expect(noProxy).toEqual(["example.com,127.0.0.1", "example.com,127.0.0.1"]);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("an edit planned before the user's own change is refused", async () => {
  const { ask, answered, seconds } = await newChat();
  await ask(PROGRAMS[0]!, [
    { ...cut(0, 3), input: { ...cut(0, 3).input, revision: 0 }, repeat: true },
    { tool: "read_project" },
    cut(0, 1),
  ]);
  const answer = await answered();
  expect(textOf(answer)).toContain("so this edit was not made. Call read_project");
  expect(answer.parts.map((p: { status?: string }) => p.status)).toEqual([
    ...["failed", undefined, "done", "done"],
  ]);
  expect(await seconds()).toBe(9);
});

test("suggested edits wait for a yes", async () => {
  const { ask, answered, seconds, url } = await newChat();
  await ask(PROGRAMS[1]!, [cut(0, 3)], { mode: "propose" });
  const answer = await answered();
  expect(answer.proposal).toMatchObject({ status: "open", labels: ["Cut 0:00 to 0:03"] });
  expect(await seconds()).toBe(10);
  await ana("POST", url(answer.id, "proposal"), { accept: true });
  expect(await seconds()).toBe(7);
});

test.each([
  [{ fails: "You've hit your usage limit." }, "subscription_limit", "Try again later"],
  [{ fails: "Not logged in. Please run /login" }, "signed_out", "sign in"],
  [{ fails: "secret detail" }, "program_failed", "stopped before it was done"],
  [{ dies: true }, "program_failed", "stopped before it was done"],
  [{ fails: "Your subscription has ended." }, "no_subscription", "plan has ended"],
  [{ fails: "To use this with your plan, upgrade to Plus" }, "no_subscription", "plan has ended"],
])("a program that cannot go on says why: %j", async (step, code, words) => {
  for (const model of PROGRAMS) {
    const { ask, answered } = await newChat();
    await ask(model, [step]);
    const answer = await answered();
    expect(answer).toMatchObject({ status: "failed", errorCode: code });
    expect(answer.error).toContain(words);
    expect(answer.error).not.toContain("secret detail");
  }
});

test("a program that brings tools of its own is stopped", async () => {
  const { ask, answered, seconds } = await newChat();
  await ask(PROGRAMS[0]!, [{ ownTools: ["Bash"] }, { hangs: true }]);
  expect(await answered()).toMatchObject({ status: "failed", errorCode: "other_tools" });
  expect(await seconds()).toBe(10);
});

test("the list says whose money it is, and why a program cannot answer", async () => {
  const list = async () => {
    const { models } = (await ana("GET", "/api/chats/models")).body;
    return PROGRAMS.map((id) => models.find((m: { id: string }) => m.id === id));
  };
  // What the provider said last stays in the list until the program answers again.
  for (const model of PROGRAMS) {
    const { ask, answered } = await newChat();
    await ask(model, [{ fails: "Your subscription has ended." }]);
    await answered();
    expect((await list())[PROGRAMS.indexOf(model)].unavailable).toContain("plan has ended");
    await ask(model, []);
    await answered();
  }
  expect(await list()).toMatchObject([
    {
      id: PROGRAMS[0],
      label: "Claude Code",
      ...{ typicalUsd: null, paidBy: "subscription", unavailable: null },
    },
    { id: PROGRAMS[1], paidBy: "subscription", unavailable: null },
  ]);
  const { config } = server.services;
  Object.assign(config, { CLAUDE_PATH: "/nowhere/claude", CODEX_PATH: "false" });
  try {
    const [claude, codex] = await list();
    expect(claude.unavailable).toBe("Claude Code is not installed on this computer.");
    expect(codex.unavailable).toContain("Codex is not signed in.");
    const { ask, answered } = await newChat();
    await ask(PROGRAMS[0]!, []);
    expect(await answered()).toMatchObject({ status: "failed", errorCode: "no_program" });
  } finally {
    Object.assign(config, { CLAUDE_PATH: FAKE, CODEX_PATH: FAKE });
  }
});

test("a model of Claude Code can be chosen, and one that the plan lacks does not stop the others", async () => {
  const { models } = (await ana("GET", "/api/chats/models")).body;
  const labels = models.filter((m: { paidBy: string }) => m.paidBy === "subscription");
  expect(labels.map((m: { label: string }) => m.label)).toEqual([
    ...["Claude Code", "Claude Code: Opus", "Claude Code: Sonnet", "Claude Code: Haiku", "Codex"],
  ]);
  const { ask, answered } = await newChat();
  const argsWith = async (model: string) => {
    await ask(model, [{ show: true }]);
    return JSON.parse(textOf(await answered())).args as string[];
  };
  const args = await argsWith(`${PROGRAMS[0]}/opus`);
  expect(args[args.indexOf("--model") + 1]).toBe("opus");
  expect(await argsWith(PROGRAMS[0]!)).not.toContain("--model");
  expect((await ask(`${PROGRAMS[0]}/--help`, [])).status).toBe(422);

  await ask(`${PROGRAMS[0]}/opus`, [{ fails: "Upgrade to use this model." }]);
  expect(await answered()).toMatchObject({ status: "failed", errorCode: "no_subscription" });
  const after = (await ana("GET", "/api/chats/models")).body.models;
  expect(after.filter((m: { unavailable: string }) => /plan has/.test(m.unavailable))).toEqual([]);
});

test("a limit of one model says so, and leaves the others alone", async () => {
  const { ask, answered } = await newChat();
  const fails = "You've hit your Opus limit · resets Dec 31, 10:19pm (UTC)";
  await ask(`${PROGRAMS[0]}/opus`, [{ fails }]);
  expect(await answered()).toMatchObject({
    errorCode: "subscription_limit",
    error:
      "Your plan allows no more Opus for now. It resets Dec 31, 10:19pm (UTC). Or pick another model.",
  });
  const { models } = (await ana("GET", "/api/chats/models")).body;
  const own = models.filter((m: { id: string }) => m.id.startsWith(PROGRAMS[0]!));
  expect(own.map((m: { unavailable: string }) => m.unavailable)).toEqual([null, null, null, null]);
});

test("the list says how much of the subscription is left, until it begins again", async () => {
  const limits = async () => {
    const { models } = (await ana("GET", "/api/chats/models")).body;
    return models.find((m: { id: string }) => m.id === `${PROGRAMS[0]}/sonnet`).limits;
  };
  const { ask, answered } = await newChat();
  await ask(PROGRAMS[0]!, [{ used: 0.62 }]);
  await answered();
  expect((await limits()).windows).toMatchObject([
    { id: "hours", used: 0.62 },
    { id: "week", used: 0.4 },
  ]);
  const { key } = (await ana("POST", "/api/api-keys", { name: "k", scopes: ["read"] })).body;
  const headers = { authorization: `Bearer ${key}` };
  const here = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
  const seen = await (await server.app.request("/api/chats/models", { headers }, here)).json();
  expect(seen.models).toContainEqual(
    expect.objectContaining({ id: PROGRAMS[0], unavailable: null }),
  );
  expect(seen.models.filter((m: { limits: object }) => m.limits)).toEqual([]);

  await ask(PROGRAMS[0]!, [{ used: 0.99, more: { resetsAt: 1 } }]);
  await answered();
  expect((await limits()).windows).toMatchObject([{ id: "week" }]);
});

test("the usual model is one that works now, Claude Code first, and nobody is sent for a key", async () => {
  const { config } = server.services;
  const { chat, ask, answered, url } = await newChat();
  const haiku = "anthropic/claude-haiku-5-5";
  const usual = async (headers = {}) =>
    (await ana("GET", "/api/chats/models", undefined, headers)).body.default;
  const elsewhere = { "x-forwarded-for": "203.0.113.7" };
  const key = config.ANTHROPIC_API_KEY;
  config.ANTHROPIC_API_KEY = "test";
  try {
    expect(await usual()).toBe(PROGRAMS[0]);
    expect(await usual(elsewhere)).toBe(haiku);
    config.CLAUDE_PATH = "false";
    expect(await usual()).toBe(haiku);

    config.ANTHROPIC_API_KEY = undefined;
    expect(await usual()).toBe(PROGRAMS[1]);
    config.CODEX_PATH = "/nowhere/codex";
    // Signed out, it says how to sign in. Without it, there is only the key to ask for.
    expect(await usual()).toBe(PROGRAMS[0]);
    config.CLAUDE_PATH = "/nowhere/claude";
    expect(await usual()).toBe(haiku);

    config.CLAUDE_PATH = FAKE;
    // The first message, sent before the list of models has loaded.
    const messages = `/api/chats/${chat.id}/messages`;
    const sent = await ana("POST", messages, { text: "Do this: PLAN[]" });
    expect(sent.body.answer.model).toBe(PROGRAMS[0]);
    expect(await answered()).toMatchObject({ status: "done", error: null });
    const refused = await ask(haiku, []);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({
      code: "not_connected",
      message: "This model is not connected, but Claude Code is. Pick Claude Code instead.",
    });
    // The same for an answer of a model whose key is gone since.
    const { db } = server.services.database;
    await db
      .update(chatMessages)
      .set({ model: haiku })
      .where(eq(chatMessages.id, sent.body.answer.id));
    const again = await ana("POST", url(sent.body.answer.id, "retry"), {});
    expect(again.body.error).toMatchObject({ code: "not_connected" });
  } finally {
    Object.assign(config, { ANTHROPIC_API_KEY: key, CLAUDE_PATH: FAKE, CODEX_PATH: FAKE });
  }
});

test("a chat stays with its program when that is gone, and never moves to another one", async () => {
  const { assets, chats, config, database } = server.services;
  const { project, chat, answered, last, url } = await newChat();
  const [claude, codex] = PROGRAMS;
  const say = (text: string) => ana("POST", `/api/chats/${chat.id}/messages`, { text });
  const cannot = { model: claude, status: "failed", errorCode: "no_program" };
  const key = config.ANTHROPIC_API_KEY;
  config.ANTHROPIC_API_KEY = undefined;
  try {
    await say("Do this: PLAN[]");
    expect(await answered()).toMatchObject({ model: claude, status: "done" });
    config.CLAUDE_PATH = "/nowhere/claude";
    // This is what a new chat would begin with.
    expect((await ana("GET", "/api/chats/models")).body.default).toBe(codex);

    await say("Do this: PLAN[]");
    const refused = await answered();
    expect(refused).toMatchObject(cannot);
    expect(refused.error).toContain("Claude Code is not installed");

    await ana("POST", url(refused.id, "retry"), {});
    expect(await answered()).toMatchObject({ ...cannot, id: refused.id });

    // It waited for a file, inside a plan that the person agreed to.
    const file = await assets.create({
      ...{ ownerId: ana.userId, projectId: project.id, kind: "image", name: "Fox" },
      ...{ status: "ready", source: "upload", mime: "image/png" },
    });
    const { db } = database;
    await db.insert(budgets).values({
      ...{ id: "bdg_stays", ownerId: ana.userId, chatId: chat.id, limitUsd: 0 },
    });
    await db
      .update(chatMessages)
      .set({ status: "done", waitsFor: [file.id] })
      .where(eq(chatMessages.id, refused.id));
    await chats.goOn(ana.userId);
    await until(async () => (await last()).id !== refused.id);
    expect(await answered()).toMatchObject(cannot);

    // The person can change it, and then that one stays.
    const changed = await ana("POST", `/api/chats/${chat.id}/messages`, {
      ...{ text: "Do this: PLAN[]", model: codex },
    });
    expect(changed.body.answer.model).toBe(codex);
    await answered();
    config.CLAUDE_PATH = FAKE;
    expect((await say("Do this: PLAN[]")).body.answer.model).toBe(codex);
    await answered();
  } finally {
    Object.assign(config, { ANTHROPIC_API_KEY: key, CLAUDE_PATH: FAKE });
  }
});

test("nobody else on the network can use the subscription", async () => {
  const { chat, ask, answered, url } = await newChat();
  await ask(PROGRAMS[0]!, []);
  const { id } = await answered();
  const from = async (
    address: string | undefined,
    path: string,
    body: object,
    headers: Record<string, string> = {},
  ) => {
    const response = await server.app.request(
      path,
      {
        method: "POST",
        headers: {
          cookie: ana.cookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
      },
      { incoming: { socket: { remoteAddress: address } } },
    );
    return response.status;
  };
  const messages = `/api/chats/${chat.id}/messages`;
  const question = { text: "PLAN[]", model: PROGRAMS[0] };
  expect(await from("192.0.2.7", messages, question)).toBe(403);
  // The first answer used it, so doing it again would too.
  expect(await from("192.0.2.7", url(id, "retry"), {})).toBe(403);
  // A connection that closed right after it asked no longer says whose it was.
  expect(await from(undefined, messages, question)).toBe(403);
  // A proxy or tunnel on this computer passes on what others ask.
  for (const name of ["x-forwarded-for", "forwarded", "x-real-ip"]) {
    expect(await from("127.0.0.1", messages, question, { [name]: "127.0.0.1" })).toBe(403);
  }
  expect(await from("::ffff:127.0.0.1", messages, question)).toBe(201);
  await answered();
});

test("programs run only when asked for, and never on a server for others", async () => {
  const folder = mkdtempSync(join(tmpdir(), "picassio-test-"));
  const load = (env: NodeJS.ProcessEnv) => () => loadConfig({ DATA_DIR: folder, ...env });
  const secrets = {
    AUTH_SECRET: "a".repeat(32),
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  };
  const production = { NODE_ENV: "production", ...secrets } as const;
  expect(load(production)).not.toThrow();
  expect(load({ ...production, LOCAL_AGENTS: "1" })).toThrow("only on your own computer");
  const outside = { APP_URL: "https://video.example.com", LOCAL_AGENTS: "1" };
  expect(load(outside)).toThrow("only on your own computer");
  expect(load({ LOCAL_AGENTS: "1" })).not.toThrow();
  expect(load({})().LOCAL_AGENTS).toBe(false);
  rmSync(folder, { recursive: true });

  const { ask } = await newChat();
  server.services.config.LOCAL_AGENTS = false;
  try {
    expect((await ask(PROGRAMS[0]!, [])).body.error.code).toBe("unknown_model");
    const { models } = (await ana("GET", "/api/chats/models")).body;
    expect(models.every((m: { paidBy: string }) => m.paidBy === "key")).toBe(true);
  } finally {
    server.services.config.LOCAL_AGENTS = true;
  }
});
