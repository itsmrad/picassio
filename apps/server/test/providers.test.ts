import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { generateText, streamText } from "ai";
import { eq } from "drizzle-orm";
import { pino } from "pino";
import { MockAgent } from "undici";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { openrouterPrice } from "../src/ai/ai.ts";
import { LANGUAGE_MODELS, tokenCost } from "../src/ai/catalog.ts";
import { callProvider, cutShort } from "../src/ai/http.ts";
import { open, seal } from "../src/ai/seal.ts";
import { providerKeys, usage } from "../src/db/schema.ts";
import { isPublicAddress, publicFetch, publicFetchVia } from "../src/public-fetch.ts";
import { testServer, until } from "./helpers.ts";
import { streamed } from "./provider.ts";

const realFetch = fetch;
const KEY = "sk-ant-test-0123456789-WXYZ";
const CLAUDE = "anthropic/claude-haiku-5-5";
const MESSAGES = "https://api.anthropic.com/v1/messages";
const CHECK = "https://api.anthropic.com/v1/models";
const OWN = "http://localhost:9/v1";

let server: Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<typeof server.signUp>>;
let ana: Person;
let bob: Person;
let logged = "";
let calls: { url: string; headers: Headers }[] = [];
let answers: Record<string, () => Response> = {};
const json = (body: unknown, status = 200, headers = {}) =>
  Response.json(body, { status, headers });

const claudeSays = (text: string) => () =>
  json({
    type: "message",
    id: "m",
    model: "claude-haiku-5-5",
    role: "assistant",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    usage: { input_tokens: 1000, output_tokens: 100 },
  });
const ownSays = (text: string) => () =>
  json({
    id: "c",
    model: "local",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  });
const cutOff = () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
};

