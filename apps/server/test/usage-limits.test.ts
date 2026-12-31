import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Limits, PER_MINUTE, takeWork } from "../src/access/limits.ts";
import { machineLimit, type UsageChoice } from "../src/access/usage-limits.ts";
import { SILENCE } from "../src/agent/programs.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { loadConfig } from "../src/env.ts";
import { fakeClaude } from "./fake-claude.ts";
import { saveKey, testServer, until } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-program.mjs", import.meta.url));
const PROGRAM = "local/claude-code";
const SONNET = "anthropic/claude-sonnet-5-6";
vi.setConfig({ testTimeout: 60_000 });
type Person = Awaited<ReturnType<typeof server.signUp>>;
let server: Awaited<ReturnType<typeof testServer>>;
let claude: ReturnType<typeof fakeClaude>;
beforeAll(async () => {
  claude = fakeClaude();
  server = await testServer({ LOCAL_AGENTS: "true", CLAUDE_PATH: FAKE, CODEX_PATH: FAKE });
  await server.services.jobs.start(3, 100);
});
afterAll(() => server.close());

const NO_LIMIT = { steps: null, answers: null, exports: null, waiting: null, perMinute: null };
const programs = (own: Partial<UsageChoice["program"]["own"]>, stopAtPlanLeft?: number) => ({
  program: { level: "own", own: { ...NO_LIMIT, ...own }, stopAtPlanLeft: stopAtPlanLeft ?? null },
  money: {},
});
const money = (perMessage: number | null, perMonth: number | null) => ({
  program: {},
  money: { level: "own", own: { perMessage, perMonth } },
});
const choose = async (who: Person, choice: object, spendsRealMoney?: boolean) => {
  const saved = await who("PUT", "/api/usage-limits", { choice, spendsRealMoney });
  expect(saved.status).toBe(200);
};

/** A chat about an empty project. */
async function chatOf(who: Person, model = PROGRAM) {
  const { body: project } = await who("POST", "/api/projects", { name: "Talk" });
  const { body: chat } = await who("POST", "/api/chats", { projectId: project.id });
  const url = `/api/chats/${chat.id}`;
  const send = (plan: object[]) =>
    who("POST", `${url}/messages`, { text: `Do this: PLAN${JSON.stringify(plan)}`, model });
  const ended = () =>
    until(async () => {
      const answer = (await who("GET", url)).body.messages.at(-1);
      return !["queued", "running"].includes(answer.status) && answer;
    }, 50_000);
  const ask = async (plan: object[]) => {
    expect((await send(plan)).status).toBe(201);
    return ended();
  };
  return { project, send, ended, ask };
}
/** Two tools in turn, because the same call again and again is stopped for another reason. */
const reads = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    ...{ tool: i % 2 ? "progress" : "read_project", input: {} },
  }));
const stepsIn = (answer: { parts: { type: string; status?: string }[] }) =>
  answer.parts.filter((p) => p.type === "tool" && p.status === "done").length;

test("steps stop at the number that a person set, for that person only", async () => {
  const [ana, ben] = [await server.signUp("ana"), await server.signUp("ben")];
  await choose(ana, programs({ steps: 3 }));
  const [hers, his] = [await chatOf(ana), await chatOf(ben)];
  // Two more than she allows: the program hears so, and says what is done.
  const stopped = await hers.ask([...reads(5), { say: "Half is done." }]);
  expect(stopped).toMatchObject({
    ...{ status: "done", errorCode: "your_limit" },
    error: "Stopped at your limit of 3 steps. Change it in Settings.",
  });
  expect(stepsIn(stopped)).toBe(3);
  expect(stopped.parts.at(-1).text).toBe("Half is done.");
  // One that does not listen is ended.
  const deaf = await hers.ask([...reads(12), { say: "Never said." }]);
  expect(deaf.errorCode).toBe("your_limit");
  expect(JSON.stringify(deaf.parts)).not.toContain("Never said.");
  // The next message reads the limit again.
  await choose(ana, programs({ steps: 6 }));
  expect(await hers.ask(reads(5))).toMatchObject({ status: "done", errorCode: null });
  expect(stepsIn(await his.ask(reads(5)))).toBe(5);
});

