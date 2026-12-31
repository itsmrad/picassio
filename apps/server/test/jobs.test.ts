import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { jobs as rows } from "../src/db/schema.ts";
import { PlainError } from "../src/errors.ts";
import { GoOnAs, type Job, type JobContext, Jobs, PermanentError } from "../src/jobs/queue.ts";
import { FfmpegError } from "../src/media/ffmpeg.ts";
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
  jobs.handle("breaks", async ({ job }) => {
    await BREAKS[job.payload.how as keyof typeof BREAKS]();
    return {};
  });
  jobs.handle(
    "slow",
    ({ signal, progress }) =>
      new Promise((_, reject) => {
        progress(0.4, "Working");
        signal.addEventListener("abort", () => reject(new Error("stopped")));
      }),
  );
  jobs.handle("begin", async (ctx) => {
    if (count(ctx) === 1) throw new Error("Try again");
    return new GoOnAs("begin.rest", { found: 7 });
  });
  jobs.handle("begin.rest", async ({ job }) => ({ ...job.payload, attempts: job.attempts }));
  jobs.handle("quick", async () => ({}), { places: 1 });
  let together = 0;
  jobs.handle(
    "heavy",
    async (ctx) => {
      count(ctx);
      together++;
      await new Promise((done) => setTimeout(done, 50));
      return { together: together-- };
    },
    { alone: true },
  );
  await jobs.start(3);
});
afterEach(() => void vi.restoreAllMocks());
afterAll(() => server.close());

const BREAKS = {
  file: () => readFile("/no/such/folder/secret"),
  database: () => server.services.database.db.execute(sql`select * from no_such_table`),
  ffmpeg: () => Promise.reject(new FfmpegError("[error] /data/work/a.mp4: Invalid data")),
  "ffmpeg in another thread": () => Promise.reject(new Error("[error] /data/work/a.mp4: Invalid")),
  "an error nobody marked": () => Promise.reject(new Error("secret.mp4 is broken")),
  "our own words": () => Promise.reject(new PlainError("The website is busy. Try again.")),
};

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

test("heavy jobs run one at a time, and hold up nothing else", async () => {
  // One after another, so that the last of them is also the last in line.
  const heavy = [];
  for (let i = 0; i < 4; i++) heavy.push(await enqueue("heavy"));
  await reach((await enqueue("ok")).id, "succeeded");
  // One that still waits in line can be cancelled, and never starts.
  const last = heavy.at(-1)!;
  await ana("POST", `/api/jobs/${last.id}/cancel`);
  for (const job of heavy.slice(0, -1)) {
    expect((await reach(job.id, "succeeded")).result).toEqual({ together: 1 });
  }
  expect((await status(last.id)).status).toBe("cancelled");
  expect(attempts[last.id]).toBeUndefined();
});

test("the rest of a job can wait for its turn as another type, and stays the same job", async () => {
  const { id } = await enqueue("begin", { payload: { asked: 1 } });
  expect(await reach(id, "succeeded")).toMatchObject({
    type: "begin.rest",
    // The try that failed before does not count against the rest.
    result: { asked: 1, found: 7, attempts: 1 },
  });
  expect(attempts[id]).toBe(2);
});

test("jobs with places of their own start while all the others are taken", async () => {
  const slow = await Promise.all([1, 2, 3].map(() => enqueue("slow")));
  for (const { id } of slow) await reach(id, "running");
  const waiting = await enqueue("ok");
  // Also with a handler that came after the start.
  server.services.jobs.handle("quick", async () => ({}), { places: 1 });
  await reach((await enqueue("quick")).id, "succeeded");
  expect((await status(waiting.id)).status).toBe("queued");
  for (const { id } of slow) await ana("POST", `/api/jobs/${id}/cancel`);
  await reach(waiting.id, "succeeded");
});

test("says whether another try can help", async () => {
  const hopeless = await enqueue("hopeless");
  expect(await reach(hopeless.id, "failed")).toMatchObject({ canRetry: false });
  const unlucky = await enqueue("breaks", { payload: { how: "our own words" }, maxAttempts: 1 });
  expect(await reach(unlucky.id, "failed")).toMatchObject({ canRetry: true });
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
  expect((await reach(flaky.id, "succeeded")).error).toBeNull();
  expect(attempts[flaky.id]).toBe(2);
});

