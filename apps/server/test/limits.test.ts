import { chmodSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Limits, network, PER_MINUTE } from "../src/access/limits.ts";
import { requireScope } from "../src/access/scope.ts";
import { createAuth } from "../src/auth.ts";
import {
  assets as assetTable,
  jobs as jobTable,
  projects as projectTable,
  versions as versionTable,
} from "../src/db/schema.ts";
import { loadConfig } from "../src/env.ts";
import { createLog } from "../src/log.ts";
import { lookKeys } from "../src/smart/stored.ts";
import { saveKey, testServer } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
beforeAll(async () => {
  server = await testServer({ STORAGE_LIMIT_GB: "1" });
  ana = await server.signUp("ana");
});
afterAll(() => server.close());

const DAY = 24 * 3600_000;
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

test("a busy key does not lock its owner out", async () => {
  const usual = { ...PER_MINUTE };
  Object.assign(PER_MINUTE, { person: 20, key: 5 });
  try {
    const eve = await server.signUp("eve");
    const { key } = (await eve("POST", "/api/api-keys", { name: "k", scopes: ["read"] })).body;
    const statuses = [];
    for (let i = 0; i < 40; i++) {
      const headers = { authorization: `Bearer ${key}` };
      statuses.push((await server.app.request("/api/projects", { headers })).status);
    }
    expect(statuses.filter((status) => status === 200).length).toBe(5);
    expect((await eve("GET", "/api/projects")).status).toBe(200);
  } finally {
    Object.assign(PER_MINUTE, usual);
  }
});

test("running an export again counts as an export; stopping and removing do not", async () => {
  const eve = await server.signUp("eve");
  const { jobs, database } = server.services;
  const job = await jobs.enqueue({ type: "export.video", ownerId: eve.userId, payload: {} });
  const usual = PER_MINUTE.export;
  PER_MINUTE.export = 2;
  try {
    for (let i = 0; i < 5; i++) {
      expect((await eve("DELETE", "/api/shares/none")).status).toBe(404);
      expect((await eve("POST", `/api/jobs/${job.id}/cancel`)).status).not.toBe(429);
    }
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      await database.db.update(jobTable).set({ status: "failed" }).where(eq(jobTable.id, job.id));
      statuses.push((await eve("POST", `/api/jobs/${job.id}/retry`)).status);
    }
    expect(statuses).toEqual([200, 200, 429]);
  } finally {
    PER_MINUTE.export = usual;
  }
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

  // Nobody signed out can make the server read a body into memory.
  let pulled = 0;
  const counted = () =>
    new ReadableStream({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(16 * 1024).fill(32));
      },
    });
  const signedOut = async (method: string, path: string) => {
    pulled = 0;
    const request = new Request(`http://localhost${path}`, {
      ...{ method, body: counted(), headers: { origin: "http://localhost:5173" } },
      ...({ duplex: "half" } as object),
    });
    return (await server.app.request(request)).status;
  };
  expect(await signedOut("PUT", "/api/assets/ast_1/upload?offset=0")).toBe(401);
  expect(pulled).toBeLessThan(3);
  expect(await signedOut("POST", "/api/auth/sign-in/email")).toBe(413);
  expect(pulled).toBeLessThan(8);
});

test("many uploads at once cannot pass the storage limit together", async () => {
  const eve = await server.signUp("eve");
  const file = { name: "a.mp4", mime: "video/mp4", sizeBytes: 0.9 * 1024 ** 3 };
  const size = Math.floor(file.sizeBytes);
  const starts = await Promise.all(
    Array.from({ length: 50 }, () => eve("POST", "/api/assets", { ...file, sizeBytes: size })),
  );
  const started = starts.filter((start) => start.status === 201);
  expect(started.length).toBe(1);
  // One that never finished gives its room back at once.
  await eve("DELETE", `/api/assets/${started[0]!.body.asset.id}`);
  expect((await eve("POST", "/api/assets", { ...file, sizeBytes: size })).status).toBe(201);
});

