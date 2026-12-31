import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newId } from "@picassio/core";
import { eq } from "drizzle-orm";
import type { Logger } from "pino";
import type { KeyInput } from "../src/ai/keys.ts";
import type { ProviderId } from "../src/ai/providers.ts";
import { seal } from "../src/ai/seal.ts";
import { createApp } from "../src/app.ts";
import { type Database, openDatabase } from "../src/db/client.ts";
import { jobs, providerKeys } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { createServices, type Services } from "../src/services.ts";

/** A person who minds nothing: a small copy of the Mona Lisa, 240 by 358 pixels. Public domain. */
export const PAINTING = join(import.meta.dirname, "fixtures/painting.jpg");

const ORIGIN = "http://localhost:5173";

/** A run that is killed leaves its folder, and on some machines /tmp is in memory. */
for (const name of readdirSync(tmpdir())) {
  if (!/^picassio-(test|e2e|browser)-/.test(name)) continue;
  const folder = join(tmpdir(), name);
  try {
    if (Date.now() - statSync(folder).mtimeMs > 2 * 3600_000) rmSync(folder, { recursive: true });
  } catch {
    // Another run was faster, or it belongs to someone else.
  }
}

/** A complete server on an in-memory database. Set TEST_DATABASE_URL to use a real, empty one. */
export async function testServer(
  settings: Record<string, string> = {},
  options: { log?: Logger; database?: Database } = {},
) {
  const url = process.env.TEST_DATABASE_URL;
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATA_DIR: mkdtempSync(join(tmpdir(), "picassio-test-")),
    MODELS_DIR: process.env.MODELS_DIR,
    // Or a test that calls every route would build the film image on this computer.
    FILMS_DOCKER: "no-docker-in-tests",
    ...settings,
  });
  const services = await createServices(config, {
    ...options,
    database: options.database ?? (await openDatabase({ url })),
  });
  const app = createApp(services);

  const request =
    (cookie: string) =>
    async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const raw = body instanceof Uint8Array;
      const init = {
        method,
        headers: {
          cookie,
          origin: ORIGIN,
          ...extra,
          ...(body !== undefined && !raw && { "content-type": "application/json" }),
        },
        ...(body !== undefined && { body: raw ? (body as BodyInit) : JSON.stringify(body) }),
      };
      const here = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
      const response = await app.request(path, init, here);
      const text = await response.text();
      const json = response.headers.get("content-type")?.includes("json");
      return {
        status: response.status,
        headers: response.headers,
        // biome-ignore lint/suspicious/noExplicitAny: each test checks the shape it needs
        body: (json ? JSON.parse(text) : text) as any,
      };
    };

  /** Creates an account and returns a function that sends requests as that person. */
  const signUp = async (name: string) => {
    const response = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({
        name,
        email: `${name}-${crypto.randomUUID()}@example.com`,
        password: "correct horse battery",
      }),
    });
    if (!response.ok) throw new Error(`Sign-up failed: ${await response.text()}`);
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const { user } = (await response.json()) as { user: { id: string } };
    return Object.assign(request(cookie), { userId: user.id, cookie });
  };

  return {
    app,
    services,
    signUp,
    anonymous: request(""),
    /** Sends requests with this cookie. */
    request,
    close: async () => {
      await Promise.all([services.jobs.stop(), services.webhooks.stop()]);
      await services.database.close();
      rmSync(config.DATA_DIR, { recursive: true, force: true });
    },
  };
}

/** Gives a person a key without asking its provider whether it works. */
export async function saveKey(
  { database, config }: Services,
  ownerId: string,
  provider: ProviderId,
  key: string,
  more: Omit<KeyInput, "key"> = {},
) {
  const sealedKey = seal(key, config.ENCRYPTION_KEY, [ownerId, provider]);
  await database.db
    .insert(providerKeys)
    .values({ ownerId, provider, sealedKey, lastFour: key.slice(-4), ...more });
}

export async function until<T>(check: () => Promise<T | false | null | undefined>, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting.");
}

const buzz = [1, 2, 3, 4, 5, 6, 8, 10, 13, 17, 21]
  .map((n) => `sin(${n}*(2*PI*130*t+6*sin(2*PI*0.7*t)))/${n}`)
  .join("+");
/** For FFmpeg's `aevalsrc`: a buzz at a changing pitch, in syllables, which passes for a voice. */
export const VOICE = `0.12*(${buzz})*max(0,sin(2*PI*2*t))`;

/** Holds places of a person for jobs of these types, for as long as a test needs. */
export async function fillPlaces(
  { services }: Pick<Awaited<ReturnType<typeof testServer>>, "services">,
  ownerId: string,
  ...types: string[]
) {
  const { db } = services.database;
  const leaseUntil = new Date(Date.now() + 600_000);
  const status = "running" as const;
  const rows = types.map((type) => ({
    id: newId("tsk"),
    ...{ type, ownerId, payload: {}, leaseUntil, status },
  }));
  await db.insert(jobs).values(rows);
  return async () => {
    for (const { id } of rows) await db.delete(jobs).where(eq(jobs.id, id));
  };
}
