import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { clientAddress } from "../src/access/address.ts";
import { actAs } from "../src/access/current.ts";
import { requireScope } from "../src/access/scope.ts";
import { apiKeys } from "../src/db/schema.ts";
import { MAX_STREAMS } from "../src/routes/events.ts";
import { testServer, until } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
}, 60_000);
afterAll(() => server.close());

const makeKey = async (input: Record<string, unknown>) =>
  (await ana("POST", "/api/api-keys", { name: "test", ...input })).body as {
    id: string;
    key: string;
  };
const send = (key: string, method: string, path: string, body: string, type = "application/json") =>
  server.app.request(path, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": type },
    body,
  });
const makeProject = async () => (await ana("POST", "/api/projects", { name: "p" })).body.id;

test("work queued before a key expired cannot spend after it", async () => {
  const { id } = await makeKey({ scopes: ["generate"] });
  const { database, spending } = server.services;
  const past = new Date(Date.now() - 1000);
  await database.db.update(apiKeys).set({ expiresAt: past }).where(eq(apiKeys.id, id));
  const call = { provider: "test", model: "m", paidBy: "user", maxUsd: 1 } as const;
  await expect(
    actAs(id, () => spending.reserve({ ownerId: ana.userId, purpose: "test" }, call)),
  ).rejects.toMatchObject({ code: "expired_key" });
});

test("the scope is checked before the body is read, and bodies cannot name endless things", async () => {
  const projectId = await makeProject();
  const reader = await makeKey({ scopes: ["read"], projectId });
  const path = `/api/projects/${projectId}/commits`;
  const unread = await send(reader.key, "POST", path, "{not json");
  expect([unread.status, (await unread.json()).error.code]).toEqual([403, "missing_scope"]);

  const editor = await makeKey({ scopes: ["edit"], projectId });
  const ids = Array.from({ length: 5001 }, (_, i) => `ast_${i}`);
  const many = await send(editor.key, "POST", path, JSON.stringify({ ids }));
  expect([many.status, (await many.json()).error.code]).toEqual([413, "too_many_ids"]);
  const deep = await send(editor.key, "POST", path, "[".repeat(200_000) + "]".repeat(200_000));
  expect(deep.status).toBe(400);
});

test("a body of millions of numbers is searched for ids quickly", () => {
  const { access } = server.services;
  const ones = Array(4_800_000).fill(1);
  const before = process.cpuUsage();
  expect([...access.idsIn({ x: ones, y: [[{ ast_1: ["prj_2", 3, null] }]] })].sort()).toEqual([
    "ast_1",
    "prj_2",
  ]);
  const { user, system } = process.cpuUsage(before);
  expect((user + system) / 1e6).toBeLessThan(1);
});

test("an upload part may say it is JSON, and only uploads skip the size limit", async () => {
  const projectId = await makeProject();
  const { key } = await makeKey({ scopes: ["edit"], projectId });
  const file = { name: "a.mp4", mime: "video/mp4", sizeBytes: 4, projectId };
  const { id } = (await ana("POST", "/api/assets", file)).body.asset;
  const part = await send(key, "PUT", `/api/assets/${id}/upload?offset=0`, "1234");
  expect([part.status, await part.json()]).toEqual([200, { received: 4 }]);
  const big = JSON.stringify({ name: "x".repeat(11 * 1024 * 1024) });
  expect((await send(key, "PATCH", "/api/assets/upload", big)).status).toBe(413);
});

test("a scope on a broader route does not open the route that answers", async () => {
  const other = await testServer();
  other.app
    .get("/api/things/secret", (c) => c.text("secret"))
    .get("/api/things/:id", requireScope("read"), (c) => c.text("thing"));
  const eve = await other.signUp("eve");
  const { key } = (await eve("POST", "/api/api-keys", { name: "k", scopes: ["read"] })).body;
  const get = async (path: string) =>
    (await other.app.request(path, { headers: { authorization: `Bearer ${key}` } })).status;
  expect([await get("/api/things/1"), await get("/api/things/secret")]).toEqual([200, 403]);
  await other.close();
});

