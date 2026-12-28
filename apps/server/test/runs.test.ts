import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { jobs as jobRows, projects } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import type { AppEvent } from "../src/events.ts";
import type { NewTask } from "../src/studio/runs.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let projectId: string;

/** How often each `run/task` ran, and how many ran at once. */
const calls = new Map<string, number>();
let now = 0;
let peak = 0;
/** Overrides how many parts a plan has. */
let planSize: number | undefined;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  projectId = (await ana("POST", "/api/projects", { name: "Video" })).body.id;
  const { runs, jobs, spending } = server.services;
  const count = (id: string) => {
    calls.set(id, (calls.get(id) ?? 0) + 1);
    return calls.get(id)!;
  };

  /** Adds up what it needs, as an assembler does. */
  runs.handle("add", async ({ run, task, outputs }) => {
    count(`${run.id}/${task.key}`);
    const all = await outputs<{ value: number }>("part:");
    return { output: { value: all.reduce((sum, r) => sum + r.output.value, 0) } };
  });
  runs.handle("part", async ({ run, task }) => {
    const times = count(`${run.id}/${task.key}`);
    peak = Math.max(peak, ++now);
    await wait(60);
    now--;
    return { output: { value: (task.input.value as number) * times } };
  });
  runs.handle("plan", async ({ task }) => {
    const parts = Array.from({ length: planSize ?? (task.input.count as number) }, (_, i) => ({
      key: `part:${i}`,
      kind: "part",
      title: `Part ${i}`,
      input: { value: 10 ** i },
    }));
    return {
      plan: { parts: parts.length },
      spawn: [
        ...parts,
        { key: "total", kind: "add", title: "Total", needs: parts.map((p) => p.key) },
      ],
      ...(task.input.review === true && { review: "Read the plan." }),
    };
  });
  runs.handle("fails", async ({ task }) => {
    if (count(`fails/${task.key}`) === 1) throw new AppError(422, "bad", "The brief is empty.");
    return undefined;
  });
  runs.handle("busy", async () => {
    const cause = new AppError(429, "rate_limit", "The model is busy.");
    throw new TypeError("Failed after 3 attempts.", { cause });
  });
  runs.handle("hangs", async ({ run, task, signal }) => {
    if (count(`${run.id}/${task.key}`) > 1) return { output: { value: 1 } };
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    return undefined;
  });
  runs.handle("pays", async ({ run, task, spend }) => {
    count(`${run.id}/${task.key}`);
    const call = { provider: "test", model: "m", paidBy: "user", maxUsd: 1 } as const;
    const reservation = await spending.reserve(spend("test"), call);
    await wait(30);
    await reservation.settle(0.4, {});
    return undefined;
  });
  runs.start();
  await jobs.start(2);
});
afterAll(async () => {
  server.services.runs.stop();
  await server.close();
});

const create = (tasks: NewTask[], extra = {}) =>
  server.services.runs.create({
    ownerId: ana.userId,
    projectId,
    input: {},
    budgetUsd: 1,
    maxParallel: 3,
    tasks,
    ...extra,
  });
const planned = (input = {}, extra = {}) =>
  create([{ key: "plan", kind: "plan", title: "Plan", input: { count: 5, ...input } }], extra);
const state = async (id: string) => (await ana("GET", `/api/runs/${id}`)).body;
const reach = (id: string, status: string) =>
  until(async () => {
    const run = await state(id);
    return run.status === status && run;
  }, 15_000);
const output = async (id: string, key: string) =>
  (await ana("GET", `/api/runs/${id}/tasks/${key}`)).body.output;

test("runs a growing graph in order, in parallel up to the limit, each task once", async () => {
  peak = 0;
  const { id } = await planned({ count: 9 });
  const run = await reach(id, "succeeded");
  expect(run.plan).toEqual({ parts: 9 });
  expect(run.tasks).toHaveLength(11);
  expect(await output(id, "total")).toEqual({ value: 111_111_111 });
  expect(peak).toBe(3);
  for (let i = 0; i < 9; i++) expect(calls.get(`${id}/part:${i}`)).toBe(1);
});

