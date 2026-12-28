import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { jobs as jobRows, runs as runRows, runTasks, usage } from "../src/db/schema.ts";
import { PermanentError } from "../src/jobs/queue.ts";
import type { NewTask, TaskHandler } from "../src/studio/runs.ts";
import { testServer, until } from "./helpers.ts";

/** What a run does when money, workers, or its own graph run out. */

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let projectId: string;
let calls: string[] = [];
const times = (key: string) => calls.filter((c) => c === key).length;

/** Lets a test decide when a step goes on. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/** Each test gives its own meaning to a kind of step. */
const doing = new Map<string, TaskHandler>();
const KINDS = ["a", "b", "c"];

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  projectId = (await ana("POST", "/api/projects", { name: "Video" })).body.id;
  const { runs, jobs } = server.services;
  for (const kind of KINDS)
    runs.handle(kind, async (ctx) => {
      calls.push(ctx.task.key);
      return doing.get(kind)?.(ctx);
    });
  runs.start();
  await jobs.start(2);
});
afterEach(() => {
  vi.restoreAllMocks();
  doing.clear();
  calls = [];
});
afterAll(async () => {
  server.services.runs.stop();
  await server.close();
});

const step = (key: string, kind = "a", needs: string[] = []): NewTask => ({
  key,
  kind,
  title: `Step ${key}`,
  needs,
});
const create = (tasks: NewTask[], extra = {}) =>
  server.services.runs.create({
    ownerId: ana.userId,
    projectId,
    input: {},
    budgetUsd: 5,
    maxParallel: 6,
    tasks,
    ...extra,
  });
const state = async (id: string) => (await ana("GET", `/api/runs/${id}`)).body;
const reach = (id: string, status: string) =>
  until(async () => {
    const run = await state(id);
    return run.status === status && run;
  }, 15_000);

const pay = async (ctx: Parameters<TaskHandler>[0], maxUsd: number, costUsd = maxUsd) => {
  const call = { provider: "test", model: "m", paidBy: "user", maxUsd } as const;
  const reservation = await server.services.spending.reserve(ctx.spend("test"), call);
  await reservation.settle(costUsd, {});
};
const usageOf = (runId: string) =>
  server.services.database.db.select().from(usage).where(eq(usage.runId, runId));

test("a lower budget holds for steps that are already running", async () => {
  const { open, opened } = gate();
  doing.set("a", async () => ({ review: "Read the plan." }));
  doing.set("b", async (ctx) => {
    await opened;
    for (let i = 0; i < 3; i++) await pay(ctx, 1);
    return undefined;
  });
  const { id } = await create([step("plan"), step("busy", "b")]);
  await reach(id, "review");
  await ana("POST", `/api/runs/${id}/resume`, { budgetUsd: 1 });
  open();
  const run = await reach(id, "paused");
  expect(run.spentUsd).toBe(1);
  expect(run.message).toContain("$1.00");
});

test("a budget below a cent is refused, because it would be saved as nothing", async () => {
  doing.set("a", async () => ({ review: "Read the plan." }));
  const { id } = await create([step("plan")]);
  await reach(id, "review");
  for (const path of ["resume", "redo"]) {
    const change = { tasks: ["plan"], budgetUsd: 1e-300 };
    expect((await ana("POST", `/api/runs/${id}/${path}`, change)).status, path).toBe(400);
  }
  expect((await ana("POST", `/api/runs/${id}/resume`, { budgetUsd: 0.01 })).body.budgetUsd).toBe(
    0.01,
  );
});

test("nothing is done again while steps of the run are in progress", async () => {
  const { open, opened } = gate();
  doing.set("a", async () => ({ review: "Read the plan." }));
  doing.set("b", () => opened.then(() => undefined));
  const { id } = await create([step("plan"), step("busy", "b")]);
  await reach(id, "review");
  await until(async () => times("busy") === 1);
  const refused = await ana("POST", `/api/runs/${id}/redo`, { tasks: ["plan", "busy"] });
  expect(refused.status).toBe(409);
  open();
  await until(async () => (await state(id)).tasks[1].status === "succeeded");
  expect(times("busy")).toBe(1);
  expect((await ana("POST", `/api/runs/${id}/redo`, { tasks: ["plan"] })).status).toBe(200);
});