test("an event stream ends without the revoke message, and stops listening", async () => {
  const { events, database } = server.services;
  const listeners = (events as unknown as { listeners: Set<unknown> }).listeners;
  const before = listeners.size;
  const { id, key } = await makeKey({ scopes: ["read"] });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const stream = await server.app.request("/api/events", {
      headers: { authorization: `Bearer ${key}` },
    });
    const text = stream.text();
    await vi.waitUntil(() => listeners.size > before);
    await database.db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, id));
    await vi.advanceTimersByTimeAsync(16_000);
    await text;
    await vi.waitUntil(() => listeners.size === before);
  } finally {
    vi.useRealTimers();
  }
});

/** The same person on another device. */
async function secondDevice() {
  const email = `two-${crypto.randomUUID()}@example.com`;
  const password = "correct horse battery";
  const enter = async (path: string) => {
    const response = await server.app.request(`/api/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ name: "Two", email, password }),
    });
    expect(response.status).toBe(200);
    return response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };
  const [here, there] = [await enter("sign-up/email"), await enter("sign-in/email")];
  const ask = (cookie: string) => async (method: string, path: string, body?: object) => {
    const headers = { cookie, origin: "http://localhost:5173", "content-type": "application/json" };
    const init = { method, headers, ...(body && { body: JSON.stringify(body) }) };
    return server.app.request(path, init);
  };
  const changePassword = async () => {
    const change = {
      currentPassword: password,
      newPassword: "another good password",
      revokeOtherSessions: true,
    };
    expect((await ask(here)("POST", "/api/auth/change-password", change)).status).toBe(200);
  };
  return { there, askHere: ask(here), askThere: ask(there), changePassword };
}

test("a new password signs other devices out at once", async () => {
  const { askHere, askThere, changePassword } = await secondDevice();
  const { id } = await (await askHere("POST", "/api/projects", { name: "Mine" })).json();
  expect((await askThere("GET", "/api/projects")).status).toBe(200);
  await changePassword();
  expect((await askThere("GET", "/api/projects")).status).toBe(401);
  expect((await askThere("DELETE", `/api/projects/${id}`)).status).toBe(401);
});

test("an open event stream ends when its session does", async () => {
  const { there, changePassword } = await secondDevice();
  const listeners = (server.services.events as unknown as { listeners: Set<unknown> }).listeners;
  const before = listeners.size;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const stream = await server.app.request("/api/events", { headers: { cookie: there } });
    const text = stream.text();
    await vi.waitUntil(() => listeners.size > before);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(listeners.size, "it goes on while the session lasts").toBeGreaterThan(before);
    await changePassword();
    await vi.advanceTimersByTimeAsync(16_000);
    await text;
  } finally {
    vi.useRealTimers();
  }
});

test("a busy event stream ends when its key expires", async () => {
  const { events } = server.services;
  const { key } = await makeKey({
    scopes: ["read"],
    expiresAt: new Date(Date.now() + 5000).toISOString(),
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const stream = await server.app.request("/api/events", {
      headers: { authorization: `Bearer ${key}` },
    });
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    await reader.read();
    vi.setSystemTime(Date.now() + 6000);
    await events.publish({ ownerId: ana.userId, projectId: null, type: "late", data: {} });
    expect((await reader.read()).done).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("one person can hold only so many event streams open", async () => {
  const eve = await server.signUp("eve");
  const open = (method = "GET") =>
    server.app.request("/api/events", { method, headers: { cookie: eve.cookie } });
  // It has no body to read, so nothing would ever end a stream behind it.
  expect((await open("HEAD")).status).toBe(200);
  const streams = await Promise.all(Array.from({ length: MAX_STREAMS }, () => open()));
  expect(new Set(streams.map(({ status }) => status))).toEqual(new Set([200]));
  const refused = await open();
  expect([refused.status, (await refused.json()).error.code]).toEqual([429, "too_many"]);
  expect((await ana("GET", "/api/projects")).status).toBe(200);

  await streams.pop()!.body!.cancel();
  const next = await until(async () => {
    const stream = await open();
    return stream.status === 200 && stream;
  });
  for (const { body } of [...streams, next]) await body!.cancel();
});

test("undo, redo, and restore by a key are written down as an agent's", async () => {
  const id = await makeProject();
  const { key } = await makeKey({ scopes: ["edit"] });
  const louder = { label: "Louder", ops: [{ type: "project.update", masterGainDb: 3 }] };
  const version = (await ana("POST", `/api/projects/${id}/versions`, { name: "v" })).body;
  const { revision } = (await ana("POST", `/api/projects/${id}/commits`, louder)).body;
  const act = async (action: string, body = {}) =>
    (await send(key, "POST", `/api/projects/${id}/${action}`, JSON.stringify(body))).status;
  // A program takes back what a person did only when it names that edit.
  expect(await act("undo")).toBe(409);
  expect(await act("undo", { revision })).toBe(200);
  expect(await act("redo")).toBe(200);
  expect(await act(`versions/${version.id}/restore`)).toBe(200);
  const history = (await ana("GET", `/api/projects/${id}/history`)).body;
  const authors = history.map((r: { author: string }) => r.author);
  expect(authors).toEqual(["agent", "agent", "agent", "user"]);
});

test("a proxy range that is everyone, or has no size, is refused", () => {
  for (const wrong of ["10.0.0.0/", "10.0.0.0/x", "proxy", "0.0.0.0/0", "::/0"]) {
    expect(() => clientAddress(wrong), wrong).toThrow("TRUSTED_PROXY");
  }
  clientAddress("10.0.0.0/8, 127.0.0.1,::1/128");
});

test("empty ids and parts of a cent are refused, not failed on or rounded", async () => {
  const scopes = ["read"];
  const make = async (extra: object) =>
    (await ana("POST", "/api/api-keys", { name: "k", scopes, ...extra })).status;
  expect(await make({ projectId: "" })).toBe(400);
  expect(await make({ name: "a\0b" })).toBe(400);
  expect(await make({ monthlyLimitUsd: 0.005 })).toBe(400);
  expect(await make({ monthlyLimitUsd: 0.29 })).toBe(201);
  const file = { name: "a.mp4", mime: "video/mp4", sizeBytes: 4, projectId: "" };
  expect((await ana("POST", "/api/assets", file)).status).toBe(400);
});

test("a made-up forwarded address does not dodge the sign-in limit", async () => {
  const tries = async (options: Record<string, string>) => {
    const guarded = await testServer({
      ...{
        NODE_ENV: "production",
        AUTH_SECRET: "x".repeat(32),
        ENCRYPTION_KEY: `${"y".repeat(43)}=`,
      },
      ...options,
    });
    const http = serve({ fetch: guarded.app.fetch, port: 0, hostname: "127.0.0.1" });
    await until(async () => http.listening);
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/auth/sign-in/email`;
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const answer = await fetch(url, {
        method: "POST",
        headers: {
          ...{ "content-type": "application/json", origin: "http://localhost:5173" },
          "x-forwarded-for": `198.51.100.${i}`,
          "x-client-address": `198.51.100.${i}`,
        },
        body: JSON.stringify({ email: "nobody@example.com", password: "wrong password" }),
      });
      statuses.push(answer.status);
    }
    http.close();
    await guarded.close();
    return statuses.filter((status) => status === 429).length;
  };
  expect(await tries({})).toBeGreaterThan(0);
  // Behind a proxy we were told about, those are eight different people.
  expect(await tries({ TRUSTED_PROXY: "127.0.0.0/8" })).toBe(0);
}, 60_000);

