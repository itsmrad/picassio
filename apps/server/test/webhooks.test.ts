import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, isNull, like } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { jobs as jobRows } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import { isFromPicassio } from "../src/reference/verify-webhook.ts";
import { testServer, until } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
const received: { path: string; headers: IncomingHttpHeaders; body: string }[] = [];
let failures = 0;

/** Someone's own server. Fails as often as `failures` says, and tries to redirect from /moved. */
const receiver = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  received.push({ path: request.url!, headers: request.headers, body });
  if (request.url === "/silent") return;
  if (request.url === "/moved") response.writeHead(302, { location: "/inside" }).end();
  else response.writeHead(failures-- > 0 ? 500 : 200).end("hello");
});
let address: string;

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
  const { jobs } = server.services;
  jobs.handle("export.test", async ({ job }) => ({ assetId: job.payload.assetId }));
  await jobs.start(2);
  await server.services.webhooks.start();
});
afterAll(async () => {
  receiver.close();
  await server.close();
});

const add = (url: string) =>
  ana("POST", "/api/webhooks", {
    url: url.startsWith("/") ? address + url : url,
    events: ["export.finished"],
  });
const withPrivateAllowed = async <T>(work: () => Promise<T>) => {
  server.services.config.WEBHOOK_ALLOW_PRIVATE = true;
  try {
    return await work();
  } finally {
    server.services.config.WEBHOOK_ALLOW_PRIVATE = false;
  }
};

test("a finished export reaches the person's server, signed, after a failure too", async () => {
  await withPrivateAllowed(async () => {
    const { id, secret } = (await add("/hook")).body;
    failures = 1;
    const { jobs } = server.services;
    const project = (await ana("POST", "/api/projects", { name: "p" })).body.id;
    const job = await jobs.enqueue({
      ...{ type: "export.test", ownerId: ana.userId, projectId: project },
      payload: { assetId: "ast_1" },
    });
    await until(async () => received.filter((r) => r.path === "/hook").length === 2, 15_000);
    const [first, second] = received.filter((r) => r.path === "/hook");
    expect(second!.headers["webhook-id"]).toBe(first!.headers["webhook-id"]);
    expect(JSON.parse(second!.body)).toMatchObject({
      type: "export.finished",
      data: {
        jobId: job.id,
        projectId: project,
        status: "succeeded",
        result: { assetId: "ast_1" },
      },
    });
    const headers = new Headers(second!.headers as Record<string, string>);
    expect(isFromPicassio(secret, headers, second!.body)).toBe(true);
    expect(isFromPicassio(secret, headers, second!.body.replace("ast_1", "ast_2"))).toBe(false);
    expect(isFromPicassio(`${secret.slice(0, -8)}AAAAAAA=`, headers, second!.body)).toBe(false);
    headers.set("webhook-timestamp", "1700000000");
    expect(isFromPicassio(secret, headers, second!.body)).toBe(false);

    await until(async () => (await ana("GET", "/api/webhooks")).body[0].lastSentAt);
    const [listed] = (await ana("GET", "/api/webhooks")).body;
    expect(listed.secret).toBeUndefined();
    await ana("DELETE", `/api/webhooks/${id}`);
  });
});

test("a finished run is told once, also when it fails, and a stopped one is not", async () => {
  await withPrivateAllowed(async () => {
    const { id } = (
      await ana("POST", "/api/webhooks", { url: `${address}/run`, events: ["run.finished"] })
    ).body;
    const projectId = (await ana("POST", "/api/projects", { name: "p" })).body.id;
    const { runs } = server.services;
    runs.handle("works", async () => undefined);
    runs.handle("fails", async () => {
      throw new AppError(422, "bad", "The brief is empty.");
    });
    const start = (kind: string) =>
      runs.create({
        ...{ ownerId: ana.userId, projectId, input: {}, budgetUsd: 1, maxParallel: 1 },
        tasks: [{ key: "a", kind, title: "Script" }],
      });
    const [good, bad] = [await start("works"), await start("fails")];
    const told = () =>
      received.filter((r) => r.path === "/run").map((r) => JSON.parse(r.body).data);
    await until(async () => told().length === 2);
    expect(told().find((d) => d.runId === good.id)).toEqual({
      ...{ runId: good.id, projectId, status: "succeeded", message: null },
    });
    expect(told().find((d) => d.runId === bad.id)).toMatchObject({
      ...{ status: "failed", message: "Script did not work: The brief is empty." },
    });
    await runs.redo(bad.id, ana.userId, { tasks: ["a"] });
    await until(async () => told().length === 3);
    runs.handle(
      "waits",
      ({ signal }) => new Promise((_, no) => signal.addEventListener("abort", no)),
    );
    const stopped = await start("waits");
    await runs.cancel(stopped.id, ana.userId);
    // Nor is a change to a finished run that the person stops.
    const again = [{ key: "b", kind: "waits", title: "Scene" }];
    await runs.extend(good.id, ana.userId, { tasks: again });
    expect((await runs.cancel(good.id, ana.userId)).status).toBe("succeeded");
    // Messages are written down in the same step that ends a run, so one would be here by now.
    const { db } = server.services.database;
    expect(await db.$count(jobRows, like(jobRows.idempotencyKey, `${id}:%`))).toBe(3);
    await ana("DELETE", `/api/webhooks/${id}`);
  });
});