test("a run that could not start leaves nothing behind", async () => {
  const { jobs, database } = server.services;
  vi.spyOn(jobs, "enqueue").mockRejectedValueOnce(new Error("The server stopped."));
  const key = { idempotencyKey: "crash" };
  await expect(create([step("one")], key)).rejects.toThrow("stopped");
  const left = await database.db.select().from(runRows).where(eq(runRows.idempotencyKey, "crash"));
  expect(left).toEqual([]);
  const { id } = await create([step("one")], key);
  await reach(id, "succeeded");
});

test("a graph that cannot move fails and says why", async () => {
  const { id } = await create([step("one"), step("x", "a", ["y"]), step("y", "a", ["x"])]);
  expect((await reach(id, "failed")).message).toBe(
    "These steps wait for something that will never finish: Step x, Step y.",
  );
  await expect(create([step("one")], { maxParallel: 0 })).rejects.toMatchObject({ status: 422 });
});

test("a new plan that drops a step others need ends the run", async () => {
  let parts = ["p1", "p2"];
  doing.set("b", async () => ({ spawn: parts.map((key) => step(key)) }));
  doing.set("c", async () => ({ spawn: [step("end", "a", ["p2"])] }));
  const { id } = await create([step("plan", "b"), step("after", "c", ["plan"])]);
  await reach(id, "succeeded");
  // The step that adds "end" is kept out of it by hand, as a lost step would be.
  await server.services.database.db
    .update(runTasks)
    .set({ spawnedBy: null })
    .where(eq(runTasks.key, "end"));
  parts = ["p1"];
  doing.set("c", async () => undefined);
  await ana("POST", `/api/runs/${id}/redo`, { tasks: ["plan"] });
  expect((await reach(id, "failed")).message).toContain("Step end");
});

test("a result that cannot be saved is not made twice, and no SQL is shown", async () => {
  doing.set("a", async () => ({ spawn: [step("same"), step("same")] }));
  const twice = await reach((await create([step("one")])).id, "failed");
  expect(twice.message).toContain("two steps called same");
  expect(times("one")).toBe(1);

  doing.set("b", async () => ({ output: { text: "x".repeat(1_100_000) } }));
  const large = await reach((await create([step("large", "b")])).id, "failed");
  expect(large.message).toContain("too large");
  expect(times("large")).toBe(1);

  doing.set("c", async () => ({ spawn: [{ ...step("odd"), kind: null as unknown as string }] }));
  const broken = await reach((await create([step("broken", "c")])).id, "failed");
  expect(broken.message).toContain("could not be saved");
  expect(broken.message).not.toMatch(/insert|query|null/i);
  expect(times("broken")).toBe(1);
});

test("characters that the database refuses are left out of results", async () => {
  doing.set("a", async () => ({ output: { text: "one\0 two \ud800three \\u0000 😀" } }));
  const { id } = await create([step("odd")]);
  await reach(id, "succeeded");
  const { output } = (await ana("GET", `/api/runs/${id}/tasks/odd`)).body;
  expect(output).toEqual({ text: "one two three \\u0000 😀" });
});

test("keeps a paid result while the database is away for a moment", async () => {
  const { db } = server.services.database;
  doing.set("a", async () => {
    const gone = Object.assign(new Error("gone"), { code: "08006" });
    vi.spyOn(db, "transaction").mockRejectedValueOnce(gone).mockRejectedValueOnce(gone);
    return { output: { value: 1 } };
  });
  const { id } = await create([step("one")]);
  await reach(id, "succeeded");
  expect(times("one")).toBe(1);
});

test("a step that ran out of money starts again only when it is alone", async () => {
  const most = gate();
  const last = gate();
  doing.set("a", async (ctx) => {
    const call = { provider: "test", model: "m", paidBy: "user", maxUsd: 0.6 } as const;
    const reservation = await server.services.spending.reserve(ctx.spend("test"), call);
    calls.push("held");
    await (ctx.task.key === "other0" ? last : most).opened;
    await reservation.settle(0.1, {});
    return undefined;
  });
  // Pays a little, and then needs more than is left while the others hold theirs.
  doing.set("b", async (ctx) => {
    await pay(ctx, 0.1);
    await until(async () => times("held") === 5);
    await pay(ctx, 3, 0.1);
    return undefined;
  });
  const others = Array.from({ length: 5 }, (_, i) => step(`other${i}`));
  const { id } = await create([...others, step("big", "b")]);
  const count = async (status: string) =>
    (await state(id)).tasks.filter((t: { status: string }) => t.status === status).length;

  await until(async () => (await count("refused")) === 1);
  most.open();
  await until(async () => (await count("succeeded")) === 4);
  // There is money enough again, but one step is still running.
  expect(await count("refused")).toBe(1);
  last.open();
  const run = await reach(id, "succeeded");
  expect(times("big")).toBe(2);
  expect(run.spentUsd).toBeCloseTo(0.8);
});

