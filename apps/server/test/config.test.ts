import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadConfig } from "../src/env.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
});
afterAll(() => server.close());

test("refuses settings that would lose data or break later", () => {
  const load = (env: NodeJS.ProcessEnv) => () =>
    loadConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), "picassio-test-")), ...env });
  // Two processes would open the same embedded database.
  expect(load({ ROLE: "worker" })).toThrow("DATABASE_URL");
  expect(load({ ROLE: "worker", DATABASE_URL: "postgres://localhost/x" })).not.toThrow();
  const secrets = { NODE_ENV: "production", AUTH_SECRET: "a".repeat(32) } as const;
  expect(load(secrets)).toThrow("must be set");
  expect(load({ ...secrets, ENCRYPTION_KEY: "too short" })).toThrow("32 bytes");
  const key = Buffer.alloc(32, 1).toString("base64");
  expect(load({ ...secrets, ENCRYPTION_KEY: key })).not.toThrow();
  // On a public address, the looser rules of development would be open to everyone.
  const APP_URL = "https://app.example.com";
  expect(load({ APP_URL })).toThrow("NODE_ENV=production");
  expect(load({ ...secrets, ENCRYPTION_KEY: key, APP_URL })).not.toThrow();
  expect(load({ APP_URL: "http://192.168.1.20:5173" })).not.toThrow();
});

test("limits the size of every request that is not an upload", async () => {
  const ana = await server.signUp("ana");
  const send = (size: number) => ({ email: "a@example.com", password: "x".repeat(size) });
  const signIn = "/api/auth/sign-in/email";
  expect((await server.anonymous("POST", signIn, send(20))).status).toBe(401);
  expect((await server.anonymous("POST", signIn, send(1_000_000))).status).toBe(413);
  const name = "x".repeat(11 * 1024 * 1024);
  expect((await ana("PATCH", "/api/projects/upload", { name })).status).toBe(413);
});

test("cookies of a server on https are kept from scripts, other sites, and plain http", async () => {
  const APP_URL = "https://app.example.com";
  const secret = Buffer.alloc(32, 1).toString("base64");
  const live = await testServer({
    ...{ NODE_ENV: "production", APP_URL, AUTH_SECRET: secret, ENCRYPTION_KEY: secret },
    ...{ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
  });
  const post = (path: string, body: object) =>
    live.app.request(`/api/auth/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP_URL },
      body: JSON.stringify(body),
    });
  const ana = { email: "ana@example.com", password: "correct horse battery" };
  const answers = [
    await post("sign-up/email", { ...ana, name: "Ana" }),
    await post("sign-in/email", ana),
    await post("sign-in/social", { provider: "google" }),
  ];
  await live.close();
  for (const { headers } of answers) {
    const cookies = headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/^__Secure-/);
      expect(cookie.split("; ")).toEqual(
        expect.arrayContaining(["HttpOnly", "Secure", "SameSite=Lax"]),
      );
    }
  }
}, 30_000);

test("a live server says at start which settings are not safe for others", async () => {
  const secret = Buffer.alloc(32, 1).toString("base64");
  const startedWith = async (NODE_ENV: string, APP_URL: string, more = {}) => {
    let logged = "";
    const write = (line: string) => {
      logged += line;
    };
    const log = pino({}, { write });
    const settings = { NODE_ENV, APP_URL, AUTH_SECRET: secret, ENCRYPTION_KEY: secret, ...more };
    await (await testServer(settings, { log })).close();
    return logged;
  };
  expect(await startedWith("production", "http://app.example.com")).toMatch(/set APP_URL to/);
  expect(await startedWith("production", "https://app.example.com")).not.toMatch(/APP_URL/);
  expect(await startedWith("development", "http://localhost:5173")).not.toMatch(/APP_URL/);

  const live = (more = {}) => startedWith("production", "https://app.example.com", more);
  expect(await live()).toMatch(/TRUSTED_PROXY is not set/);
  expect(await live({ TRUSTED_PROXY: "10.0.0.1" })).not.toMatch(/TRUSTED_PROXY/);
  const open = { ALLOW_LOCAL_MODELS: "true", WEBHOOK_ALLOW_PRIVATE: "true" };
  const warned = await live(open);
  for (const name of Object.keys(open)) expect(warned).toContain(`${name} is on`);
  expect(await startedWith("production", "http://localhost:8787", open)).not.toMatch(/is on/);
}, 60_000);