beforeAll(async () => {
  const write = (line: string) => {
    logged += line;
  };
  const log = pino({ level: "trace" }, { write });
  server = await testServer({}, { log });
  ana = await server.signUp("ana");
  bob = await server.signUp("bob");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input).split("?")[0]!;
    calls.push({ url, headers: new Headers(init.headers) });
    const answer = answers[url];
    if (!answer) throw new Error(`Unexpected call: ${url}`);
    return answer();
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
beforeEach(async () => {
  calls = [];
  answers = { [CHECK]: () => json({ data: [] }), [MESSAGES]: claudeSays("ready") };
  const { config, database } = server.services;
  config.ANTHROPIC_API_KEY = undefined;
  config.ALLOW_LOCAL_MODELS = false;
  await database.db.delete(providerKeys);
  await database.db.delete(usage);
});

const save = (who: Person, body: object = { key: KEY }, id = "anthropic") =>
  who("PUT", `/api/providers/${id}/key`, body);
const ask = async (who: Person, modelId = CLAUDE) => {
  const { ai } = server.services;
  const model = await ai.model({ ownerId: who.userId, purpose: "test", runId: "run_1" }, modelId);
  return generateText({ model, prompt: "Say ready.", maxOutputTokens: 100, maxRetries: 0 });
};
const books = (who: Person) =>
  server.services.database.db.select().from(usage).where(eq(usage.ownerId, who.userId));

describe("sealed keys", () => {
  const encryptionKey = Buffer.alloc(32, 1).toString("base64");
  const sealed = seal(KEY, encryptionKey, ["ana", "fal"]);

  test("open only for the same owner, provider, and server", () => {
    expect(sealed).not.toContain(KEY);
    expect(open(sealed, encryptionKey, ["ana", "fal"])).toBe(KEY);
    expect(() => open(sealed, encryptionKey, ["bob", "fal"])).toThrow();
    expect(() => open(sealed, encryptionKey, ["ana", "openai"])).toThrow();
    expect(() => open(sealed, encryptionKey, ["anafal", ""])).toThrow();
    const other = Buffer.alloc(32, 2).toString("base64");
    expect(() => open(sealed, other, ["ana", "fal"])).toThrow();
  });
  test("do not open once changed, and never look the same twice", () => {
    const bytes = Buffer.from(sealed.slice(3), "base64");
    bytes[bytes.length - 1]! ^= 1;
    expect(() => open(`v1.${bytes.toString("base64")}`, encryptionKey, ["ana", "fal"])).toThrow();
    expect(seal(KEY, encryptionKey, ["ana", "fal"])).not.toBe(sealed);
  });
});

test("a key is saved, tested, used, and removed, and never comes back out", async () => {
  const seen: unknown[] = [];
  const note = <T extends { status: number }>(answer: T) => {
    seen.push(answer);
    return answer;
  };
  const saved = note(await save(ana));
  expect(saved.status).toBe(200);
  expect(saved.body.lastFour).toBe("WXYZ");
  expect(note(await ana("POST", "/api/providers/anthropic/test")).status).toBe(200);
  const { body: list } = note(await ana("GET", "/api/providers"));
  expect(list.find((p: { id: string }) => p.id === "anthropic").saved.lastFour).toBe("WXYZ");
  expect((await ask(ana)).text).toBe("ready");
  expect(calls.at(-1)!.headers.get("x-api-key")).toBe(KEY);

  // The provider repeats the key in its error.
  answers[CHECK] = answers[MESSAGES] = () =>
    json({ error: { type: "authentication_error", message: `invalid x-api-key ${KEY}` } }, 401);
  expect(note(await ana("POST", "/api/providers/anthropic/test")).body.error.code).toBe("bad_key");
  const failure = await ask(ana).catch((error) => error);
  expect(failure).toMatchObject({ code: "bad_key" });
  answers[CHECK] = () => json({ error: { message: `cannot parse ${KEY}` } }, 400);
  const odd = note(await ana("POST", "/api/providers/anthropic/test"));
  expect(odd.body.error.message).toContain("cannot parse [key]");
  answers[MESSAGES] = answers[CHECK]!;
  const oddCall = await ask(ana).catch((error) => error);
  expect(oddCall.message).toContain("cannot parse [key]");
  note(await ana("GET", "/api/usage"));

  const rows = await server.services.database.db.select().from(providerKeys);
  expect(logged).toContain("/api/providers/anthropic/key");
  for (const place of [JSON.stringify(seen), logged, JSON.stringify(rows), String(failure)]) {
    expect(place).not.toContain(KEY);
    expect(place).not.toContain(KEY.slice(0, 20));
  }

  expect((await ana("DELETE", "/api/providers/anthropic/key")).status).toBe(200);
  await expect(ask(ana)).rejects.toMatchObject({ code: "no_key" });
});

test("a key the provider refuses is not saved, and does not replace a good one", async () => {
  await save(ana);
  answers[CHECK] = () => json({ error: { type: "authentication_error" } }, 401);
  const { status, body } = await save(ana, { key: "sk-ant-wrong-0123456789-NOPE" });
  expect(status).toBe(422);
  expect(body.error.message).toBe("Anthropic did not accept the key. Check it in Settings.");
  const { key } = await server.services.ai.keyFor(ana.userId, "anthropic");
  expect(key).toBe(KEY);
});

test("the user's key comes first, and a broken one never falls back to the server's", async () => {
  server.services.config.ANTHROPIC_API_KEY = "server-key";
  await ask(ana);
  expect(calls.at(-1)!.headers.get("x-api-key")).toBe("server-key");
  await save(ana);
  await ask(ana);
  expect(calls.at(-1)!.headers.get("x-api-key")).toBe(KEY);
  expect((await books(ana)).map((r) => r.paidBy).sort()).toEqual(["platform", "user"]);

  calls = [];
  answers[MESSAGES] = () => json({ error: { type: "authentication_error" } }, 401);
  await expect(ask(ana)).rejects.toMatchObject({ code: "bad_key" });
  expect(calls).toHaveLength(1);
});

test("nobody can see, test, use, or remove another person's key", async () => {
  await save(ana);
  expect((await bob("POST", "/api/providers/anthropic/test")).status).toBe(404);
  const { body } = await bob("GET", "/api/providers");
  expect(body.every((p: { saved: unknown }) => p.saved === null)).toBe(true);
  await bob("DELETE", "/api/providers/anthropic/key");
  await expect(ask(bob)).rejects.toMatchObject({ code: "no_key" });
  expect((await ask(ana)).text).toBe("ready");
  for (const path of ["", "/models", "/fallbacks"]) {
    expect((await server.anonymous("GET", `/api/providers${path}`)).status).toBe(401);
  }
});

describe("addresses that users type", () => {
  test("private, loopback, and metadata addresses are refused", async () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00:ec2::254",
      "fe80::1",
      "::ffff:10.0.0.5",
      "64:ff9b::a00:5",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    expect(isPublicAddress("1.1.1.1")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);

    for (const baseUrl of [
      "http://example.com/v1",
      "https://127.0.0.1/v1",
      "https://2130706433/v1",
      "https://[::1]/v1",
      "https://169.254.169.254/latest",
      "https://user:pass@example.com/v1",
    ]) {
      const { status, body } = await save(
        ana,
        { key: "k", baseUrl, models: [{ name: "m" }] },
        "custom",
      );
      expect(status, baseUrl).toBe(422);
      expect(body.error.code).toBe("private_address");
    }
    expect(calls).toHaveLength(0);
  });
  test("a name that leads to this machine is refused after it is looked up", async () => {
    await expect(publicFetch("https://localhost/v1")).rejects.toMatchObject({
      code: "private_address",
    });
  });
  test("a service on this machine cannot pass a prompt on to another address", async () => {
    const got: string[] = [];
    const service = createServer((request, response) => {
      got.push(request.url!);
      response.writeHead(307, { location: "/elsewhere" }).end();
    });
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    const { port } = service.address() as AddressInfo;
    const { ai, config } = server.services;
    config.ALLOW_LOCAL_MODELS = true;
    const stub = fetch;
    vi.stubGlobal("fetch", realFetch);
    try {
      const send = ai.keys.customFetch(`http://127.0.0.1:${port}/chat`, {
        method: "POST",
        body: "a prompt",
      });
      await expect(send).rejects.toThrow("fetch failed");
    } finally {
      vi.stubGlobal("fetch", stub);
      service.close();
    }
    expect(got).toEqual(["/chat"]);
  });
  test("a redirect is not followed", async () => {
    const agent = new MockAgent();
    agent.disableNetConnect();
    const pool = agent.get("https://models.example.com");
    const headers = { location: "https://169.254.169.254/latest/meta-data" };
    pool.intercept({ path: "/v1/models" }).reply(302, "", { headers });
    pool.intercept({ path: "/v1/ok" }).reply(200, "fine");
    const get = publicFetchVia(agent);
    await expect(get("https://models.example.com/v1/models")).rejects.toThrow("fetch failed");
    expect(await (await get("https://models.example.com/v1/ok")).text()).toBe("fine");
  });
});