test("many exports at once cannot pass the storage limit together", async () => {
  const eve = await server.signUp("eve");
  const { config } = server.services;
  const { id } = (await eve("POST", "/api/projects", { name: "p" })).body;
  const clip = { type: "text", id: "clip_a", startMs: 0, durationMs: 4000, text: "Hello" };
  const ops = [{ type: "clip.add", trackId: "trk_main", clip }];
  await eve("POST", `/api/projects/${id}/commits`, { label: "x", ops });
  const ask = () => eve("POST", `/api/projects/${id}/exports`, { format: "png" });
  const [{ bytes }] = [(await server.services.jobs.get((await ask()).body.id, eve.userId)).payload];
  const usual = config.STORAGE_LIMIT_GB;
  // Room for the first and one more.
  config.STORAGE_LIMIT_GB = (2.5 * Number(bytes)) / 1024 ** 3;
  try {
    const all = await Promise.all(Array.from({ length: 6 }, ask));
    expect(all.map(({ status }) => status).sort()).toEqual([201, 413, 413, 413, 413, 413]);
    // The project as it was is kept only for the two that will run.
    expect(readdirSync(join(config.DATA_DIR, "files", "exports"))).toHaveLength(2);
  } finally {
    config.STORAGE_LIMIT_GB = usual;
  }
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
  // Two minutes, so what was seen in it is stored in two parts.
  const [, seen] = lookKeys({ id, durationMs: 70_000 });
  await storage.putFile(seen!, file, "application/json");
  const files = { original: `${id}/original` };
  await assets.update(id, { status: "ready", durationMs: 70_000, files });
  const project = (await ana("POST", "/api/projects", { name: "p" })).body.id;
  const asset = {
    ...{ id, kind: "video", name: "a", durationMs: 70_000, width: 10, height: 10, hasAudio: false },
  };
  const commit = (op: object) =>
    ana("POST", `/api/projects/${project}/commits`, { label: "x", ops: [op] });
  expect((await commit({ type: "asset.add", asset })).status).toBe(200);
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
  expect(await storage.size(seen!)).toBe(null);
  expect((await upload(half)).status).toBe(201);
});

test("media stays as long as a project that people can open or restore uses it", async () => {
  const { assets, storage, config, database } = server.services;
  const { db } = database;
  const eve = await server.signUp("eve");
  const file = join(config.DATA_DIR, "sample");
  writeFileSync(file, "x");
  const stored = (id: string) => existsSync(join(config.DATA_DIR, "files", id, "original"));
  const makeProject = async (used: string[]) => {
    const { id } = (await eve("POST", "/api/projects", { name: "p" })).body;
    const size = { durationMs: null, width: 1, height: 1 };
    const about = { kind: "video", name: "a", hasAudio: false, ...size };
    const ops = used.map((asset) => ({ type: "asset.add", asset: { id: asset, ...about } }));
    const saved = await eve("POST", `/api/projects/${id}/commits`, { label: "x", ops });
    expect(saved.status).toBe(200);
    return id as string;
  };
  const removeProject = (id: string, days: number) =>
    db
      .update(projectTable)
      .set({ deletedAt: new Date(Date.now() - days * DAY) })
      .where(eq(projectTable.id, id));
  const media: Record<string, string> = {};
  for (const name of ["recent", "restored", "shared", "gone", "stuck"]) {
    const start = { name: "a.mp4", mime: "video/mp4", sizeBytes: 1 };
    const { id } = (await eve("POST", "/api/assets", start)).body.asset;
    await storage.putFile(`${id}/original`, file, "video/mp4");
    await assets.update(id, {
      status: "ready",
      files: { original: `${id}/original` },
      deletedAt: new Date(Date.now() - 30 * DAY),
    });
    media[name] = id;
  }
  await removeProject(await makeProject([media.recent!]), 6);
  const back = await makeProject([media.restored!]);
  await removeProject(back, 6.9);
  expect((await eve("POST", `/api/projects/${back}/restore`)).status).toBe(200);
  await makeProject([media.shared!]);
  const old = await makeProject([media.shared!, media.gone!, media.stuck!]);
  await removeProject(old, 7.1);

  // Restoring ends when the files may go.
  expect((await eve("POST", `/api/projects/${old}/restore`)).status).toBe(404);
  const listed = (await eve("GET", "/api/projects/removed")).body;
  expect(listed.map((p: { id: string }) => p.id)).not.toContain(old);

  // Storage that fails keeps the row, so that the file still counts and is tried again.
  const remove = storage.remove.bind(storage);
  const failing = vi.spyOn(storage, "remove").mockImplementation(async (keys) => {
    if (keys[0]?.startsWith(media.stuck!)) throw new Error("storage is away");
    await remove(keys);
  });
  await expect(assets.purge()).rejects.toThrow("could not go");
  expect(Object.values(media).map(stored)).toEqual([true, true, true, false, true]);
  const left = await db.select().from(assetTable).where(eq(assetTable.ownerId, eve.userId));
  expect(left.map((a) => a.id).sort()).toEqual(
    [media.recent, media.restored, media.shared, media.stuck].sort(),
  );
  failing.mockRestore();
  expect(await assets.purge()).toBe(1);
  expect(Object.values(media).map(stored)).toEqual([true, true, true, false, false]);
});