test("steps cannot add steps for ever", async () => {
  let next = 0;
  doing.set("a", async () => ({ spawn: [step(`deeper${++next}`)] }));
  const { id } = await create([step("first")]);
  const run = await reach(id, "failed");
  expect(run.message).toContain("keep adding more steps");
  expect(run.tasks.length).toBeLessThan(15);

  doing.set("b", async () => ({
    spawn: Array.from({ length: 2000 }, (_, i) => step(`many${i}`, "c")),
  }));
  const wide = await reach((await create([step("wide", "b")])).id, "failed");
  expect(wide.message).toContain("at most 1500 steps");
});

test("money that a dead worker held is freed, or counted when the call was sent", async () => {
  const { database, spending } = server.services;
  const { opened, open } = gate();
  doing.set("a", async (ctx) => {
    if (times("one") > 1) return undefined;
    const call = { provider: "test", model: "m", paidBy: "user" } as const;
    await spending.reserve(ctx.spend("not sent"), { ...call, maxUsd: 1 });
    await (await spending.reserve(ctx.spend("sent"), { ...call, maxUsd: 2 })).sent();
    calls.push("ready");
    await opened;
    return undefined;
  });
  const { id } = await create([step("one")]);
  await until(async () => times("ready") === 1);
  expect((await state(id)).spentUsd).toBe(3);
  // Another worker takes the job, as if this one had died.
  await database.db
    .update(jobRows)
    .set({ workerId: "someone else", leaseUntil: new Date(0) })
    .where(eq(jobRows.id, (await state(id)).tasks[0].jobId));
  expect((await reach(id, "succeeded")).spentUsd).toBe(2);
  expect((await usageOf(id)).map((u) => [u.purpose, u.status])).toEqual([["sent", "unknown"]]);
  open();
});

test("a step of a stopped run cannot pay, even when the server dies before it is told", async () => {
  const { jobs } = server.services;
  const { opened, open } = gate();
  const errors: string[] = [];
  doing.set("a", async (ctx) => {
    calls.push("ready");
    await opened;
    await pay(ctx, 1).catch((error) => errors.push(error.code));
    return undefined;
  });
  const { id } = await create([step("one")]);
  await until(async () => times("ready") === 1);
  const cancel = vi.spyOn(jobs, "cancel").mockRejectedValue(new Error("The server died."));
  await ana("POST", `/api/runs/${id}/cancel`);
  cancel.mockRestore();
  open();
  await until(async () => errors.length === 1);
  expect(errors).toEqual(["stopped"]);
});

test("cancelling frees or counts the money too, and says so when it is missed", async () => {
  const { spending } = server.services;
  doing.set("a", async (ctx) => {
    const call = { provider: "test", model: "m", paidBy: "user" } as const;
    await spending.reserve(ctx.spend("not sent"), { ...call, maxUsd: 1 });
    await (await spending.reserve(ctx.spend("sent"), { ...call, maxUsd: 2 })).sent();
    calls.push("ready");
    return new Promise((_, reject) =>
      ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason)),
    );
  });
  const { id } = await create([step("one")]);
  await until(async () => times("ready") === 1);
  await ana("POST", `/api/runs/${id}/cancel`);
  await until(async () => (await usageOf(id)).every((u) => u.status === "unknown"));
  expect((await state(id)).spentUsd).toBe(2);

  doing.set("a", (ctx) => pay(ctx, 4).then(() => undefined));
  await ana("POST", `/api/runs/${id}/resume`, {});
  expect((await reach(id, "paused")).message).toBe(
    "Stopped at the budget of $5.00. This counts $2.00 for calls that were cut off and may have been charged.",
  );
});

test("a call whose money was taken back is not sent", async () => {
  const { spending } = server.services;
  const call = { provider: "test", model: "m", paidBy: "user", maxUsd: 1 } as const;
  doing.set("a", async (ctx) => {
    const reservation = await spending.reserve(ctx.spend("test"), call);
    await spending.closeJobs(ctx.spend("test").jobId);
    await expect(reservation.sent()).rejects.toThrow("no longer set aside");
    return undefined;
  });
  await reach((await create([step("one")])).id, "succeeded");
});