test("a failed job does not name files, queries, or programs of the server", async () => {
  const told: Record<string, string> = {};
  for (const how of Object.keys(BREAKS)) {
    const { id } = await enqueue("breaks", { payload: { how }, maxAttempts: 1 });
    told[how] = (await reach(id, "failed")).error;
  }
  const { "our own words": ours, ...inside } = told;
  expect(ours).toBe("The website is busy. Try again.");
  expect(new Set(Object.values(inside))).toEqual(
    new Set(["Something went wrong on our side. Please try again."]),
  );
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

test("one person's many jobs do not hold up someone else's", async () => {
  const queue = worker();
  const bob = await server.signUp("bob");
  const order: string[] = [];
  queue.handle("many", async ({ job }) => {
    order.push(job.ownerId);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return {};
  });
  for (let n = 0; n < 8; n++) await enqueue("many");
  const his = await enqueue("many", { ownerId: bob.userId });
  await queue.start(2);
  await until(async () => (await bob("GET", `/api/jobs/${his.id}`)).body.status === "succeeded");
  await until(async () => order.length === 9);
  await queue.stop();
  expect(order.indexOf(bob.userId)).toBe(1);
});

test("people take turns, also with one job at a time or while one of theirs takes long", async () => {
  const queue = worker();
  const [bob, eve] = [await server.signUp("bob"), await server.signUp("eve")];
  const order: string[] = [];
  let finish = () => {};
  queue.handle("turn", async ({ job }) => {
    order.push(job.payload.name as string);
    if (job.payload.long) await new Promise<void>((resolve) => (finish = resolve));
    return {};
  });
  const add = (name: string, person: typeof ana, long = false) =>
    enqueue("turn", { ownerId: person.userId, payload: { name, long } });
  await add("long", ana, true);
  for (let n = 0; n < 5; n++) await add("bob", bob);
  await add("ana", ana);
  for (let n = 0; n < 2; n++) await add("eve", eve);
  // The long job takes one of two places, so everything else goes through the other.
  await queue.start(2);
  await until(async () => order.length === 9);
  finish();
  await queue.stop();
  expect(order).toEqual(["long", "bob", "eve", "ana", "bob", "eve", "bob", "bob", "bob"]);
});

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
    return (await jobs.get(job.id, ana.userId)).attempts === 2;
  });
  await until(async () => ended.length === 1);
  expect(ended).toEqual(["1 lost"]);
  await jobs.cancel(job.id, ana.userId);
  await until(async () => ended.length === 2);
  expect(ended).toEqual(["1 lost", "2 cancelled"]);
  await reach(job.id, "cancelled");
  await queue.stop();
});

test("only work that may cost money is cancelled with the rest", async () => {
  const { userId: ownerId } = await server.signUp("bea");
  const { jobs, database } = server.services;
  // Not due yet, so that no worker takes them.
  const runAt = new Date(Date.now() + 3600_000);
  const types = ["asset.stock", "asset.transcribe", "asset.transcribe.local", "generate"];
  await database.db
    .insert(rows)
    .values(types.map((type) => ({ id: `tsk_${type}`, ownerId, type, payload: {}, runAt })));
  await jobs.cancelPaid(ownerId);
  const left = await database.db
    .select({ type: rows.type })
    .from(rows)
    .where(and(eq(rows.ownerId, ownerId), eq(rows.status, "queued")))
    .orderBy(rows.type);
  expect(left).toEqual([{ type: "asset.stock" }, { type: "asset.transcribe.local" }]);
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

test.runIf(realDatabase)("a retry is due by the database's clock, not the worker's", async () => {
  const queue = worker();
  let runs = 0;
  queue.handle("ahead", async () => {
    if (++runs === 1) throw new Error("Try again");
    if (runs === 2) throw new PermanentError("No.");
    return {};
  });
  const job = await enqueue("ahead");
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3600_000 });
  try {
    await queue.start(1);
    // The second try comes two seconds after the first.
    await until(async () => runs === 2);
    await reach(job.id, "failed");
    await server.services.jobs.retry(job.id, ana.userId);
  } finally {
    vi.useRealTimers();
  }
  await reach(job.id, "succeeded");
  await queue.stop();
});

test("cleans up before anyone can see that a job ended", async () => {
  const { jobs } = server.services;
  const seen: unknown[] = [];
  const stopped = async (job: Job) => {
    const { status: shown } = await jobs.get(job.id, ana.userId);
    const retry = await jobs.retry(job.id, ana.userId).catch((e) => e.code);
    seen.push([job.status, job.error, shown, retry]);
  };
  const queue = worker();
  const fail = async () => {
    throw new PermanentError("No.");
  };
  queue.handle("tidy", fail, { stopped });
  await queue.start(1);
  await reach((await enqueue("tidy")).id, "failed");
  await queue.stop();
  // Cancelled before anything started it.
  const idle = worker();
  idle.handle("tidy", fail, { stopped });
  const waiting = await enqueue("tidy");
  expect((await idle.cancel(waiting.id, ana.userId)).status).toBe("cancelled");
  expect(seen).toEqual([
    ["failed", "No.", "running", "not_failed"],
    ["cancelled", null, "running", "not_failed"],
  ]);
});