test("doing one part again repeats only that part and the total", async () => {
  const { id } = await planned();
  await reach(id, "succeeded");
  expect((await ana("POST", `/api/runs/${id}/redo`, { tasks: ["part:2"] })).status).toBe(200);
  await reach(id, "succeeded");
  expect(await output(id, "total")).toEqual({ value: 11_211 });
  expect(calls.get(`${id}/part:1`)).toBe(1);
  expect(calls.get(`${id}/total`)).toBe(2);
});

test("doing the plan again replaces the tasks it added", async () => {
  const { id } = await planned();
  await reach(id, "succeeded");
  planSize = 2;
  await ana("POST", `/api/runs/${id}/redo`, { tasks: ["plan"] });
  const run = await reach(id, "succeeded");
  expect(run.tasks.map((t: { key: string }) => t.key)).toEqual([
    "plan",
    "part:0",
    "part:1",
    "total",
  ]);
  planSize = undefined;
});

test("waits for the person after the plan, then continues", async () => {
  const { id } = await planned({ review: true });
  const run = await reach(id, "review");
  expect(run.message).toBe("Read the plan.");
  await wait(60);
  expect(calls.get(`${id}/part:0`)).toBeUndefined();
  await ana("POST", `/api/runs/${id}/resume`, {});
  await reach(id, "succeeded");
});

test("pauses at the budget and finishes when it is raised", async () => {
  const tasks = Array.from({ length: 6 }, (_, i) => ({
    key: `pay:${i}`,
    kind: "pays",
    title: `Pay ${i}`,
  }));
  const { id } = await create(tasks, { budgetUsd: 2 });
  const paused = await reach(id, "paused");
  expect(paused.spentUsd).toBeLessThanOrEqual(2);
  expect(paused.message).toContain("$2.00");
  // Money given back by finished calls was used before pausing.
  const done = paused.tasks.filter((t: { status: string }) => t.status === "succeeded").length;
  expect(done).toBe(3);
  const low = await ana("POST", `/api/runs/${id}/resume`, { budgetUsd: 1 });
  expect(low.body.error.code).toBe("budget_too_low");
  await ana("POST", `/api/runs/${id}/resume`, { budgetUsd: 10 });
  const run = await reach(id, "succeeded");
  expect(run.spentUsd).toBeCloseTo(2.4);
});

test("stops at once when cancelled, and can continue", async () => {
  const { id } = await create([{ key: "a", kind: "hangs", title: "A" }]);
  await until(async () => calls.get(`${id}/a`) === 1);
  const cancelled = (await ana("POST", `/api/runs/${id}/cancel`)).body;
  expect(cancelled.status).toBe("cancelled");
  await until(async () => {
    const rows = await server.services.jobs.list(ana.userId, projectId, "run.task");
    return rows.every((j) => j.status !== "running");
  });
  expect((await state(id)).status).toBe("cancelled");
  await ana("POST", `/api/runs/${id}/resume`, {});
  await reach(id, "succeeded");
});

test("says what failed, keeps the rest, and tries again on request", async () => {
  const { id } = await create([
    { key: "part:0", kind: "part", title: "Part", input: { value: 1 } },
    { key: "bad", kind: "fails", title: "The script" },
  ]);
  const run = await reach(id, "failed");
  expect(run.message).toBe("The script did not work: The brief is empty.");
  await ana("POST", `/api/runs/${id}/resume`, {});
  await reach(id, "succeeded");
  expect(calls.get(`${id}/part:0`)).toBe(1);
});

test("another worker continues when one dies", async () => {
  const { id } = await create([{ key: "a", kind: "hangs", title: "A" }]);
  await until(async () => calls.get(`${id}/a`) === 1);
  const jobId = (await state(id)).tasks[0].jobId;
  await server.services.database.db
    .update(jobRows)
    .set({ workerId: "someone else", leaseUntil: new Date(0) })
    .where(eq(jobRows.id, jobId));
  await reach(id, "succeeded");
  expect(calls.get(`${id}/a`)).toBe(2);
});

