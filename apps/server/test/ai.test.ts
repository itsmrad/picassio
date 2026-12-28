import { APICallError, generateText, streamText } from "ai";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { estimateTokens, mayBeCharged } from "../src/ai/ai.ts";
import { jobs as jobRows, usage } from "../src/db/schema.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
});
afterAll(() => server.close());

const call = { provider: "anthropic", model: "m", maxUsd: 1 } as const;

test("parallel calls cannot pass a run's budget together", async () => {
  const { spending } = server.services;
  const context = { ownerId, purpose: "test", runId: "run_a", runLimitUsd: 3 };
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () => spending.reserve(context, { ...call, paidBy: "user" })),
  );
  const granted = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  expect(granted).toHaveLength(3);
  await granted[0]!.settle(0.25, { input: 10 });
  await granted[1]!.release();
  expect(await spending.runTotal("run_a")).toBeCloseTo(1.25);
  await spending.reserve(context, { ...call, paidBy: "user" });
});

test("this server's keys stop at their limit, but users' own keys do not", async () => {
  const { spending } = server.services;
  const context = { ownerId, purpose: "test" };
  const paid = (paidBy: "user" | "platform") =>
    spending.reserve(context, { ...call, provider: "fal", maxUsd: 4, paidBy });
  await paid("platform");
  await expect(paid("platform")).rejects.toMatchObject({ code: "platform_limit" });
  await paid("user");
});

test("calls of several people cannot pass this server's limit together", async () => {
  const { spending } = server.services;
  const people = [ownerId, (await server.signUp("eve")).userId];
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) =>
      spending.reserve(
        { ownerId: people[i % 2]!, purpose: "test" },
        { ...call, provider: "elevenlabs", paidBy: "platform" },
      ),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
});

test("a cost that makes no sense counts as what was set aside", async () => {
  const { spending } = server.services;
  const context = { ownerId, purpose: "test", runId: "run_odd", runLimitUsd: 5 };
  const reserve = (maxUsd = 1) => spending.reserve(context, { ...call, maxUsd, paidBy: "user" });
  for (const cost of [Number.NaN, -30, Number.POSITIVE_INFINITY, undefined])
    await (await reserve()).settle(cost, {});
  expect(await spending.runTotal("run_odd")).toBe(4);
  await expect(reserve(100_000)).rejects.toMatchObject({ code: "run_limit" });
  await (await reserve()).settle(0, {});
  expect(await spending.runTotal("run_odd")).toBe(4);
});

test("nothing fits a limit when the sum so far is not a number", async () => {
  const { spending, database } = server.services;
  const context = { ownerId, purpose: "test", runId: "run_nan", runLimitUsd: 5 };
  const own = { ...call, provider: "sarvam", maxUsd: 0.01 };
  const { id } = await spending.reserve(context, { ...own, paidBy: "platform" });
  const costUsd = Number.NaN;
  await database.db.update(usage).set({ costUsd }).where(eq(usage.id, id));
  const run = spending.reserve(context, { ...own, paidBy: "user" });
  await expect(run).rejects.toMatchObject({ code: "run_limit" });
  const platform = spending.reserve({ ownerId, purpose: "test" }, { ...own, paidBy: "platform" });
  await expect(platform).rejects.toMatchObject({ code: "platform_limit" });
  expect((await spending.allowance("sarvam")).usedShare).toBe(1);
  await database.db.delete(usage).where(eq(usage.id, id));
});

test("knows which failed calls may still be charged", () => {
  const refused = (statusCode?: number, cause?: unknown) =>
    new APICallError({ message: "no", url: "", requestBodyValues: {}, statusCode, cause });
  expect(mayBeCharged(refused(429))).toBe(false);
  expect(mayBeCharged(refused(529))).toBe(false);
  const offline = Object.assign(new Error("offline"), { code: "ECONNREFUSED" });
  expect(mayBeCharged(refused(undefined, new TypeError("fetch failed", { cause: offline })))).toBe(
    false,
  );
  expect(mayBeCharged(refused(200))).toBe(true);
  // A gateway stopped waiting, but the provider may have finished the work.
  expect(mayBeCharged(refused(504))).toBe(true);
  expect(mayBeCharged(new DOMException("stopped", "AbortError"))).toBe(true);
  expect(mayBeCharged("cancelled")).toBe(true);
});

test("a model without a key explains what to do", async () => {
  const model = server.services.ai.model(
    { ownerId, purpose: "test" },
    "anthropic/claude-haiku-5-5",
  );
  await expect(model).rejects.toMatchObject({ code: "no_key" });
});