test("a cancelled job whose cleaning up failed is cleaned up by the next worker", async () => {
  const { jobs, database } = server.services;
  const queue = worker();
  let tries = 0;
  const stopped = async () => {
    if (++tries === 1) throw new Error("connection lost");
  };
  queue.handle("messy", async () => ({}), { stopped });
  const { id } = await enqueue("messy");
  expect((await queue.cancel(id, ana.userId)).status).toBe("running");
  // Its lease ends.
  await database.db
    .update(rows)
    .set({ leaseUntil: new Date(0) })
    .where(eq(rows.id, id));
  await queue.start(1);
  await reach(id, "cancelled");
  await queue.stop();
  expect(tries).toBe(2);
  expect((await jobs.get(id, ana.userId)).startedAt).not.toBeNull();
});

test("a job that this process cannot clean up after is ended by a worker", async () => {
  const { jobs } = server.services;
  const job = await enqueue("elsewhere");
  // Even one that waits for its next try.
  await server.services.database.db
    .update(rows)
    .set({ runAt: new Date(Date.now() + 3600_000) })
    .where(eq(rows.id, job.id));
  const asked = await jobs.cancel(job.id, ana.userId);
  expect(asked).toMatchObject({ status: "queued", cancelRequested: true });
  const queue = worker();
  const calls: string[] = [];
  const run = async () => {
    calls.push("run");
    return {};
  };
  const stopped = async () => {
    calls.push("stopped");
  };
  queue.handle("elsewhere", run, { stopped });
  await queue.start(1);
  await reach(job.id, "cancelled");
  expect(calls).toEqual(["stopped"]);
  await queue.stop();
});

test("stopping waits for the last job to be written down", async () => {
  const { events } = server.services;
  const queue = worker();
  queue.handle("last", async () => {
    throw new PermanentError("No.");
  });
  let written = false;
  let reached = false;
  const publish = events.publish.bind(events);
  const slow = vi.spyOn(events, "publish").mockImplementation(async (event, tx) => {
    if (event.data.type === "last" && event.data.status === "failed") {
      reached = true;
      await new Promise((resolve) => setTimeout(resolve, 300));
      written = true;
    }
    return publish(event, tx);
  });
  await enqueue("last");
  await queue.start(1);
  await until(async () => reached);
  await queue.stop();
  slow.mockRestore();
  expect(written).toBe(true);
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
    const row = await server.services.jobs.get(job.id, ana.userId);
    expect(row).toMatchObject({ status: "queued", attempts: 0 });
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

test.each([
  ["is told of its end when the news fails once", 1, 2],
  ["ends without its news when that keeps failing", Number.POSITIVE_INFINITY, 4],
])("work that is done never runs again: it %s", async (_, failures, tries) => {
  const { events } = server.services;
  const queue = worker();
  const heard: unknown[] = [];
  queue.onFinish(async ({ status }) => {
    heard.push(status);
  });
  let runs = 0;
  queue.handle("told", async () => ({ run: ++runs }));
  const publish = events.publish.bind(events);
  let tried = 0;
  vi.spyOn(events, "publish").mockImplementation(async (event, tx) => {
    const isEnd = event.data.type === "told" && event.data.status === "succeeded";
    if (isEnd && ++tried <= failures) throw new Error("The database is away.");
    return publish(event, tx);
  });
  const job = await enqueue("told");
  await queue.start(1);
  await until(async () => heard.length > 0);
  const { result } = await reach(job.id, "succeeded");
  await queue.stop();
  expect({ runs, tried, heard, result }).toEqual({
    ...{ runs: 1, tried: tries, heard: ["succeeded"], result: { run: 1 } },
  });
});

test("long jobs leave a place for short ones", async () => {
  const queue = worker();
  const seen: string[] = [];
  const end = new AbortController();
  const wait = async ({ job }: { job: Job }) => {
    seen.push(job.type);
    if (job.type === "hours" && !end.signal.aborted)
      await new Promise((done) => end.signal.addEventListener("abort", done));
    return {};
  };
  queue.handle("hours", wait, { long: true });
  queue.handle("seconds", wait);
  const slow = [await enqueue("hours"), await enqueue("hours"), await enqueue("hours")];
  await queue.start(3);
  await until(async () => seen.length === 2);
  const quick = await enqueue("seconds");
  await reach(quick.id, "succeeded");
  expect(seen).toEqual(["hours", "hours", "seconds"]);
  end.abort();
  for (const { id } of slow) await reach(id, "succeeded");
  await queue.stop();
});

test("jobs that wait for other jobs do not take their places, and both stop with the worker", async () => {
  const queue = worker();
  queue.handle("part", async () => ({}), { waits: true });
  queue.handle(
    "whole",
    async ({ job, signal }) => {
      const part = await queue.enqueue({ type: "part", ownerId: job.ownerId, payload: {} });
      while ((await queue.get(part.id, job.ownerId)).status !== "succeeded") {
        signal.throwIfAborted();
        await new Promise((done) => setTimeout(done, 50));
      }
      return {};
    },
    { waitsForJobs: true },
  );
  let started = 0;
  const untilStopped = ({ signal }: JobContext) => {
    started++;
    return new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(new Error("stopped"))),
    );
  };
  queue.handle("long part", untilStopped, { waits: true });
  queue.handle("long whole", untilStopped, { waitsForJobs: true });
  const wholes = await Promise.all(Array.from({ length: 16 }, () => enqueue("whole")));
  await queue.start(1);
  for (const { id } of wholes) await reach(id, "succeeded");

  const long = [await enqueue("long part"), await enqueue("long whole")];
  await until(async () => started === 2);
  await queue.stop();
  for (const { id } of long) expect((await status(id)).status).toBe("queued");
  for (const { id } of long) await queue.cancel(id, ana.userId);
});