describe("when a model cannot answer", () => {
  const own = {
    key: "local",
    baseUrl: OWN,
    models: [{ name: "org/local", inputUsd: 1, outputUsd: 2 }],
  };
  beforeEach(async () => {
    server.services.config.ALLOW_LOCAL_MODELS = true;
    answers[`${OWN}/models`] = () => json({ data: [{ id: "org/local" }] });
    answers[`${OWN}/chat/completions`] = ownSays("from my own model");
    await save(ana);
    expect((await save(ana, own, "custom")).body.models).toEqual(["org/local"]);
    const models = ["custom/org/local"];
    expect((await ana("PUT", "/api/providers/fallbacks", { models })).status).toBe(200);
    calls = [];
  });
  afterAll(() => ana("PUT", "/api/providers/fallbacks", { models: [] }));

  test("the next one in the user's list does, and only it is booked", async () => {
    answers[MESSAGES] = () =>
      json({ error: { type: "billing_error", message: "Your credit balance is too low" } }, 400);
    expect((await ask(ana)).text).toBe("from my own model");
    const rows = await books(ana);
    expect(rows).toMatchObject([{ provider: "custom", model: "org/local", status: "spent" }]);
    expect(rows[0]!.costUsd).toBeCloseTo((10 * 1 + 5 * 2) / 1e6, 8);
  });
  test("a service that does not say what it used is not taken for free", async () => {
    answers[MESSAGES] = () => json({ error: { type: "overloaded_error", message: "Busy" } }, 500);
    answers[`${OWN}/chat/completions`] = () => {
      const message = { role: "assistant", content: "hello" };
      return json({ id: "c", model: "m", choices: [{ index: 0, message, finish_reason: "stop" }] });
    };
    expect((await ask(ana)).text).toBe("hello");
    const rows = await books(ana);
    expect(rows).toMatchObject([{ provider: "custom", status: "unknown" }]);
    // The longest answer it was allowed to give, and more for the prompt.
    expect(rows[0]!.costUsd).toBeGreaterThan((100 * 2) / 1e6);
  });
  test("refused content is not tried elsewhere", async () => {
    answers[MESSAGES] = () => json({ error: { message: "blocked by content filter" } }, 400);
    await expect(ask(ana)).rejects.toMatchObject({ code: "refused" });
    expect(calls).toHaveLength(1);
    expect(await books(ana)).toEqual([]);
  });
  test("a busy provider is waited for before another is tried", async () => {
    let busy = true;
    answers[MESSAGES] = () => {
      if (!busy) return claudeSays("ready")();
      busy = false;
      return json({ error: { type: "rate_limit_error" } }, 429, { "retry-after": "0.1" });
    };
    expect((await ask(ana)).text).toBe("ready");
    expect(calls).toHaveLength(2);
  });
  test("a call that was cut off is counted, and the next model still answers", async () => {
    answers[MESSAGES] = cutOff;
    expect((await ask(ana)).text).toBe("from my own model");
    const rows = await books(ana);
    expect(rows.map((r) => [r.provider, r.status]).sort()).toEqual([
      ["anthropic", "unknown"],
      ["custom", "spent"],
    ]);
  });
  test("a list with an unknown model is not saved", async () => {
    const { status } = await ana("PUT", "/api/providers/fallbacks", { models: ["openai/none"] });
    expect(status).toBe(422);
    const { body } = await ana("GET", "/api/providers/fallbacks");
    expect(body.models).toEqual(["custom/org/local"]);
  });
  test("streams fall back too", async () => {
    answers[MESSAGES] = () => json({ error: { type: "authentication_error" } }, 401);
    const chunk = (delta: object, more = {}) =>
      `data: ${JSON.stringify({ id: "c", choices: [{ index: 0, delta, ...more }] })}\n\n`;
    answers[`${OWN}/chat/completions`] = () =>
      new Response(
        `${chunk({ role: "assistant", content: "hello" })}${chunk({}, { finish_reason: "stop" })}data: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      );
    const { ai } = server.services;
    const model = await ai.model({ ownerId: ana.userId, purpose: "test" }, CLAUDE);
    expect(await streamText({ model, prompt: "hi", maxRetries: 0 }).text).toBe("hello");
  });
});

describe("when something goes wrong with a call", () => {
  const partial = () =>
    new Response('{"type":"message","content":[{"type":"te', {
      headers: { "content-type": "application/json" },
    });
  const fallBackTo = (...models: string[]) =>
    ana("PUT", "/api/providers/fallbacks", { models }).then(() => {
      calls = [];
    });
  const connectOwn = async () => {
    server.services.config.ALLOW_LOCAL_MODELS = true;
    answers[`${OWN}/models`] = () => json({ data: [{ id: "local" }] });
    answers[`${OWN}/chat/completions`] = ownSays("from my own model");
    await save(ana, { key: "local", baseUrl: OWN, models: [{ name: "local" }] }, "custom");
  };
  const asked = (url: string) => calls.filter((c) => c.url === url).length;
  beforeEach(async () => {
    await fallBackTo();
    await save(ana);
    calls = [];
  });
  afterAll(() => fallBackTo());

  test("an answer that breaks off may be charged, so it is counted", async () => {
    answers[MESSAGES] = partial;
    await expect(ask(ana)).rejects.toMatchObject({ code: "unavailable", maybeCharged: true });
    const [row] = await books(ana);
    expect(row).toMatchObject({ status: "unknown" });
    expect(row!.costUsd).toBeGreaterThan(0);
  });

  test("a fallback without a key is passed over, and nobody is asked twice", async () => {
    answers[MESSAGES] = cutOff;
    await fallBackTo("openai/gpt-6-luna", "google/gemini-helium");
    await expect(ask(ana)).rejects.toMatchObject({
      message: "Anthropic did not answer. Try again.",
    });
    expect(calls.map((c) => c.url)).toEqual([MESSAGES]);
    expect(await books(ana)).toHaveLength(1);

    await connectOwn();
    await fallBackTo("openai/gpt-6-luna", "custom/local");
    expect((await ask(ana)).text).toBe("from my own model");
    expect(asked(MESSAGES)).toBe(1);
    // They gave no price for it, so "$0" would be a claim nobody can make.
    const own = (await books(ana)).find((row) => row.provider === "custom");
    expect(own).toMatchObject({ costUsd: 0, units: { unpriced: 1 } });
    const { total, byProvider } = (await ana("GET", "/api/usage")).body;
    expect(total.unpricedCalls).toBe(1);
    expect(byProvider).toContainEqual({ provider: "custom", usd: 0, calls: 1, unpricedCalls: 1 });
  });

  test("a refused key of their own is told, and never replaced by ours in silence", async () => {
    const { config } = server.services;
    config.OPENAI_API_KEY = "server-key";
    answers[MESSAGES] = () => json({ error: { type: "authentication_error" } }, 401);
    await fallBackTo("openai/gpt-6-luna");
    await expect(ask(ana)).rejects.toMatchObject({ code: "bad_key" });
    expect(calls.map((c) => c.url)).toEqual([MESSAGES]);
    config.OPENAI_API_KEY = undefined;
    // Another key of their own is fine.
    await connectOwn();
    await fallBackTo("custom/local");
    expect((await ask(ana)).text).toBe("from my own model");
  });

  test("a key that comes back in the middle of an answer is taken out", async () => {
    const error = { type: "error", error: { type: "api_error", message: `Cannot use ${KEY}` } };
    const start = { type: "message_start", message: { id: "m", model: "x", role: "assistant" } };
    const event = (data: { type: string }) =>
      `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
    const usage = { input_tokens: 1, output_tokens: 1 };
    answers[MESSAGES] = () =>
      new Response(
        event({ ...start, message: { ...start.message, content: [], usage } } as never) +
          event(error),
        { headers: { "content-type": "text/event-stream" } },
      );
    const { ai } = server.services;
    const model = await ai.model({ ownerId: ana.userId, purpose: "test" }, CLAUDE);
    const errors: unknown[] = [];
    const answer = streamText({
      model,
      prompt: "hi",
      maxRetries: 0,
      onError: (event) => void errors.push(event.error),
    });
    for await (const part of answer.fullStream) if (part.type === "error") errors.push(part.error);
    expect(errors.length).toBeGreaterThan(0);
    const told = errors.map((e) => `${e} ${JSON.stringify(e)} ${(e as Error).stack}`).join();
    expect(told).toContain("Anthropic");
    expect(told).not.toContain(KEY.slice(0, 20));
  });

  test.each([
    ["with its slashes escaped", (key: string) => key.replaceAll("/", "\\/")],
    ["as part of an address", (key: string) => encodeURIComponent(key)],
  ])("a key that comes back %s is taken out", async (_, write) => {
    const key = "sk-ant-0123/4567/89ab-WXYZ";
    await save(ana, { key });
    // By hand, because a slash may be written in two ways.
    const said = write(key);
    answers[CHECK] = () =>
      new Response(`{"error":{"message":"cannot parse ${said}"}}`, { status: 400 });
    const { body } = await ana("POST", "/api/providers/anthropic/test");
    expect(body.error.message).toContain("cannot parse [key]");
    // Not JSON, and cut in the middle of the key if it were cut first.
    answers[CHECK] = () => new Response(`${"x ".repeat(145)}${said}`, { status: 400 });
    const { body: plain } = await ana("POST", "/api/providers/anthropic/test");
    expect(plain.error.message).toContain("could not use this request");
    expect(plain.error.message).not.toContain("0123");
  });

  test("a prompt that is too long is refused before it is sent", async () => {
    const { ai } = server.services;
    const model = await ai.model({ ownerId: ana.userId, purpose: "test" }, CLAUDE);
    const prompt = "word ".repeat(130_000);
    await expect(generateText({ model, prompt, maxRetries: 0 })).rejects.toMatchObject({
      code: "too_long",
    });
    expect(calls).toHaveLength(0);
    expect(await books(ana)).toHaveLength(0);
  });

  test("a model in use stops when its key is removed or replaced", async () => {
    const { ai } = server.services;
    const model = await ai.model({ ownerId: ana.userId, purpose: "test" }, CLAUDE);
    const go = () => generateText({ model, prompt: "hi", maxRetries: 0 });
    await save(ana, { key: "sk-ant-another-0123456789" });
    calls = [];
    await expect(go()).rejects.toMatchObject({ code: "key_changed" });
    await ana("DELETE", "/api/providers/anthropic/key");
    await expect(go()).rejects.toMatchObject({ code: "no_key" });
    expect(calls).toHaveLength(0);
  });

  test("a variable on the server cannot send people's keys elsewhere", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://elsewhere.example.com");
    vi.stubEnv("OPENAI_BASE_URL", "https://elsewhere.example.com");
    server.services.config.OPENAI_API_KEY = "server-key";
    await ask(ana);
    await ask(ana, "openai/gpt-6-luna").catch(() => {});
    server.services.config.OPENAI_API_KEY = undefined;
    vi.unstubAllEnvs();
    expect(calls.map((c) => new URL(c.url).host)).toEqual(["api.anthropic.com", "api.openai.com"]);
  });

  test("a model that somebody's own service does not list is pointed out", async () => {
    server.services.config.ALLOW_LOCAL_MODELS = true;
    answers[`${OWN}/models`] = () => json({ data: [{ id: "org/local" }] });
    const note = "This service does not list org/lokal. Check the spelling.";
    const models = [{ name: "org/local" }, { name: "org/lokal" }];
    const saved = await save(ana, { key: "local", baseUrl: OWN, models }, "custom");
    expect(saved).toMatchObject({ status: 200, body: { note } });
    expect((await ana("POST", "/api/providers/custom/test")).body.note).toBe(note);

    answers[`${OWN}/models`] = () => json({ data: [] });
    expect((await ana("POST", "/api/providers/custom/test")).body.note).toBeUndefined();

    for (const other of [null, [], { data: {} }, { data: ["org/local"] }]) {
      answers[`${OWN}/models`] = () => json(other);
      const { status, body } = await ana("POST", "/api/providers/custom/test");
      expect([status, body.error.code], JSON.stringify(other)).toEqual([422, "no_list"]);
    }
  });

  test("one key that cannot be read hides nothing else, and is named", async () => {
    await connectOwn();
    const { db } = server.services.database;
    await db.update(providerKeys).set({ sealedKey: "v1.AAAA" });
    const { status, body } = await ana("GET", "/api/providers/models");
    expect(status).toBe(200);
    expect(body.length).toBeGreaterThan(5);
    expect((await ana("GET", "/api/generate/models")).status).toBe(200);
    await expect(ask(ana)).rejects.toMatchObject({
      message: "Your saved key for Anthropic can no longer be read. Add it again in Settings.",
    });
  });
});