/** A browser with its own cookies. Tests have no address limit, so each request may be a new address. */
function browser(app: Server["app"] = server.app) {
  const cookies = new Map<string, string>();
  const post = async (path: string, body: object) => {
    const response = await app.request(`/api/auth/${path}`, {
      method: "POST",
      headers: {
        ...{ "content-type": "application/json", origin: "http://localhost:5173" },
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      },
      body: JSON.stringify(body),
    });
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      cookies.set(name!, value!);
    }
    const wait = response.headers.get("retry-after");
    return { status: response.status, text: await response.text(), wait };
  };
  return { post, cookies };
}
const password = "correct horse battery";

test("guessing one account's password is slowed from everywhere, but not for its owner", async () => {
  const email = `guessed-${crypto.randomUUID()}@example.com`;
  const owner = browser();
  await owner.post("sign-up/email", { name: "O", email, password });
  await owner.post("sign-out", {});
  expect([...owner.cookies.keys()].join()).not.toContain("guessed");

  const guess = (address: string, i: number) =>
    browser().post("sign-in/email", { email: address, password: `wrong password ${i}` });
  // All at once, so that none can slip past the count.
  const statuses = async (address: string) => {
    const answers = await Promise.all(Array.from({ length: 14 }, (_, i) => guess(address, i)));
    return answers.map(({ status }) => status).sort();
  };
  const slowed = [...Array(10).fill(401), ...Array(4).fill(429)];
  expect(await statuses(email)).toEqual(slowed);
  const missing = `nobody-${crypto.randomUUID()}@example.com`;
  expect(await statuses(missing), "an account that does not exist").toEqual(slowed);

  const [real, unreal] = [await guess(email.toUpperCase(), 0), await guess(missing, 0)];
  expect([real.status, real.text]).toEqual([429, unreal.text]);
  expect(Number(real.wait)).toBeGreaterThan(800);
  expect(Number(real.wait)).toBeLessThanOrEqual(900);

  // Even the right password waits in a new browser, or the answer would confirm a guess.
  expect((await browser().post("sign-in/email", { email, password })).status).toBe(429);
  expect((await owner.post("sign-in/email", { email, password })).status).toBe(200);

  // Someone else's cookie, or a made-up one, opens nothing.
  const other = browser();
  await other.post("sign-up/email", { name: "X", email: `x-${email}`, password });
  const known = [...owner.cookies.keys()].find((name) => name.includes("known"))!;
  other.cookies.set(known, [...other.cookies].find(([name]) => name.includes("known"))![1]);
  expect((await other.post("sign-in/email", { email, password })).status).toBe(429);
  const signed = owner.cookies.get(known)!;
  other.cookies.set(
    known,
    signed.replace(/^./, (first) => (first === "a" ? "b" : "a")),
  );
  expect((await other.post("sign-in/email", { email, password })).status).toBe(429);

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 15 * 60_000 });
  try {
    expect((await browser().post("sign-in/email", { email, password })).status).toBe(200);
  } finally {
    vi.useRealTimers();
  }
}, 60_000);