test("thousands of jobs from one person do not slow down the next person's", async () => {
  const queue = worker();
  queue.handle("crowded", async () => ({}), { waits: true, perPerson: 1 });
  const { db } = server.services.database;
  const job = { type: "crowded", ownerId: ana.userId, payload: {}, runAt: new Date(0) };
  const running = { status: "running" as const, leaseUntil: new Date(Date.now() + 60_000) };
  await db.insert(rows).values({ ...job, ...running, id: "tsk_crowd" });
  for (let part = 0; part < 6; part++) {
    await db
      .insert(rows)
      .values(Array.from({ length: 1000 }, (_, i) => ({ ...job, id: `tsk_crowd_${part}_${i}` })));
  }
  const bob = await server.signUp("bea");
  const other = await enqueue("crowded", { ownerId: bob.userId });
  const claim = () =>
    (
      queue as unknown as { claim(takes: () => boolean, served: string[]): Promise<Job | null> }
    ).claim(() => true, []);
  const started = Date.now();
  expect((await claim())?.id).toBe(other.id);
  expect(await claim()).toBeNull();
  // Counting again for every waiting job took over 13 seconds.
  expect(Date.now() - started).toBeLessThan(3000);
  await db.delete(rows).where(eq(rows.type, "crowded"));
});

/** What `claim` gives to workers that all look at the same moment. */
const claims = (queue: Jobs, count: number) => {
  const look = queue as unknown as {
    claim(takes: () => boolean, served: string[]): Promise<Job | null>;
  };
  return Promise.all(Array.from({ length: count }, () => look.claim(() => true, [])));
};
const insertJobs = (type: string, ownerId: string, count: number, extra = {}) =>
  server.services.database.db.insert(rows).values(
    Array.from({ length: count }, () => ({
      ...{ id: `tsk_${crypto.randomUUID()}`, type, ownerId, payload: {}, runAt: new Date(0) },
      ...extra,
    })),
  );

// Embedded Postgres has one connection, so only a real one looks for two workers at once.
test.runIf(realDatabase).each([1, 8])(
  "workers that look at once give one person no more than %i places",
  async (perPerson) => {
    const { db } = server.services.database;
    const queue = worker();
    const type = `rush.${perPerson}`;
    queue.handle(type, async () => ({}), { waits: true, perPerson });
    const dan = await server.signUp("dan");
    const running = { status: "running" as const, leaseUntil: new Date(Date.now() + 60_000) };
    for (let round = 0; round < 20; round++) {
      for (const { userId } of [ana, dan]) {
        // One place is left.
        if (perPerson > 1) await insertJobs(type, userId, perPerson - 1, running);
        await insertJobs(type, userId, 12);
      }
      const taken = await claims(queue, 10);
      const of = (id: string) => taken.filter((job) => job?.ownerId === id).length;
      expect([of(ana.userId), of(dan.userId)]).toEqual([1, 1]);
      await db.delete(rows).where(eq(rows.type, type));
    }
  },
  30_000,
);

test.runIf(realDatabase)(
  "a worker that hangs on one person's job holds up nobody else",
  async () => {
    const { db } = server.services.database;
    const queue = worker();
    queue.handle("stuck", async () => ({}), { waits: true, perPerson: 1 });
    const eli = await server.signUp("eli");
    await insertJobs("stuck", ana.userId, 2);
    await insertJobs("stuck", eli.userId, 1);
    await db.transaction(async (tx) => {
      const key = `claim:stuck:${ana.userId}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      const taken = await claims(queue, 1);
      expect(taken.map((job) => job?.ownerId)).toEqual([eli.userId]);
      expect(await claims(queue, 1)).toEqual([null]);
    });
    expect((await claims(queue, 1))[0]?.ownerId).toBe(ana.userId);
    await db.delete(rows).where(eq(rows.type, "stuck"));
  },
);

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