test("a project is gone for good a while after nobody can restore it", async () => {
  const { projects, assets, database } = server.services;
  const { db } = database;
  const eve = await server.signUp("eve");
  const make = async (name: string, daysInBin?: number) => {
    const { id } = (await eve("POST", "/api/projects", { name })).body;
    await eve("POST", `/api/projects/${id}/versions`, { name: "v" });
    const deletedAt = daysInBin === undefined ? null : new Date(Date.now() - daysInBin * DAY);
    await db.update(projectTable).set({ deletedAt }).where(eq(projectTable.id, id));
    return id as string;
  };
  const left = async () =>
    (await db.select().from(projectTable).where(eq(projectTable.ownerId, eve.userId)))
      .map((p) => p.name)
      .sort();
  await make("open");
  await make("recent", 6.9);
  await make("just over", 7.01);
  const old = await make("old", 8);
  const exporting = await make("exporting", 9);
  const back = await make("back", 6.9);
  expect((await eve("POST", `/api/projects/${back}/restore`)).status).toBe(200);
  const { id: file } = await assets.create({
    ...{ ownerId: eve.userId, kind: "video", name: "a", mime: "video/mp4", projectId: old },
    ...{ status: "ready", source: "upload" },
  });
  // Its saved project would stay in storage for ever.
  const [job] = await db
    .insert(jobTable)
    .values({
      ...{ id: `job_${exporting}`, type: "export", ownerId: eve.userId, projectId: exporting },
      ...{ status: "failed", payload: { snapshot: "exports/x.json" } },
    })
    .returning();

  await projects.purge();
  expect(await left()).toEqual(["back", "exporting", "just over", "open", "recent"]);
  expect(await db.$count(versionTable, eq(versionTable.projectId, old))).toBe(0);
  expect((await assets.get(file, eve.userId)).projectId).toBe(null);

  await db.update(jobTable).set({ payload: {} }).where(eq(jobTable.id, job!.id));
  await projects.purge();
  expect(await left()).toEqual(["back", "just over", "open", "recent"]);
});

test("a project that is restored while the bin is emptied stays", async () => {
  const { projects, database } = server.services;
  const { db } = database;
  const eve = await server.signUp("eve");
  const ids: string[] = [];
  for (const name of ["first", "second"]) {
    const { id } = (await eve("POST", "/api/projects", { name })).body;
    ids.push(id);
    const deletedAt = new Date(Date.now() - (9 - ids.length) * DAY);
    await db.update(projectTable).set({ deletedAt }).where(eq(projectTable.id, id));
  }
  // The second comes back after both were found, and before its turn.
  await db.execute(
    sql.raw(`create function restore_second() returns trigger language plpgsql as
    $$ begin update projects set deleted_at = null where id = '${ids[1]}'; return null; end $$`),
  );
  await db.execute(
    sql.raw(`create trigger restore_second after delete on projects
    for each row when (old.id = '${ids[0]}') execute function restore_second()`),
  );
  try {
    await projects.purge();
  } finally {
    await db.execute(sql`drop function restore_second cascade`);
  }
  const left = await db.select().from(projectTable).where(inArray(projectTable.id, ids));
  expect(left.map((p) => p.id)).toEqual([ids[1]]);
});