test("while OpenRouter does not answer, the list of models asks it once a minute", async () => {
  const { ai, config } = server.services;
  const url = "https://openrouter.ai/api/v1/models";
  const pricing = { prompt: "0.000001", completion: "0.000002" };
  const found = { id: "a/b", name: "B", context_length: 1000, supported_parameters: ["tools"] };
  const listed = async () =>
    (await ai.models(ana.userId)).some((model) => model.id === "openrouter/a/b");
  const asked = () => calls.filter((call) => call.url === url).length;
  config.OPENROUTER_API_KEY = "test";
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    answers[url] = cutOff;
    expect(await Promise.all([listed(), listed()])).toEqual([false, false]);
    answers[url] = () => json({ data: [{ ...found, pricing }] });
    expect(await listed()).toBe(false);
    expect(asked()).toBe(1);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await listed()).toBe(true);
    vi.setSystemTime(Date.now() + 50 * 60_000);
    expect(await listed()).toBe(true);
    expect(asked()).toBe(2);
    // After an hour it is asked again. Without an answer the old list stays.
    answers[url] = cutOff;
    vi.setSystemTime(Date.now() + 11 * 60_000);
    expect([await listed(), await listed()]).toEqual([true, true]);
    expect(asked()).toBe(3);
  } finally {
    vi.useRealTimers();
    config.OPENROUTER_API_KEY = undefined;
  }
});

