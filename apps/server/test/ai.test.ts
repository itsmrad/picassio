import { APICallError, streamText } from "ai";
import { afterAll, beforeAll, expect, test } from "vitest";
import { estimateTokens, mayBeCharged } from "../src/ai/ai.ts";
import { usage } from "../src/db/schema.ts";
import { testServer } from "./helpers.ts";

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