test("running out of money does not skip reading the plan", async () => {
  const { open, opened } = gate();
  doing.set("a", async () => ({ review: "Read the plan." }));
  doing.set("b", (ctx) => opened.then(() => pay(ctx, 9)).then(() => undefined));
  const { id } = await create([step("plan"), step("busy", "b"), step("next", "c", ["plan"])]);
  await reach(id, "review");
  open();
  await until(async () => (await state(id)).tasks[1].status === "refused");
  expect(await state(id)).toMatchObject({ status: "review", message: "Read the plan." });
  expect(times("next")).toBe(0);
});

test("doing one step again also gives other failed steps a new try", async () => {
  let broken = true;
  doing.set("b", async () => {
    if (broken) throw new PermanentError("No.");
    return undefined;
  });
  const { id } = await create([step("good"), step("bad", "b")]);
  await reach(id, "failed");
  broken = false;
  await ana("POST", `/api/runs/${id}/redo`, { tasks: ["good"] });
  await reach(id, "succeeded");
});

test("a run needs a project of its owner", async () => {
  const bob = await server.signUp("bob");
  await expect(create([step("one")], { ownerId: bob.userId })).rejects.toMatchObject({
    status: 404,
  });
});

test("every step of a run started with an API key counts against that key's limit", async () => {
  const made = await ana("POST", "/api/api-keys", {
    name: "robot",
    scopes: ["generate"],
    monthlyLimitUsd: 2.5,
  });
  const keyId: string = made.body.id;
  doing.set("a", async (ctx) => {
    await pay(ctx, 1);
    return ctx.task.key === "one" ? { spawn: [step("three", "a", ["two"])] } : {};
  });
  const run = await actAs(keyId, () => create([step("one"), step("two", "a", ["one"])]));
  const paused = await reach(run.id, "paused");
  expect(paused.message).toContain("limit of $2.50 a month");
  expect(paused.pausedBy).toBe("key_limit");
  const { db } = server.services.database;
  const paid = () => db.select().from(usage).where(eq(usage.runId, run.id));
  expect((await paid()).map((u) => u.keyId)).toEqual([keyId, keyId]);
  // The person continues it, so the rest is theirs.
  await ana("POST", `/api/runs/${run.id}/resume`, {});
  await reach(run.id, "succeeded");
  expect((await paid()).filter((u) => u.keyId === null)).toHaveLength(1);
});

test("whoever continues a run pays for the steps that start after that", async () => {
  const made = await ana("POST", "/api/api-keys", {
    name: "small",
    scopes: ["generate"],
    monthlyLimitUsd: 1,
  });
  const keyId: string = made.body.id;
  const { open, opened } = gate();
  doing.set("a", async () => ({ review: "Read the plan." }));
  doing.set("b", async () => {
    await opened;
    return undefined;
  });
  doing.set("c", (ctx) => pay(ctx, 1).then(() => undefined));
  const later = [1, 2, 3].map((n) => step(`later${n}`, "c", ["busy"]));
  const { id } = await create([step("plan"), step("busy", "b"), ...later]);
  await reach(id, "review");
  // The person's step is still going, and ends after the key has taken over.
  await actAs(keyId, () => server.services.runs.resume(id, ana.userId));
  open();
  expect((await reach(id, "paused")).message).toContain("limit of $1.00 a month");
  expect((await usageOf(id)).map((u) => u.keyId)).toEqual([keyId]);
  await ana("POST", `/api/runs/${id}/resume`, {});
  await reach(id, "succeeded");
  expect((await usageOf(id)).filter((u) => u.keyId === keyId)).toHaveLength(1);
});

test("a stopped step that does not notice cannot pay any more", async () => {
  const { open, opened } = gate();
  const refused: string[] = [];
  doing.set("a", async (ctx) => {
    if (times("one") > 1) return pay(ctx, 1).then(() => undefined);
    await opened;
    await pay(ctx, 1).catch((error) => refused.push(error.code));
    return undefined;
  });
  const { id } = await create([step("one")]);
  await until(async () => times("one") === 1);
  await ana("POST", `/api/runs/${id}/cancel`);
  await ana("POST", `/api/runs/${id}/resume`, {});
  await reach(id, "succeeded");
  open();
  await until(async () => refused.length);
  expect(refused).toEqual(["stopped"]);
  expect((await state(id)).spentUsd).toBe(1);
});