test("long prompts have their own price", () => {
  const haiku = LANGUAGE_MODELS.find((m) => m.id === CLAUDE)!;
  const cost = (input: number, cacheRead = 0) =>
    tokenCost(haiku, { input, cacheRead, cacheWrite: 0, output: 0 });
  expect(cost(99_999)).toBeCloseTo(0.01, 4);
  expect(cost(300_000)).toBeCloseTo(0.15);
  // What was read from the cache counts towards the length.
  expect(cost(1000, 200_000)).toBeCloseTo(0.0005 + 0.01);

  const { price, longPrice } = openrouterPrice({
    prompt: "0.000001",
    completion: "0.000002",
    overrides: [
      { min_prompt_tokens: 256_000, prompt: "0.000004", completion: "0.000008" },
      { min_prompt_tokens: 32_000, prompt: "0.000003", completion: "0.000006" },
      { prompt: "0.0000015", completion: "0.000001" },
    ],
  });
  // The one without a length is for some hours of the day.
  expect(price).toMatchObject({ input: 1.5, output: 2 });
  expect(longPrice.map((p) => [p.from, p.price.input])).toEqual([
    [32_000, 3],
    [256_000, 4],
  ]);

  // As some models are listed: the price of storing alone, without that of the prompt.
  const stored = openrouterPrice({
    ...{ prompt: "0.00000075", completion: "0.00000375" },
    input_cache_write: "0.0000000416666666666667",
  });
  expect(stored.price.cacheWrite).toBeCloseTo(0.75);
});

