import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Limits, network, PER_MINUTE } from "../src/access/limits.ts";
import { requireScope } from "../src/access/scope.ts";
import { assets as assetTable } from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { createLog } from "../src/log.ts";
import { testServer } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
beforeAll(async () => {
  server = await testServer({ STORAGE_LIMIT_GB: "1" });
  ana = await server.signUp("ana");
});
afterAll(() => server.close());

const upload = (sizeBytes: number, extra = {}) =>
  ana("POST", "/api/assets", { name: "a.mp4", mime: "video/mp4", sizeBytes, ...extra });

test("counts by minute, and by whole IPv6 networks", () => {
  vi.useFakeTimers();
  const limits = new Limits();
  expect([1, 2, 3].map(() => limits.take("a", 2))).toEqual([0, 0, 60]);
  expect(limits.take("b", 2)).toBe(0);
  vi.advanceTimersByTime(45_000);
  expect(limits.take("a", 2)).toBe(15);
  vi.advanceTimersByTime(15_000);
  expect(limits.take("a", 2)).toBe(0);
  vi.useRealTimers();
  expect(network("192.0.2.1")).toBe("192.0.2.1");
  expect(network("2001:db8:1:2:3:4:5:6")).toBe(network("2001:db8:1:2::9"));
  expect(network("2001:db8::1:2:3:4:5")).toBe("2001:db8:0:1");
  expect(network("::1")).toBe("0:0:0:0");
});

test("a route that generates stops sooner than the others, and says when to come back", async () => {
  const other = await testServer();
  other.app.post("/api/make", requireScope("generate"), (c) => c.json({ ok: true }));
  const eve = await other.signUp("eve");
  const statuses = new Map<number, number>();
  let last: Awaited<ReturnType<typeof eve>> | undefined;
  for (let i = 0; i < PER_MINUTE.generate + 3; i++) {
    last = await eve("POST", "/api/make");
    statuses.set(last.status, (statuses.get(last.status) ?? 0) + 1);
  }
  expect([...statuses]).toEqual([
    [200, PER_MINUTE.generate],
    [429, 3],
  ]);
  expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(last!.body.error.code).toBe("too_many");
  expect((await eve("GET", "/api/projects")).status).toBe(200);
  await other.close();
});

test("bodies that are too large are refused with and without a stated length", async () => {
  const send = (body: BodyInit, headers = {}) =>
    server.app.request(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: { cookie: ana.cookie, "content-type": "application/json", ...headers },
        body,
        ...({ duplex: "half" } as object),
      }),
    );
  const stream = () =>
    new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024).fill(32));
      },
    });
  expect((await send("{}", { "content-length": "99999999" })).status).toBe(413);
  const endless = await send(stream());
  expect([endless.status, (await endless.json()).error.code]).toEqual([413, "too_large"]);
});

test("each person has room for so much media, and removing it frees room later", async () => {
  const { assets, storage, config, database } = server.services;
  const half = 600 * 1024 ** 2;
  const { id } = (await upload(half)).body.asset;
  const full = await upload(half);
  expect([full.status, full.body.error.code]).toEqual([413, "storage_full"]);

  const file = join(config.DATA_DIR, "sample");
  writeFileSync(file, "x");
  await storage.putFile(`${id}/original`, file, "video/mp4");
  await assets.update(id, { status: "ready", files: { original: `${id}/original` } });
  const project = (await ana("POST", "/api/projects", { name: "p" })).body.id;
  const asset = {
    ...{ id, kind: "video", name: "a", durationMs: 1000, width: 10, height: 10, hasAudio: false },
  };
  const commit = (op: object) =>
    ana("POST", `/api/projects/${project}/commits`, { label: "x", ops: [op] });
  await commit({ type: "asset.add", asset });
  const version = (await ana("POST", `/api/projects/${project}/versions`, { name: "v" })).body;
  await ana("DELETE", `/api/assets/${id}`);
  const age = (days: number) =>
    database.db
      .update(assetTable)
      .set({ deletedAt: new Date(Date.now() - days * 24 * 3600_000) })
      .where(eq(assetTable.id, id));

  await age(8);
  expect(await assets.purge()).toBe(0); // Still in the project.
  await commit({ type: "asset.remove", assetId: id });
  expect(await assets.purge()).toBe(0); // Still in a saved version.
  await database.db.execute(`delete from versions where id = '${version.id}'`);
  await age(6);
  expect(await assets.purge()).toBe(0); // Removed too recently.
  expect(existsSync(join(config.DATA_DIR, "files", id, "original"))).toBe(true);
  await age(8);
  expect(await assets.purge()).toBe(1);
  expect(existsSync(join(config.DATA_DIR, "files", id, "original"))).toBe(false);
  expect((await upload(half)).status).toBe(201);
});