test("the same request twice makes one run, and only its owner sees it", async () => {
  const first = await planned({}, { idempotencyKey: "once" });
  const second = await planned({}, { idempotencyKey: "once" });
  expect(second.id).toBe(first.id);
  await reach(first.id, "succeeded");
  const bob = await server.signUp("bob");
  for (const [method, path] of [
    ["GET", ""],
    ["GET", "/tasks/plan"],
    ["POST", "/cancel"],
    ["POST", "/resume"],
    ["POST", "/redo"],
  ] as const) {
    const body = path === "/redo" ? { tasks: ["plan"] } : method === "POST" ? {} : undefined;
    expect((await bob(method, `/api/runs/${first.id}${path}`, body)).status).toBe(404);
  }
  expect((await bob("GET", `/api/runs?projectId=${projectId}`)).body).toEqual([]);
});

test("tells browsers about each step", async () => {
  const { events } = server.services;
  const since = await events.latestId(ana.userId);
  const { id } = await planned({ count: 2 });
  await reach(id, "succeeded");
  const seen: AppEvent[] = [];
  for await (const e of events.replay(ana.userId, projectId, since))
    if (e.type === "run" && e.data.id === id) seen.push(e);
  expect(seen.at(-1)!.data).toMatchObject({ status: "succeeded", total: 4, done: 4 });
  const changed = seen.flatMap((e) => e.data.changed as { key: string; status: string }[]);
  expect(changed).toContainEqual(expect.objectContaining({ key: "part:1", status: "started" }));
});

test("deleting a project for good deletes its runs", async () => {
  const other = (await ana("POST", "/api/projects", { name: "Gone" })).body.id;
  const { id } = await planned({}, { projectId: other });
  await reach(id, "succeeded");
  await server.services.database.db.delete(projects).where(eq(projects.id, other));
  expect((await ana("GET", `/api/runs/${id}`)).status).toBe(404);
});

test.each([
  { type: "run.task", heavy: false, most: 8 },
  { type: "run.heavy", heavy: true, most: 1 },
])(
  "one person's runs leave places for others, and still finish: $type",
  async (sort) => {
    const { runs, jobs, database } = server.services;
    let open = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    runs.handle("holds", () => opened.then(() => undefined), { heavy: sort.heavy });
    const steps = Array.from({ length: 10 }, (_, i) => ({
      ...{ key: `hold:${i}`, kind: "holds", title: `Hold ${i}` },
      // The last one needs all the others.
      needs: i === 9 ? Array.from({ length: 9 }, (_, n) => `hold:${n}`) : [],
    }));
    const made = [
      await create(steps, { maxParallel: 10 }),
      await create(steps, { maxParallel: 10 }),
    ];
    const busy = () =>
      database.db.$count(jobRows, and(eq(jobRows.type, sort.type), eq(jobRows.status, "running")));
    await until(async () => (await busy()) >= sort.most);
    // Time to start more, if it were allowed.
    await wait(500);
    expect(await busy()).toBe(sort.most);
    const bob = await server.signUp("bob");
    jobs.handle("test.other", async () => ({}), { waits: !sort.heavy });
    const other = await jobs.enqueue({ type: "test.other", ownerId: bob.userId, payload: {} });
    await until(async () => (await jobs.get(other.id, bob.userId)).finishedAt, 5000);
    open();
    for (const { id } of made) await reach(id, "succeeded");
  },
  60_000,
);

test("a step that a library stopped says what the service said", async () => {
  const { id } = await create([{ key: "busy", kind: "busy", title: "Busy", input: {} }]);
  const error = await until(async () => {
    const { jobId } = (await state(id)).tasks[0];
    return jobId && (await ana("GET", `/api/jobs/${jobId}`)).body.error;
  });
  expect(error).toBe("The model is busy.");
  await ana("POST", `/api/runs/${id}/cancel`);
});