test("a run that waits for its person says so, for a script and at a limit", async () => {
  await withPrivateAllowed(async () => {
    const events = ["run.waiting"];
    const { id } = (await ana("POST", "/api/webhooks", { url: `${address}/waits`, events })).body;
    const projectId = (await ana("POST", "/api/projects", { name: "p" })).body.id;
    const { runs } = server.services;
    runs.handle("writes", async () => ({ review: "Read the script." }));
    runs.handle("costs", async () => {
      throw new AppError(402, "key_limit", "This key has reached its monthly limit.");
    });
    const start = (kind: string) =>
      runs.create({
        ...{ ownerId: ana.userId, projectId, input: {}, budgetUsd: 1, maxParallel: 1 },
        tasks: [{ key: "a", kind, title: "Script" }],
      });
    const told = () => received.filter((r) => r.path === "/waits").map((r) => JSON.parse(r.body));
    const [script, limit] = [await start("writes"), await start("costs")];
    await until(async () => told().length === 2);
    expect(told().map((m) => m.type)).toEqual(["run.waiting", "run.waiting"]);
    expect(told().map((m) => m.data)).toEqual(
      expect.arrayContaining([
        { runId: script.id, projectId, status: "review", message: "Read the script." },
        {
          ...{ runId: limit.id, projectId, status: "paused" },
          message: "This key has reached its monthly limit.",
        },
      ]),
    );
    // Another pause is news again. The end of a run is another event, which was not asked for.
    await runs.resume(limit.id, ana.userId);
    await until(async () => told().length === 3);
    await runs.resume(script.id, ana.userId);
    await until(async () => (await runs.get(script.id, ana.userId)).status === "succeeded");
    const { db } = server.services.database;
    expect(await db.$count(jobRows, like(jobRows.idempotencyKey, `${id}:%`))).toBe(3);
    await ana("DELETE", `/api/webhooks/${id}`);
  });
});

test("a redirect is not followed", async () => {
  await withPrivateAllowed(async () => {
    const { id } = (await add("/moved")).body;
    await ana("POST", `/api/webhooks/${id}/test`);
    const failed = await until(async () => (await ana("GET", "/api/webhooks")).body[0].lastError);
    expect(failed).toBe("Your server answered 302.");
    expect(received.some((r) => r.path === "/inside")).toBe(false);
    await ana("DELETE", `/api/webhooks/${id}`);
  });
});

test("never calls addresses inside the network", async () => {
  expect((await add("/hook")).status).toBe(400);
  const { port } = receiver.address() as AddressInfo;
  const before = received.length;
  for (const host of [
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    `[::ffff:127.0.0.1]:${port}`,
    `2130706433:${port}`,
    `0.0.0.0:${port}`,
    "169.254.169.254",
    "10.0.0.1",
    "192.168.1.1",
  ]) {
    const { id } = (await add(`https://${host}/latest`)).body;
    await ana("POST", `/api/webhooks/${id}/test`);
    const error = await until(async () => (await ana("GET", "/api/webhooks")).body[0].lastError);
    expect([host, error]).toEqual([host, "This address is in a private network."]);
    await ana("DELETE", `/api/webhooks/${id}`);
  }
  expect(received.length).toBe(before);
});

test("a server that never answers holds up nobody else, and one test waits at a time", async () => {
  await withPrivateAllowed(async () => {
    const hooks = await Promise.all(Array.from({ length: 6 }, () => add("/silent")));
    const press = () =>
      Promise.all(hooks.map(({ body }) => ana("POST", `/api/webhooks/${body.id}/test`)));
    await Promise.all(Array.from({ length: 10 }, press));
    const { jobs, database } = server.services;
    const waiting = await database.db
      .select()
      .from(jobRows)
      .where(and(eq(jobRows.type, "webhook.send"), isNull(jobRows.finishedAt)));
    // A job of the test before this one may still be ending.
    const ours = waiting.filter(({ payload }) =>
      hooks.some(({ body }) => body.id === (payload as { webhookId: string }).webhookId),
    );
    expect(ours.length).toBe(6);
    await until(async () => received.filter((r) => r.path === "/silent").length >= 2);
    const bob = await server.signUp("bob");
    const other = await jobs.enqueue({ type: "export.test", ownerId: bob.userId, payload: {} });
    await until(async () => (await jobs.get(other.id, bob.userId)).status === "succeeded", 3000);
    // Neither do they hold up what is sent to bob's own server.
    const prompt = await bob("POST", "/api/webhooks", {
      ...{ url: `${address}/bob`, events: ["export.finished"] },
    });
    await bob("POST", `/api/webhooks/${prompt.body.id}/test`);
    await until(async () => received.some((r) => r.path === "/bob"), 3000);
    expect(received.filter((r) => r.path === "/silent").length).toBe(2);

    // Once a test has ended, there can be another.
    const [first] = hooks;
    const id = first!.body.id;
    await database.db
      .update(jobRows)
      .set({ status: "failed", finishedAt: new Date() })
      .where(eq(jobRows.type, "webhook.send"));
    await ana("POST", `/api/webhooks/${id}/test`);
    const tests = await database.db
      .select()
      .from(jobRows)
      .where(like(jobRows.idempotencyKey, `${id}:test:%`));
    expect(tests.length).toBe(2);
    for (const { body } of hooks) await ana("DELETE", `/api/webhooks/${body.id}`);
  });
});