test("projects that cannot leave the bin hold up no other", async () => {
  const { projects, database } = server.services;
  const { db } = database;
  const eve = await server.signUp("eve");
  const { id } = (await eve("POST", "/api/projects", { name: "free" })).body;
  const [free] = await db
    .update(projectTable)
    .set({ deletedAt: new Date(Date.now() - 8 * DAY) })
    .where(eq(projectTable.id, id))
    .returning();
  // More than leave at a time, and all of them older.
  const stuck = Array.from({ length: 51 }, (_, i) => ({
    ...{ ...free!, id: `${id}_${i}`, name: "stuck" },
    deletedAt: new Date(Date.now() - 9 * DAY),
  }));
  await db.insert(projectTable).values(stuck);
  await db.execute(
    sql.raw(`create function refuse() returns trigger language plpgsql as
    $$ begin raise exception 'stuck'; end $$`),
  );
  await db.execute(
    sql.raw(`create trigger refuse before delete on projects
    for each row when (old.name = 'stuck') execute function refuse()`),
  );
  const left = () => db.$count(projectTable, eq(projectTable.ownerId, eve.userId));
  try {
    await expect(projects.purge()).rejects.toThrow("could not go");
    expect(await left()).toBe(51);
  } finally {
    await db.execute(sql`drop function refuse cascade`);
  }
  // Now 50 at a time.
  await projects.purge();
  expect(await left()).toBe(1);
  await projects.purge();
  expect(await left()).toBe(0);
});

test("a person whose projects cannot be read holds up nobody else's files", async () => {
  const { assets, database } = server.services;
  const { db } = database;
  const people = [await server.signUp("eve"), await server.signUp("bob")];
  const media: string[] = [];
  for (const person of people) {
    const { id } = await assets.create({
      ...{ ownerId: person.userId, kind: "video", name: "a", mime: "video/mp4" },
      ...{ status: "ready", source: "upload", deletedAt: new Date(Date.now() - 8 * DAY) },
    });
    media.push(id);
  }
  const { id: broken } = (await people[0]!("POST", "/api/projects", { name: "p" })).body;
  await db
    .update(projectTable)
    .set({ doc: sql`jsonb_set(${projectTable.doc}, '{assets}', '5')` })
    .where(eq(projectTable.id, broken));
  await expect(assets.purge()).rejects.toThrow("could not go");
  const left = async () =>
    (await db.select().from(assetTable).where(inArray(assetTable.id, media))).map((a) => a.id);
  expect(await left()).toEqual([media[0]]);
  await db.delete(projectTable).where(eq(projectTable.id, broken));
  await assets.purge();
  expect(await left()).toEqual([]);
});

test("lists say that there is a transcript without reading its words", async () => {
  const { assets } = server.services;
  const eve = await server.signUp("eve");
  const words = [{ text: "Hello.", startMs: 0, endMs: 500 }];
  const add = (name: string, transcript: { language: string; words: typeof words } | null) =>
    assets.create({
      ...{ ownerId: eve.userId, kind: "video", name, mime: "video/mp4", transcript },
      ...{ status: "ready", source: "upload" },
    });
  const talk = await add("talk", { language: "en", words });
  await add("silent", null);
  const listed = (await eve("GET", "/api/assets")).body;
  const said = listed.map((a: { name: string; hasTranscript: boolean }) => [
    a.name,
    a.hasTranscript,
  ]);
  expect(Object.fromEntries(said)).toEqual({ talk: true, silent: false });
  const light = await assets.getKept(talk.id, eve.userId, { words: false });
  expect(light).toEqual({ ...talk, transcript: { language: "", words: [] } });
  // The chat reads the words from the whole list.
  const whole = await assets.list(eve.userId, {});
  expect(whole.find((a) => a.id === talk.id)?.transcript?.words).toEqual(words);
});