test("doing another step again does not skip reading the plan", async () => {
  doing.set("a", async () => ({ review: "Read the plan." }));
  const { id } = await create([step("other", "b"), step("plan"), step("next", "c", ["plan"])]);
  await reach(id, "review");
  await until(async () => (await state(id)).tasks[0].status === "succeeded");
  const redo = (key: string) => ana("POST", `/api/runs/${id}/redo`, { tasks: [key] });
  expect((await redo("other")).body).toMatchObject({ status: "review", message: "Read the plan." });
  expect(times("next")).toBe(0);
  // Reading a new plan is another matter.
  await redo("plan");
  await until(async () => times("plan") === 2);
  await reach(id, "review");
  await until(async () => (await state(id)).tasks[0].status === "succeeded");
  await ana("POST", `/api/runs/${id}/resume`, {});
  await reach(id, "succeeded");
  expect([times("other"), times("next")]).toEqual([2, 1]);
});

test("a step that hears late that there was no money does not pause the run", async () => {
  const { open, opened } = gate();
  const { spending } = server.services;
  doing.set("a", async (ctx) => {
    const call = { provider: "test", model: "m", paidBy: "user", maxUsd: 3 } as const;
    const reservation = await spending.reserve(ctx.spend("test"), call);
    calls.push("held");
    await until(async () => times("refused") === 1);
    await reservation.settle(0.1, {});
    return undefined;
  });
  doing.set("b", async (ctx) => {
    await until(async () => times("held") === 1);
    try {
      await pay(ctx, 3, 0.1);
    } catch (error) {
      calls.push("refused");
      await opened;
      throw error;
    }
    return undefined;
  });
  const { id } = await create([step("holds"), step("late", "b")]);
  await until(async () => (await state(id)).tasks[0].status === "succeeded");
  open();
  await reach(id, "succeeded");
  expect(times("late")).toBe(2);
});

test("doing one of two reviews again does not skip reading the other", async () => {
  const { open, opened } = gate();
  doing.set("a", async () => ({ review: "Read the plan." }));
  doing.set("b", () => opened.then(() => ({ review: "Read the notes." })));
  const { id } = await create([step("plan"), step("notes", "b"), step("next", "c", ["plan"])]);
  await reach(id, "review");
  open();
  await until(async () => (await state(id)).tasks[1].status === "succeeded");
  const redo = (key: string) => ana("POST", `/api/runs/${id}/redo`, { tasks: [key] });
  expect((await redo("notes")).body.status).toBe("review");
  expect(times("next")).toBe(0);
  await ana("POST", `/api/runs/${id}/resume`, {});
  await until(async () => times("notes") === 2);
  await reach(id, "review");
});

test("a run that waits for nothing in particular starts the step to do again", async () => {
  doing.set("a", async () => ({ review: "Read the plan." }));
  const { id } = await create([step("plan")]);
  await reach(id, "review");
  // As a run from before reviews were written down.
  await server.services.database.db
    .update(runRows)
    .set({ reviewSteps: [] })
    .where(eq(runRows.id, id));
  await ana("POST", `/api/runs/${id}/redo`, { tasks: ["plan"] });
  await until(async () => times("plan") === 2);
});

// The embedded database runs in this process, so it has the same clock.
test.runIf(process.env.TEST_DATABASE_URL)(
  "steps are timed by the database, because the clocks of servers differ",
  async () => {
    const { db } = server.services.database;
    const before = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: before + 3_600_000 });
    try {
      const { id } = await create([step("one")]);
      await reach(id, "succeeded");
      const [task] = await db.select().from(runTasks).where(eq(runTasks.runId, id));
      for (const time of [task!.startedAt!, task!.finishedAt!])
        expect(Math.abs(time.getTime() - before)).toBeLessThan(60_000);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("a worker that lost its step to another cannot pay for it", async () => {
  const { db } = server.services.database;
  const errors: string[] = [];
  doing.set("a", async (ctx) => {
    const mine = eq(jobRows.id, ctx.spend("test").jobId!);
    const [job] = await db.select().from(jobRows).where(mine);
    await db.update(jobRows).set({ workerId: "other" }).where(mine);
    await pay(ctx, 1).catch((error) => errors.push(error.code));
    await db.update(jobRows).set({ workerId: job!.workerId }).where(mine);
    await pay(ctx, 1);
    return undefined;
  });
  const { id } = await create([step("one")]);
  await reach(id, "succeeded");
  expect(errors).toEqual(["stopped"]);
  expect((await state(id)).spentUsd).toBe(1);
});