test("a paused address gets only tests, and a failed message can be sent again", async () => {
  await withPrivateAllowed(async () => {
    const { id } = (await add("/again")).body;
    const { webhooks, database } = server.services;
    const tell = (eventId: string) =>
      webhooks.tell(ana.userId, "export.finished", eventId, { jobId: eventId });
    const list = async () => (await ana("GET", `/api/webhooks/${id}/deliveries`)).body;

    expect((await ana("PATCH", `/api/webhooks/${id}`, { paused: true })).body.paused).toBe(true);
    await tell("while-paused");
    expect(await list()).toEqual([]);
    failures = 1;
    await ana("POST", `/api/webhooks/${id}/test`);
    // The silent servers of the test before can hold both places for 10 seconds.
    await until(async () => (await list())[0]?.status === "failed", 15_000);
    const [failed] = await list();
    expect(failed).toMatchObject({ event: "test", error: "Your server answered 500." });

    const again = `/api/webhooks/${id}/deliveries/${failed.id}/retry`;
    const other = (await add("/other")).body.id;
    expect((await ana("POST", again.replace(id, other))).status).toBe(404);
    const eve = await server.signUp("eve");
    expect((await eve("POST", again)).status).toBe(404);
    expect((await eve("GET", `/api/webhooks/${id}/deliveries`)).status).toBe(404);
    expect((await eve("PATCH", `/api/webhooks/${id}`, { paused: false })).status).toBe(404);
    expect((await ana("POST", again)).status).toBe(200);
    await until(async () => (await list())[0].status === "sent");
    expect((await list())[0]).toMatchObject({ id: failed.id, error: null });
    expect((await ana("POST", again)).status).toBe(409);

    await ana("PATCH", `/api/webhooks/${id}`, { paused: false });
    for (let i = 0; i < 21; i++) await tell(`event-${i}`);
    const last = await list();
    expect(last.length).toBe(20);
    expect(last[0].event).toBe("export.finished");
    // Waits for the last answers, so that they do not count in another test.
    const waiting = and(eq(jobRows.type, "webhook.send"), isNull(jobRows.finishedAt));
    await until(async () => (await database.db.$count(jobRows, waiting)) === 0, 10_000);

    // Only messages that ended over 30 days ago go. One still being tried stays, however old.
    const [newest, old, stuck] = last;
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 3600_000);
    const change = (job: string, values: Partial<typeof jobRows.$inferInsert>) =>
      database.db.update(jobRows).set(values).where(eq(jobRows.id, job));
    await change(newest.id, { finishedAt: daysAgo(29) });
    await change(old.id, { finishedAt: daysAgo(31) });
    await change(stuck.id, { createdAt: daysAgo(31), finishedAt: null });
    const { jobs } = server.services;
    const work = await jobs.enqueue({ type: "export.old", ownerId: ana.userId, payload: {} });
    await change(work.id, { status: "succeeded", finishedAt: daysAgo(31) });
    await webhooks.removeOld();
    const left = (await database.db.select({ id: jobRows.id }).from(jobRows)).map((r) => r.id);
    expect([newest, old, stuck, work].map((job) => left.includes(job.id))).toEqual([
      ...[true, false, true, true],
    ]);
    await change(stuck.id, { finishedAt: new Date() });
    for (const made of [id, other]) await ana("DELETE", `/api/webhooks/${made}`);
  });
});

test("adding many at once stops at the limit", async () => {
  const made = await Promise.all(Array.from({ length: 25 }, () => add("https://example.com/hook")));
  expect(made.filter((m) => m.status === 201).length).toBe(10);
  expect(made.filter((m) => m.body.error?.code === "too_many").length).toBe(15);
  for (const { status, body } of made) {
    if (status === 201) await ana("DELETE", `/api/webhooks/${body.id}`);
  }
});

test("webhooks belong to one person", async () => {
  const { id } = (await add("https://example.com/hook")).body;
  const bob = await server.signUp("bob");
  expect((await bob("GET", "/api/webhooks")).body).toEqual([]);
  expect((await bob("DELETE", `/api/webhooks/${id}`)).status).toBe(404);
  expect((await bob("POST", `/api/webhooks/${id}/test`)).status).toBe(404);
  await ana("DELETE", `/api/webhooks/${id}`);
});
