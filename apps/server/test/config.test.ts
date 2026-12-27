import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