test("a program has no limit until its owner sets one", { timeout: 120_000 }, async () => {
  const cy = await server.signUp("cy");
  const { body } = await cy("GET", "/api/usage-limits");
  expect(body).toMatchObject({
    choice: { program: { level: "unlimited", stopAtPlanLeft: null }, money: { level: "normal" } },
    hasPrograms: true,
  });
  const answer = await (await chatOf(cy)).ask([...reads(205), { say: "All is done." }]);
  expect(answer).toMatchObject({ status: "done", errorCode: null });
  expect(stepsIn(answer)).toBe(205);
  expect(answer.parts.at(-1).text).toBe("All is done.");
});

test("it stops when as much of the plan is left as the person wants to keep", async () => {
  const dan = await server.signUp("dan");
  const { ask } = await chatOf(dan);
  const plan = [{ used: 0.85 }, { waits: 3000 }, { say: "Never said." }];
  expect((await ask(plan)).errorCode).toBeNull();
  await choose(dan, programs({}, 20));
  const why = "Stopped because 20% or less of your plan is left. Change it in Settings.";
  // Known since the last answer, so the next does not even begin.
  const next = await ask(plan);
  expect(next).toMatchObject({ status: "done", errorCode: "your_limit", error: why, parts: [] });
  await choose(dan, programs({}, 10));
  const goes = await ask([{ used: 0.95 }, { waits: 3000 }, { say: "Never said." }]);
  expect(goes).toMatchObject({ status: "done", errorCode: "your_limit" });
  expect(JSON.stringify(goes.parts)).not.toContain("Never said.");
});

test("answers, exports, work, and requests a minute follow the choice too", async () => {
  const eve = await server.signUp("eve");
  await choose(eve, programs({ answers: 1 }));
  const [one, two] = [await chatOf(eve), await chatOf(eve)];
  await one.send([{ waits: 4000 }]);
  const refused = await two.send([{ say: "Hello." }]);
  expect(refused).toMatchObject({ status: 429, body: { error: { code: "your_limit" } } });
  expect(refused.body.error.message).toBe(
    "Stopped at your limit of 1 answer at the same time. Change it in Settings.",
  );
  await choose(eve, programs({}));
  const many = await Promise.all([1, 2, 3, 4].map(() => chatOf(eve)));
  const sent = await Promise.all(many.map((chat) => chat.send([{ say: "Hello." }])));
  expect(sent.map((r) => r.status)).toEqual([201, 201, 201, 201]);
  await Promise.all([one, ...many].map((chat) => chat.ended()));

  const { jobs } = server.services;
  const waits = { type: "smart.never", ownerId: eve.userId, payload: {} };
  const going = await jobs.enqueue(waits);
  await choose(eve, programs({ waiting: 1 }));
  const full = await two.ask([{ tool: "export_video", input: {} }]);
  expect(full.parts[0].why).toContain("your limit of 1 thing being made at the same time");
  await choose(eve, programs({ waiting: 2 }));
  const room = await two.ask([{ tool: "export_video", input: {} }]);
  expect(room.parts[0].summary).not.toContain("your limit");
  await jobs.cancel(going.id, eve.userId);

  const limits = new Limits();
  const take = () => takeWork(server.services, limits, eve.userId, "generate");
  const times = async (count: number) => {
    for (let i = 0; i < count; i++) expect(await take()).toBe(0);
  };
  await times(PER_MINUTE.generate + 10);
  await choose(eve, programs({ perMinute: 2 }));
  limits.forget(`generate:${eve.userId}`);
  await times(2);
  await expect(take()).rejects.toThrow("Stopped at your limit of 2 requests a minute.");
});

test("exports of one message stop at the choice, or not at all", async () => {
  const flo = await server.signUp("flo");
  const { project } = await chatOf(flo);
  const { services } = server;
  const tool = agentTools(services).find((t) => t.name === "export_video")!;
  const started = async (exports: number | null) => {
    await choose(flo, programs({ exports }));
    const session = await EditSession.open(services, {
      ...{ ownerId: flo.userId, projectId: project.id, groupId: crypto.randomUUID() },
      isProgram: true,
    });
    const files = Array.from({ length: 4 }, (_, i) => ({ id: String(i) }));
    vi.spyOn(session, "startedExports").mockResolvedValue(files as never);
    return tool.run(session, tool.input.parse({})).then(
      () => "started",
      (error: Error & { code?: string }) => error.code,
    );
  };
  expect(await started(4)).toBe("too_many_exports");
  expect(await started(5)).not.toBe("too_many_exports");
  expect(await started(null)).not.toBe("too_many_exports");
});

