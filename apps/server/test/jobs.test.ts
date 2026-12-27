import { afterAll, beforeAll, expect, test } from "vitest";
import { type JobContext, PermanentError } from "../src/jobs/queue.ts";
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

test("heavy jobs run one at a time, and hold up nothing else", async () => {
  const heavy = await Promise.all(Array.from({ length: 4 }, () => enqueue("heavy")));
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