test("ready says what is missing, and health answers regardless", async () => {
  const { jobs, config, storage } = server.services;
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  const ready = async () => {
    vi.setSystemTime(Date.now() + 5000); // An answer is used for 5 seconds.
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
  const uploads = join(config.DATA_DIR, "uploads");
  chmodSync(uploads, 0o555);
  expect(await ready()).toMatchObject({ status: 503, storage: false });
  chmodSync(uploads, 0o755);
  expect(await ready()).toMatchObject({ status: 200, storage: true });
  const broken = vi.spyOn(storage, "check").mockRejectedValue(new Error("no bucket"));
  expect(await ready()).toMatchObject({ status: 503, storage: false });
  await Promise.all(Array.from({ length: 20 }, () => server.anonymous("GET", "/api/ready")));
  expect(broken).toHaveBeenCalledTimes(1);
  expect((await server.anonymous("GET", "/api/health")).status).toBe(200);
  broken.mockRestore();
  vi.useRealTimers();
});

test("no secret reaches the log, wherever it hides", () => {
  const lines: string[] = [];
  const secrets = {
    own: "s3cr3t/with+signs/0123456789abcdefghijklmno=",
    picassio: `pcs_live_${"Ab3-_".repeat(8)}xyz`,
    anthropic: "sk-ant-api03-abcdefghijklmnop",
    eleven: "sk_0123456789abcdef0123456789abcdef",
    google: "AIzaSyA1234567890abcdefghijklmnopqrstu",
    fal: "01234567-89ab-cdef-0123-456789abcdef:0123456789abcdef0123456789abcdef",
    session: "opaque-session-value.signature",
    database: "db-pass-word",
    query: "plainlookingvalue",
    cookie: "Zx81.signed-cookie",
    refresh: "ya29.refreshed",
    deep: "five-levels-down",
    list: "sid=in-a-list",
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
  log.info(`cookie better-auth.session_token=${secrets.cookie}; theme=dark`);
  log.info(`answer access_token=${secrets.refresh}&scope=openid`);
  log.info({ a: { b: { c: { d: { accessToken: secrets.deep } } } }, "set-cookie": [secrets.list] });
  const written = lines.join("");
  for (const [name, secret] of Object.entries(secrets)) {
    expect([name, written.includes(secret)]).toEqual([name, false]);
  }
  expect(lines.map((line) => JSON.parse(line).level)).toHaveLength(10);
  expect(written).toContain("db.example.com");
  expect(written).toContain("theme=dark");
});

test("a failed query is logged without what people wrote, also when signing up", async () => {
  const lines: string[] = [];
  const { config, database } = server.services;
  const log = createLog(
    { ...config, LOG_LEVEL: "info" },
    { write: (line) => void lines.push(line) },
  );
  const text = 'My "secret" wedding\n    at the beach';
  const failure = await database.db
    .insert(projectTable)
    .values({ id: "prj_x", ownerId: "nobody", name: text, doc: {} as never })
    .then(
      () => new Error("saved"),
      (error: Error) => error,
    );
  log.error({ err: failure }, "unhandled error");
  log.error({ err: new Error("could not save", { cause: failure }) }, "job failed");
  const every = new AggregateError([new Error("one"), failure], "two failed");
  log.error({ err: every }, "job failed");
  log.error({ err: Object.assign(new Error("later"), { first: every, all: [failure] }) }, "x");
  log.error({ err: new Error(`could not save: ${failure.message}`) }, "job failed");
  log.error({ err: new Error(`could not save: ${failure.message}`, { cause: failure }) }, "x");
  log.error({ err: `${failure}` }, "job failed");
  // People can write these words too. Searching to the end again from each of them took 4 seconds.
  for (const start of ["", "\nparams: "]) {
    const started = Date.now();
    log.error({ err: start + "Failed query: ".repeat(50_000) }, "job failed");
    expect(Date.now() - started).toBeLessThan(2000);
  }
  const refused = await database.db
    .execute(sql`select ${text}::int`)
    .catch((error: unknown) => error);
  log.error({ err: refused }, "unhandled error");
  const around: Record<string, unknown> = { failure, at: new Date(0) };
  around.around = around;
  log.error({ err: Object.assign(new Error("circle"), { around }) }, "x");

  const console_ = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m));
  const auth = createAuth(database.db, config, log, async () => {});
  const answer = await auth.handler(
    new Request("http://localhost:5173/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({
        ...{ name: "Wilhelmina\0", email: "wil@example.com", password: "correct horse battery" },
      }),
    }),
  );
  expect(answer.status).toBeGreaterThanOrEqual(400);
  for (const spy of console_) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  const written = lines.join("");
  expect(lines.length).toBeGreaterThan(2);
  expect(written).toContain("insert into");
  expect(lines[4]).toContain("limits.test.ts");
  expect(written).toContain("1970-01-01T00:00:00.000Z");
  expect(written).not.toMatch(/wedding|beach|Wilhelmina|wil@example/);
});