test("money counts until its call is settled or known to be unsent, however old it is", async () => {
  const { spending, database } = server.services;
  const context = { ownerId, purpose: "test", runId: "run_old", runLimitUsd: 1 };
  const reserve = () => spending.reserve(context, { ...call, paidBy: "user" });
  const { id } = await reserve();
  const createdAt = new Date(Date.now() - 23 * 3600_000);
  await database.db.update(usage).set({ createdAt }).where(eq(usage.id, id));
  await expect(reserve()).rejects.toMatchObject({ code: "run_limit" });
  // Another process can pick it up by its id.
  await spending.resume(id).settle(0.5, {});
  expect(await spending.runTotal("run_old")).toBe(0.5);
  const [row] = await database.db.select().from(usage).where(eq(usage.id, id));
  expect(row!.durationMs).toBeGreaterThan(22 * 3600_000);
});

/** Calls a model whose provider answers with `reply`, and returns what was written down. */
async function metered(
  runId: string,
  reply: (signal?: AbortSignal | null) => Response | Promise<Response>,
  run: (model: Awaited<ReturnType<typeof server.services.ai.model>>) => Promise<unknown>,
) {
  const { config, ai, database } = server.services;
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (_, init) => reply(init?.signal));
  config.ANTHROPIC_API_KEY = "test";
  try {
    const context = { ownerId, purpose: "test", runId };
    await run(await ai.model(context, "anthropic/claude-opus-5-6")).catch(() => {});
  } finally {
    config.ANTHROPIC_API_KEY = undefined;
    fetch.mockRestore();
  }
  return database.db.select().from(usage).where(eq(usage.runId, runId));
}
const ask = { prompt: "Hello", maxRetries: 0 };
const answer = () =>
  Response.json({
    type: "message",
    id: "msg",
    model: "claude-opus-5-6",
    role: "assistant",
    content: [{ type: "text", text: "Hello" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 1000 },
  });

test("an answer that was paid for is returned and counted when it cannot be written down", async () => {
  const { db } = server.services.database;
  let text = "";
  const rows = await metered("run_unsettled", answer, async (model) => {
    const update = db.update.bind(db);
    // The first writes down that the call is being sent, the second what it cost.
    vi.spyOn(db, "update")
      .mockImplementationOnce(update)
      .mockImplementationOnce(() => {
        const failed = Promise.reject(new Error("The database is away."));
        return { set: () => ({ where: () => failed }) } as never;
      });
    text = (await generateText({ ...ask, model })).text;
  });
  expect(text).toBe("Hello");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.costUsd).toBeGreaterThan(0.02);
});

test("a call that was stopped is charged, a refused one is not", async () => {
  const stop = new AbortController();
  const stopped = await metered(
    "run_stopped",
    (signal) =>
      new Promise((_, reject) => {
        signal!.addEventListener("abort", () => reject(signal!.reason));
        setTimeout(() => stop.abort(), 20);
      }),
    (model) => generateText({ ...ask, model, abortSignal: stop.signal }),
  );
  expect(stopped).toMatchObject([{ status: "unknown" }]);
  expect(stopped[0]!.costUsd).toBeGreaterThan(0.02);
  const refused = await metered(
    "run_refused",
    () => Response.json({ type: "error", error: { type: "x", message: "No" } }, { status: 400 }),
    (model) => generateText({ ...ask, model }),
  );
  expect(refused).toEqual([]);
});

test("a call that may have been answered counts in full, one that never left is free", async () => {
  const lost = (code: string) => () =>
    Promise.reject(
      new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) }),
    );
  const gateway = () => new Response("Gateway Timeout", { status: 504 });
  const replies = {
    reset: lost("ECONNRESET"),
    headers: lost("UND_ERR_HEADERS_TIMEOUT"),
    gateway,
  };
  for (const [name, reply] of Object.entries(replies)) {
    const whole = await metered(`run_${name}`, reply, (model) => generateText({ ...ask, model }));
    const stream = await metered(`run_${name}_stream`, reply, async (model) =>
      streamText({ ...ask, model, onError: () => {} }).consumeStream(),
    );
    for (const [row] of [whole, stream]) {
      expect([name, row?.status]).toEqual([name, "unknown"]);
      // The 16,000 tokens an answer may have.
      expect(row!.costUsd).toBeGreaterThan(0.3);
    }
  }
  const never = await metered("run_never", lost("ECONNREFUSED"), (model) =>
    generateText({ ...ask, model }),
  );
  expect(never).toEqual([]);
});