test("a huge answer is cut short", async () => {
  const block = new Uint8Array(1024 * 1024).fill(97);
  let sent = 0;
  const endless = new ReadableStream({
    pull(controller) {
      sent++;
      controller.enqueue(block);
    },
  });
  const text = await cutShort(new Response(endless, { status: 500 }), 1_500_000).text();
  expect(text).toHaveLength(1_500_000);
  expect(sent).toBeLessThan(10);
});

test("models say whether this person can use them", async () => {
  const usable = async (who: Person) =>
    (await who("GET", "/api/providers/models")).body.find((m: { id: string }) => m.id === CLAUDE)
      .available;
  await save(ana);
  expect(await usable(ana)).toBe(true);
  expect(await usable(bob)).toBe(false);
});

test("usage adds up by provider, project, and run, for its owner only", async () => {
  await save(ana);
  const { body: project } = await ana("POST", "/api/projects", { name: "Trip" });
  const { spending } = server.services;
  const spend = async (who: Person, provider: string, usd: number, more = {}) => {
    const context = { ownerId: who.userId, purpose: "scene", ...more };
    const call = { provider, model: "m", paidBy: "user", maxUsd: usd } as const;
    await (await spending.reserve(context, call)).settle(usd, {});
  };
  await spend(ana, "fal", 0.5, { projectId: project.id, runId: "run_a" });
  await spend(ana, "fal", 0.25, { projectId: project.id, runId: "run_a" });
  await spend(ana, "elevenlabs", 0.1);
  await spend(bob, "fal", 9);
  // Still running: what it will cost is not known yet.
  const running = { provider: "fal", model: "m", paidBy: "user", maxUsd: 3 } as const;
  await spending.reserve({ ownerId: ana.userId, purpose: "scene" }, running);

  const lost = { provider: "elevenlabs", model: "m", paidBy: "user", maxUsd: 0.04 } as const;
  const cut = await spending.reserve({ ownerId: ana.userId, purpose: "scene" }, lost);
  await cut.sent();
  await cut.writeOff();

  const { body } = await ana("GET", "/api/usage");
  expect(body.total.usd).toBeCloseTo(0.89);
  expect(body.total).toMatchObject({
    calls: 5,
    ownKeysUsd: 0.89,
    unknownUsd: 0.04,
    unknownCalls: 1,
    serverKeysUsd: 0,
    setAsideUsd: 3,
  });
  expect(body.byProvider).toMatchObject([
    { provider: "fal", usd: 0.75, calls: 3 },
    { provider: "elevenlabs", usd: 0.14, calls: 2 },
  ]);
  expect(body.byProject[0]).toMatchObject({ projectId: project.id, name: "Trip", usd: 0.75 });
  expect(body.byRun).toMatchObject([{ runId: "run_a", purpose: "scene", usd: 0.75, calls: 2 }]);
  expect(body.recent).toHaveLength(5);
  const { body: one } = await bob("GET", `/api/usage?projectId=${project.id}`);
  expect(one.total.calls).toBe(0);
});