test("the log does not say which public link was opened", async () => {
  const info = vi.fn();
  const child = vi.spyOn(server.services.log, "child").mockReturnValue({ info } as never);
  await server.anonymous("GET", "/s/LINKID123");
  await ana("DELETE", "/api/shares/LINKID123");
  await server.anonymous("GET", "/shared-style/LINKID123");
  await server.anonymous("GET", "/api/shared-styles/LINKID123");
  child.mockRestore();
  expect(info).toHaveBeenCalledTimes(4);
  expect(JSON.stringify(info.mock.calls)).not.toContain("LINKID123");
  expect(JSON.stringify(info.mock.calls)).toContain("/s/[link]");
});

test.runIf(process.env.TEST_DATABASE_URL)(
  "one video can be written down and shared at once",
  async () => {
    const { services } = server;
    const { userId: ownerId } = ana;
    await saveKey(services, ownerId, "elevenlabs", "key");
    const file = { name: "a", mime: "video/mp4", hasAudio: true, durationMs: 1000 };
    for (let i = 0; i < 20; i++) {
      const asset = await services.assets.create({
        ...{ ...file, ownerId, kind: "video", status: "ready", source: "upload" },
      });
      const both = await Promise.all([
        ana("POST", `/api/generate/${asset.id}/transcript`, {}),
        ana("POST", "/api/shares", { assetId: asset.id, title: "a" }),
      ]);
      expect(both.map(({ status }) => status)).toEqual([202, 201]);
    }
  },
  60_000,
);

test.runIf(process.env.TEST_DATABASE_URL)(
  "one video can be searched for clips and shared at once",
  async () => {
    const { ai, assets } = server.services;
    // Someone new, because a person can only share so often in a minute.
    const eve = await server.signUp("eve");
    const { userId: ownerId } = eve;
    await saveKey(server.services, ownerId, "anthropic", "key");
    // It stays, because the jobs go on after this test.
    vi.spyOn(ai, "model").mockRejectedValue(new Error("Nobody is asked here."));
    const words = [{ text: "Hello.", startMs: 0, endMs: 500 }];
    for (let i = 0; i < 20; i++) {
      const asset = await assets.create({
        ...{ ownerId, kind: "video", name: "a", mime: "video/mp4", source: "upload" },
        ...{ status: "ready", durationMs: 65_000, transcript: { language: "en", words } },
      });
      const both = await Promise.all([
        eve("POST", "/api/smart/highlights", { assetId: asset.id }),
        eve("POST", "/api/shares", { assetId: asset.id, title: "a" }),
      ]);
      expect(both.map(({ status }) => status)).toEqual([202, 201]);
    }
  },
  60_000,
);