test("a stream without a final count is charged for its prompt and the longest answer", async () => {
  const parts = [
    {
      type: "message_start",
      message: {
        id: "msg",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-6",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 10,
          cache_read_input_tokens: 2000,
          cache_creation_input_tokens: 1000,
          output_tokens: 1,
        },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "word" } },
  ];
  const encode = (list: typeof parts) =>
    new TextEncoder().encode(
      list.map((p) => `event: ${p.type}\ndata: ${JSON.stringify(p)}\n\n`).join(""),
    );
  type Ending = (stream: ReadableStreamDefaultController) => void;
  const cut = async (runId: string, sent: typeof parts, end: Ending, signal?: AbortSignal) => {
    const rows = await metered(
      runId,
      (abort) => {
        const body = new ReadableStream({
          start(stream) {
            abort?.addEventListener("abort", () => stream.error(abort.reason));
            stream.enqueue(encode(sent));
            setTimeout(() => end(stream), 20);
          },
        });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      },
      async (model) =>
        streamText({ ...ask, model, abortSignal: signal, onError: () => {} }).consumeStream(),
    );
    expect(rows).toHaveLength(1);
    // Whoever stops a stream does not wait until it is written down.
    return until(async () => {
      const [row] = await server.services.database.db
        .select()
        .from(usage)
        .where(eq(usage.runId, runId));
      return row!.status !== "sent" && row!;
    });
  };
  const stop = new AbortController();
  const known = [
    await cut("run_cut", parts, (stream) => stream.close()),
    await cut("run_dropped", parts, (stream) => stream.error(new Error("reset"))),
    await cut("run_halted", parts, () => stop.abort(), stop.signal),
  ];
  for (const { status, costUsd } of known) {
    expect(status).toBe("unknown");
    // 10 new, 2000 cached, and 1000 stored tokens, and the 16,000 an answer may have.
    expect(costUsd).toBeCloseTo((10 * 4 + 2000 * 0.2 + 1000 * 5 + 16_000 * 20) / 1e6, 8);
  }
  const silent = await cut("run_silent", [], (stream) => stream.close());
  expect(silent.status).toBe("unknown");
  expect(silent.costUsd).toBeGreaterThan(0.32);
});

test("a call that a crash left open is closed after a day, unless its job still runs", async () => {
  const { spending, database, jobs } = server.services;
  const job = await jobs.enqueue({ type: "nobody", ownerId, payload: {} });
  const reserve = async (name: string, hours: number, jobId?: string) => {
    const context = { ownerId, purpose: name, runId: "run_crashed", runLimitUsd: 99 };
    const reservation = await spending.reserve(context, { ...call, paidBy: "user" });
    const createdAt = new Date(Date.now() - hours * 3600_000);
    await database.db.update(usage).set({ createdAt, jobId }).where(eq(usage.id, reservation.id));
    return reservation;
  };
  await reserve("old, not sent", 25);
  await (await reserve("old, sent", 25)).sent();
  await (await reserve("old, its job is deleted", 25, "job_deleted")).sent();
  await (await reserve("old, its job goes on", 25, job.id)).sent();
  await (await reserve("new", 23)).sent();
  const ended = await jobs.enqueue({ type: "nobody", ownerId, payload: {} });
  await database.db.update(jobRows).set({ status: "failed" }).where(eq(jobRows.id, ended.id));
  await reserve("its job ended, not sent", 0, ended.id);
  await (await reserve("its job ended, sent", 0, ended.id)).sent();
  await spending.closeJobs();
  const rows = await database.db.select().from(usage).where(eq(usage.runId, "run_crashed"));
  expect(Object.fromEntries(rows.map((r) => [r.purpose, r.status]))).toEqual({
    "old, sent": "unknown",
    "old, its job is deleted": "unknown",
    "old, its job goes on": "sent",
    "its job ended, sent": "unknown",
    new: "sent",
  });
});

test("counts scripts whose characters are whole tokens", () => {
  const text = "字".repeat(9000);
  const prompt = [{ role: "user" as const, content: [{ type: "text" as const, text }] }];
  expect(estimateTokens({ prompt })).toBeGreaterThanOrEqual(9000);
});

// Costs a fraction of a cent. Runs only with a real key.
test.runIf(process.env.LIVE_AI)("records what a real answer cost", async () => {
  const { config, ai, database } = server.services;
  config.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  const model = await ai.model({ ownerId, purpose: "live" }, "anthropic/claude-haiku-5-5");
  expect(await streamText({ model, prompt: "Reply with the word ready." }).text).toMatch(/ready/i);
  const row = (await database.db.select().from(usage)).find((r) => r.purpose === "live")!;
  expect(row.status).toBe("spent");
  expect(row.units.output).toBeGreaterThan(0);
  expect(row.costUsd).toBeGreaterThan(0);
  expect(row.costUsd).toBeLessThan(0.001);
});

test("a letter of another script counts as a whole token", () => {
  const tokens = (text: string) =>
    estimateTokens({ prompt: [{ role: "system", content: text }], tools: [] });
  const added = (letter: string) => tokens(letter.repeat(3000)) - tokens("");
  expect(added("a")).toBe(1000);
  expect(added("क")).toBe(3000);
});