test("ready says what is missing, and health answers regardless", async () => {
  const { jobs, config, storage } = server.services;
  const ready = async () => {
    const { status, body } = await server.anonymous("GET", "/api/ready");
    return { status, ...body };
  };
  config.FFMPEG_PATH = "true";
  expect(await ready()).toMatchObject({
    status: 503,
    database: true,
    storage: true,
    worker: false,
  });
  await jobs.start(1);
  expect(await ready()).toEqual({
    ...{ status: 200, ok: true, database: true, storage: true, worker: true, ffmpeg: true },
  });
  config.FFMPEG_PATH = "/no/such/program";
  expect(await ready()).toMatchObject({ status: 503, ffmpeg: false });
  config.ROLE = "web";
  expect(await ready()).toMatchObject({ status: 200 });
  const broken = vi.spyOn(storage, "check").mockRejectedValue(new Error("no bucket"));
  expect(await ready()).toMatchObject({ status: 503, storage: false });
  expect((await server.anonymous("GET", "/api/health")).status).toBe(200);
  broken.mockRestore();
});

test("no secret reaches the log, wherever it hides", () => {
  const lines: string[] = [];
  const secrets = {
    own: "s3cr3t/with+signs=",
    picassio: `pcs_live_${"Ab3-_".repeat(8)}xyz`,
    anthropic: "sk-ant-api03-abcdefghijklmnop",
    eleven: "sk_0123456789abcdef0123456789abcdef",
    google: "AIzaSyA1234567890abcdefghijklmnopqrstu",
    fal: "01234567-89ab-cdef-0123-456789abcdef:0123456789abcdef0123456789abcdef",
    session: "opaque-session-value.signature",
    database: "db-pass-word",
    query: "plainlookingvalue",
  };
  const config = loadConfig({
    ...{ NODE_ENV: "test", LOG_LEVEL: "info", DATA_DIR: server.services.config.DATA_DIR },
    ...{ AUTH_SECRET: `${secrets.own}${"x".repeat(32)}`, ENCRYPTION_KEY: secrets.own },
  });
  const log = createLog(config, { write: (line) => void lines.push(line) });
  log.info({ headers: { authorization: `Bearer ${secrets.picassio}` } }, "request");
  log.warn(`failed with ${secrets.picassio}, ${secrets.own}, and ${secrets.fal}`);
  const cause = Object.assign(new Error(`401 for ${secrets.anthropic}`), {
    request: { headers: { "xi-api-key": secrets.eleven, Cookie: `s=${secrets.google}` } },
  });
  log.error({ err: new Error("provider said no", { cause }) }, "job failed");
  log.info({ user: { profile: { token: secrets.session } }, password: secrets.session });
  log.info(`Authorization: Bearer ${secrets.session}`);
  log.error(`connect postgres://picassio:${secrets.database}@db.example.com/main`);
  log.info(`GET https://files.example.com/a?part=1&key=${secrets.query}`);
  const written = lines.join("");
  for (const [name, secret] of Object.entries(secrets)) {
    expect([name, written.includes(secret)]).toEqual([name, false]);
  }
  expect(lines.map((line) => JSON.parse(line).level)).toHaveLength(7);
  expect(written).toContain("db.example.com");
});