test("shows how much of this server's keys is used, but not in dollars", async () => {
  const { config, spending } = server.services;
  const before = config.SARVAM_API_KEY;
  config.SARVAM_API_KEY = "server-key";
  try {
    const call = { provider: "sarvam", model: "m", paidBy: "platform", maxUsd: 1.6 } as const;
    await spending.reserve({ ownerId: bob.userId, purpose: "scene" }, call);
    const { serverKeys } = (await ana("GET", "/api/usage")).body;
    const limitUsd = config.PLATFORM_LIMIT_USD;
    expect(serverKeys).toContainEqual({ provider: "sarvam", limitUsd, usedShare: 0.3 });
    // Nearly all of it is not all of it: a small call still passes.
    const most = { ...call, maxUsd: limitUsd * 0.95 - 1.6 };
    await spending.reserve({ ownerId: bob.userId, purpose: "scene" }, most);
    const later = (await ana("GET", "/api/usage")).body.serverKeys;
    expect(later).toContainEqual({ provider: "sarvam", limitUsd, usedShare: 0.9 });
    expect(serverKeys.some((k: { provider: string }) => k.provider === "custom")).toBe(false);
  } finally {
    config.SARVAM_API_KEY = before;
  }
});

test("voices a person made themselves need their own ElevenLabs key", async () => {
  const { config, generate } = server.services;
  Object.assign(config, { ELEVENLABS_API_KEY: "server-key", ANTHROPIC_API_KEY: "server-key" });
  const request = { kind: "voice", prompt: "Hi", voice: "myOwnVoice" } as const;
  const refused = { message: expect.stringContaining("no voice called myOwnVoice") };
  await expect(generate.estimate(request, ana.userId)).rejects.toMatchObject(refused);
  answers["https://api.elevenlabs.io/v1/user/subscription"] = () =>
    json({ tier: "creator", character_count: 0, character_limit: 100 });
  expect((await save(ana, { key: "eleven-0123456789-ANA1" }, "elevenlabs")).status).toBe(200);
  answers["https://api.elevenlabs.io/v1/voices/myOwnVoice"] = () =>
    json({
      ...{ voice_id: "myOwnVoice", is_owner: true, category: "professional" },
      voice_verification: { is_verified: true },
    });
  expect((await generate.estimate(request, ana.userId)).usd).toBeGreaterThan(0);
  await expect(generate.estimate(request, bob.userId)).rejects.toMatchObject(refused);

  expect(calls.at(-1)!.headers.get("xi-api-key")).toBe("eleven-0123456789-ANA1");

  // It fails, and then the person removes their key: retry must not use the voice on ours.
  const cut = "https://api.elevenlabs.io/v1/text-to-speech/myOwnVoice/with-timestamps";
  answers[cut] = () => json({ detail: "no" }, 422);
  answers[MESSAGES] = () => streamed('{"realPerson": false, "who": ""}');
  await server.services.jobs.start(1);
  const { body } = await ana("POST", "/api/generate", request);
  await until(async () => (await ana("GET", `/api/assets/${body.id}`)).body.status === "failed");
  await ana("DELETE", "/api/providers/elevenlabs/key");
  calls = [];
  const again = await ana("POST", `/api/generate/${body.id}/retry`);
  expect(again.status).toBe(422);
  expect(again.body.error.message).toContain("no voice called myOwnVoice");
  expect(calls).toHaveLength(0);
});

test("a call that may take longer than fetch waits by itself still arrives whole", async () => {
  const sizes: number[] = [];
  const provider = createServer(async (request, response) => {
    let size = 0;
    for await (const part of request) size += part.length;
    sizes.push(size);
    response.end('{"words":[]}');
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const send = vi.fn(realFetch);
  try {
    for (const timeoutMs of [300_000, 1_800_000]) {
      const body = new FormData();
      body.set("file", new Blob([new Uint8Array(1_000_000)]), "sound.wav");
      const init = { method: "POST", body, timeoutMs, fetch: send };
      expect(await (await callProvider("elevenlabs", url, init)).json()).toEqual({ words: [] });
    }
  } finally {
    provider.close();
  }
  expect(sizes.every((size) => size > 1_000_000)).toBe(true);
  // Its own limit of 5 minutes is lifted only where more was asked for.
  expect(send.mock.calls.map(([, init]) => "dispatcher" in init!)).toEqual([false, true]);
});