test("a browser that is known can guess no more often, and signing in is not counted", async () => {
  const email = `known-${crypto.randomUUID()}@example.com`;
  const owner = browser();
  await owner.post("sign-up/email", { name: "O", email, password });
  const enter = async (word: string) =>
    (await owner.post("sign-in/email", { email, password: word })).status;
  for (let i = 0; i < 12; i++) expect(await enter(password)).toBe(200);
  for (let i = 0; i < 10; i++) expect(await enter("wrong password")).toBe(401);
  expect(await enter("wrong password")).toBe(429);
}, 60_000);

test("a new password from an emailed link works at once, however many guesses came before", async () => {
  const email = `reset-${crypto.randomUUID()}@example.com`;
  const owner = browser();
  await owner.post("sign-up/email", { name: "O", email, password });
  await owner.post("sign-out", {});
  const enter = async (from: ReturnType<typeof browser>, word: string) =>
    (await from.post("sign-in/email", { email, password: word })).status;
  const guessAll = async () => {
    for (let i = 0; i < 10; i++) expect(await enter(browser(), "wrong password")).toBe(401);
    expect(await enter(browser(), "wrong password")).toBe(429);
  };
  // The owner tried what they remembered first.
  for (let i = 0; i < 10; i++) expect(await enter(owner, "wrong password")).toBe(401);
  expect(await enter(owner, password)).toBe(429);
  await guessAll();

  const { internalAdapter } = await server.services.auth.$context;
  const reset = async (from: ReturnType<typeof browser>, newPassword: string) => {
    const token = crypto.randomUUID();
    const { user } = (await internalAdapter.findUserByEmail(email))!;
    await internalAdapter.createVerificationValue({
      identifier: `reset-password:${token}`,
      value: user.id,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect((await from.post("reset-password", { newPassword, token })).status).toBe(200);
  };
  expect(
    (await owner.post("reset-password", { newPassword: "x".repeat(12), token: "no" })).status,
  ).toBe(400);
  expect(await enter(owner, password), "a link that is not good changes nothing").toBe(429);

  await reset(owner, "a second password");
  expect(await enter(browser(), "a second password"), "another browser").toBe(200);
  await guessAll();
  expect(await enter(owner, "a second password"), "the guessing goes on").toBe(200);

  const phone = browser();
  await reset(phone, "a third password");
  await guessAll();
  expect(await enter(phone, "a third password"), "a browser that never signed in").toBe(200);
}, 60_000);

test("a new password makes every browser a stranger, except the one that set it", async () => {
  const email = `stale-${crypto.randomUUID()}@example.com`;
  const owner = browser();
  await owner.post("sign-up/email", { name: "O", email, password });
  const enter = async (from: ReturnType<typeof browser>, word: string) =>
    (await from.post("sign-in/email", { email, password: word })).status;
  const others = [browser(), browser(), browser()];
  for (const other of others) expect(await enter(other, password)).toBe(200);

  const next = "a second password";
  const change = { currentPassword: password, newPassword: next };
  expect((await owner.post("change-password", change)).status).toBe(200);
  const answers = [];
  for (const other of others) {
    for (let i = 0; i < 5; i++) answers.push(await enter(other, `wrong password ${i}`));
  }
  expect(answers, "all of them share one count").toEqual([
    ...Array(10).fill(401),
    ...Array(5).fill(429),
  ]);
  expect(await enter(owner, next)).toBe(200);
}, 60_000);

test("guessing the current password in a session is slowed, and changing it is not counted", async () => {
  const email = `session-${crypto.randomUUID()}@example.com`;
  const owner = browser();
  await owner.post("sign-up/email", { name: "O", email, password });
  const session = () => {
    const thief = browser();
    for (const [name, value] of owner.cookies) {
      if (!name.includes("known")) thief.cookies.set(name, value);
    }
    return thief;
  };
  const change = async (from: ReturnType<typeof browser>, currentPassword: string) =>
    (await from.post("change-password", { currentPassword, newPassword: password })).status;
  for (let i = 0; i < 10; i++) expect(await change(session(), `wrong password ${i}`)).toBe(400);
  expect(await change(session(), "wrong password")).toBe(429);
  expect(await change(session(), password), "also the right one").toBe(429);
  for (let i = 0; i < 12; i++) expect(await change(owner, password), "the owner").toBe(200);
}, 60_000);

test("strangers cannot fill someone's inbox, and guessing does not stop a reset", async () => {
  const email = `inbox-${crypto.randomUUID()}@example.com`;
  const owner = browser();
  await owner.post("sign-up/email", { name: "O", email, password });
  for (let i = 0; i < 11; i++) await browser().post("sign-in/email", { email, password: "wrong" });
  for (const path of ["request-password-reset", "send-verification-email"]) {
    const ask = async (from: ReturnType<typeof browser>, to: string) =>
      (await from.post(path, { email: to })).status;
    for (const to of [email, `nobody-${email}`]) {
      for (let i = 0; i < 10; i++) expect(await ask(browser(), to), path).not.toBe(429);
      expect(await ask(browser(), to), path).toBe(429);
    }
    expect(await ask(owner, email), path).not.toBe(429);
  }
}, 60_000);

test("the cookies of a session do nothing after signing out", async () => {
  const person = browser();
  const email = `out-${crypto.randomUUID()}@example.com`;
  await person.post("sign-up/email", { name: "O", email, password });
  const cookie = [...person.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  const ask = async (method: string, path: string, body?: object) => {
    const headers = { cookie, origin: "http://localhost:5173", "content-type": "application/json" };
    const init = { method, headers, ...(body && { body: JSON.stringify(body) }) };
    return (await server.app.request(path, init)).status;
  };
  expect(await ask("GET", "/api/projects")).toBe(200);
  const { listeners } = server.services.events as unknown as { listeners: Map<unknown, unknown> };
  const before = listeners.size;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const stream = await server.app.request("/api/events", { headers: { cookie } });
    const text = stream.text();
    await vi.waitUntil(() => listeners.size > before);
    expect((await person.post("sign-out", {})).status).toBe(200);
    expect(await ask("GET", "/api/projects")).toBe(401);
    expect(await ask("POST", "/api/api-keys", { name: "k", scopes: ["read"] })).toBe(401);
    await vi.advanceTimersByTimeAsync(31_000);
    await text;
    expect(listeners.size).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});
