import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { jobs as rows } from "../src/db/schema.ts";
import { type JobContext, Jobs, PermanentError } from "../src/jobs/queue.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
const attempts: Record<string, number> = {};

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  const { jobs } = server.services;
  const count = ({ job }: JobContext) => {
    attempts[job.id] = (attempts[job.id] ?? 0) + 1;
    return attempts[job.id]!;
  };
  jobs.handle("ok", async (ctx) => {
    count(ctx);
    return { value: ctx.job.payload.value };
  });
  jobs.handle("flaky", async (ctx) => {
    if (count(ctx) === 1) throw new Error("Try again");
    return {};
  });
  jobs.handle("hopeless", async (ctx) => {
    count(ctx);
    throw new PermanentError("The file is damaged.");
  });
  jobs.handle(
    "slow",
    ({ signal, progress }) =>
      new Promise((_, reject) => {
        progress(0.4, "Working");
        signal.addEventListener("abort", () => reject(new Error("stopped")));
      }),
  );
  await jobs.start(3);
});
afterAll(() => server.close());

const enqueue = (type: string, extra = {}) =>
  server.services.jobs.enqueue({ type, ownerId: ana.userId, payload: {}, ...extra });
const status = async (id: string) => (await ana("GET", `/api/jobs/${id}`)).body;
const reach = (id: string, wanted: string) =>
  until(async () => {
    const job = await status(id);
    return job.status === wanted && job;
  });

test("runs jobs once each, with their result", async () => {
  const made = await Promise.all(
    Array.from({ length: 20 }, (_, value) => enqueue("ok", { payload: { value } })),
  );
  for (const [value, job] of made.entries()) {
    expect((await reach(job.id, "succeeded")).result).toEqual({ value });
    expect(attempts[job.id]).toBe(1);
  }
});

test("a repeated idempotency key returns the first job", async () => {
  const first = await enqueue("ok", { idempotencyKey: "same" });
  const second = await enqueue("ok", { idempotencyKey: "same" });
  expect(second.id).toBe(first.id);
});

test("tries again after a failure, but not a permanent one", async () => {
  const [flaky, hopeless] = await Promise.all([enqueue("flaky"), enqueue("hopeless")]);
  expect((await reach(hopeless.id, "failed")).error).toBe("The file is damaged.");
  expect(attempts[hopeless.id]).toBe(1);
  await reach(flaky.id, "succeeded");
  expect(attempts[flaky.id]).toBe(2);
});

test("reports progress, cancels, and runs again on request", async () => {
  const job = await enqueue("slow");
  await until(async () => (await status(job.id)).progress === 0.4);
  const bob = await server.signUp("bob");
  expect((await bob("POST", `/api/jobs/${job.id}/cancel`)).status).toBe(404);
  expect((await ana("POST", `/api/jobs/${job.id}/cancel`)).status).toBe(200);
  await reach(job.id, "cancelled");
  expect((await ana("POST", `/api/jobs/${job.id}/retry`)).status).toBe(200);
  await reach(job.id, "running");
  await ana("POST", `/api/jobs/${job.id}/cancel`);
  await reach(job.id, "cancelled");
});

const worker = () => {
  const { database, events, log } = server.services;
  return new Jobs(database, events, log);
};

test("a run that lost its lease stops, also when the same process has the job again", async () => {
  const { database, jobs } = server.services;
  const queue = worker();
  const ended: string[] = [];
  let running = 0;
  queue.handle("lease", ({ job, signal, progress }) => {
    running++;
    const timer = setInterval(() => progress(0.5), 50);
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => {
        running--;
        clearInterval(timer);
        ended.push(`${job.attempts} ${signal.reason}`);
        reject(new Error("stopped"));
      });
    });
  });
  await queue.start(2);
  const job = await enqueue("lease");
  await until(async () => running === 1);
  // As after half a minute without the database. A renewal may come first, so ask until it is lost.
  await until(async () => {
    await database.db
      .update(rows)
      .set({ leaseUntil: new Date(0) })
      .where(and(eq(rows.id, job.id), eq(rows.attempts, 1)));
    return (await status(job.id)).attempts === 2;
  });
  await until(async () => ended.length === 1);
  expect(ended).toEqual(["1 lost"]);
  await jobs.cancel(job.id, ana.userId);
  await until(async () => ended.length === 2);
  expect(ended).toEqual(["1 lost", "2 cancelled"]);
  await reach(job.id, "cancelled");
  await queue.stop();
});

// Embedded Postgres runs on the clock of this process, so only a real one shows the difference.
const realDatabase = process.env.TEST_DATABASE_URL;
test.runIf(realDatabase)("a worker whose clock is slow still holds its lease", async () => {
  const now = Date.now;
  const queue = worker();
  const runs: string[] = [];
  queue.handle("clock", async ({ job }) => {
    runs.push(job.id);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return {};
  });
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now() - 60_000);
  await queue.start(2);
  const job = await enqueue("clock");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  clock.mockRestore();
  expect(runs).toEqual([job.id]);
  await reach(job.id, "succeeded");
  await queue.stop();
});

// Stops the worker at two moments just before the handler would start.
test.each(["claim", "announce"])(
  "a job goes back unused when the worker stops in %s",
  async (at) => {
    const queue = worker();
    const started: string[] = [];
    queue.handle(`late-${at}`, async ({ job }) => {
      started.push(job.id);
      return {};
    });
    const job = await enqueue(`late-${at}`);
    const inside = queue as unknown as Record<string, (job?: unknown) => Promise<unknown>>;
    const step = inside[at]!.bind(queue);
    let reached = false;
    vi.spyOn(inside, at).mockImplementationOnce(async (input) => {
      const result = await step(input);
      reached = true;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return result;
    });
    await queue.start(1);
    await until(async () => reached);
    await queue.stop();
    expect(started).not.toContain(job.id);
    expect(await status(job.id)).toMatchObject({ status: "queued", attempts: 0 });
  },
);

test("runs a job again when its start could not be announced", async () => {
  const { events } = server.services;
  const queue = worker();
  queue.handle("quiet", async () => ({}));
  const job = await enqueue("quiet");
  vi.spyOn(events, "publish").mockRejectedValueOnce(new Error("The database is away."));
  await queue.start(1);
  await reach(job.id, "succeeded");
  await queue.stop();
});

test("streams changes, only to their owner", async () => {
  const bob = await server.signUp("bob");
  const listen = async (cookie: string) => {
    const response = await server.app.request("/api/events", { headers: { cookie } });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let seen = "";
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        seen += value;
      }
    })().catch(() => {});
    await until(async () => seen.includes("hello"));
    return { text: () => seen, stop: () => reader.cancel() };
  };
  const [hers, his] = await Promise.all([listen(ana.cookie), listen(bob.cookie)]);
  const job = await enqueue("ok");
  await until(async () => hers.text().includes(job.id) && hers.text().includes("succeeded"));
  expect(his.text()).not.toContain(job.id);
  await Promise.all([hers.stop(), his.stop()]);
});