test("a silent program goes on while it works, and one that is dead is ended", async () => {
  const usual = { ...SILENCE };
  Object.assign(SILENCE, { lookEveryMs: 1500, mostLooks: 2 });
  try {
    const { ask } = await chatOf(await server.signUp("gus"));
    const thinking = await ask([{ thinks: 6000 }, { say: "Thought about it." }]);
    expect(thinking.parts.at(-1).text).toBe("Thought about it.");
    const dead = await ask([{ waits: 40_000 }, { say: "Never said." }]);
    expect(dead).toMatchObject({ status: "failed", errorCode: "too_slow" });
  } finally {
    Object.assign(SILENCE, usual);
  }
});

test("money never passes what a person set for a message and for a month", async () => {
  const { spending } = server.services;
  const [hal, ida] = [await server.signUp("hal"), await server.signUp("ida")];
  const { project } = await chatOf(hal);
  const call = { provider: "fal", model: "m" } as const;
  const pay = async (maxUsd: number, paidBy: "user" | "platform" = "user", who = hal) => {
    const session = await EditSession.open(server.services, {
      ...{ ownerId: hal.userId, projectId: project.id, groupId: "same" },
    });
    const context = who === hal ? session.mediaSpend : {};
    const about = { ownerId: who.userId, purpose: "image", ...context };
    return spending.reserve(about, { ...call, paidBy, maxUsd }).then(
      () => "paid",
      (error: { code: string }) => error.code,
    );
  };
  // Two thirds of it are for what is made, and one third for the answer.
  await choose(hal, money(0.6, 1));
  expect([await pay(0.3), await pay(0.15), await pay(0.1)]).toEqual(["paid", "run_limit", "paid"]);
  const { answerUsd } = await EditSession.open(server.services, {
    ...{ ownerId: hal.userId, projectId: project.id, groupId: "same" },
  });
  expect(answerUsd).toBeCloseTo(0.2);

  // 0.40 of the month is used. A higher limit for a message does not pass the one for the month.
  await choose(hal, money(null, 1));
  expect([await pay(0.7), await pay(0.5), await pay(0.2)]).toEqual([
    "your_limit",
    "paid",
    "your_limit",
  ]);
  // Somebody else's money has a limit of its own, and other people have theirs.
  expect([await pay(0.9, "platform"), await pay(0.2, "platform")]).toEqual([
    ...["paid", "platform_limit"],
  ]);
  expect(await pay(5, "user", ida)).toBe("paid");
});

test("without a limit for money the person says yes once, and an API key cannot", async () => {
  const jo = await server.signUp("jo");
  const free = money(null, null);
  const asked = await jo("PUT", "/api/usage-limits", { choice: free });
  expect(asked).toMatchObject({ status: 409, body: { error: { code: "needs_yes" } } });
  expect(asked.body.error.message).toContain("real money");
  await choose(jo, free, true);
  await choose(jo, { ...free, program: { level: "high" } });

  const scopes = ["read", "edit", "generate", "export"];
  const { body: made } = await jo("POST", "/api/api-keys", { name: "robot", scopes });
  for (const method of ["GET", "PUT"]) {
    const answer = await server.app.request("/api/usage-limits", {
      method,
      headers: { authorization: `Bearer ${made.key}`, "content-type": "application/json" },
      body: method === "PUT" ? JSON.stringify({ choice: free, spendsRealMoney: true }) : undefined,
    });
    expect(answer.status).toBe(403);
  }
});

test("a key's answer stops at the month's limit and says where to change it", async () => {
  const kim = await server.signUp("kim");
  await saveKey(server.services, kim.userId, "anthropic", "sk-ant-kim-0123456789");
  await choose(kim, money(1.5, 0.05));
  claude.will(["Hello."]);
  const answer = await (await chatOf(kim, SONNET)).ask([]);
  expect(answer).toMatchObject({ status: "failed", errorCode: "your_limit" });
  expect(answer.error).toBe("Stopped at your limit of $0.05 a month. Change it in Settings.");
  expect(claude.requests).toHaveLength(0);
});

test("whoever runs a server for others sets its limits, and a computer of one's own has none", () => {
  const config = (more: object) => loadConfig({ ...process.env, ...more } as never);
  const own = config({ LOCAL_AGENTS: "true" });
  const shared = config({ LOCAL_AGENTS: "false" });
  expect(machineLimit(own, undefined, 16)).toBe(Number.POSITIVE_INFINITY);
  expect(machineLimit(own, 5, 16)).toBe(5);
  expect(machineLimit(shared, undefined, 16)).toBe(16);
});
