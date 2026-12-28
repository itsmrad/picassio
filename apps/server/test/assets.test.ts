import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { jobs, reports, assets as rows, styleExamples, styles } from "../src/db/schema.ts";
import { parseRange } from "../src/routes/send-file.ts";
import { decide, oneLine, waitingReports } from "../src/share/reports.ts";
import { DiskStorage, S3Storage } from "../src/storage.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
});
afterAll(() => server.close());

const start = (extra = {}) =>
  ana("POST", "/api/assets", { name: "clip.mp4", mime: "video/mp4", sizeBytes: 10, ...extra });
const bytes = (value: string) => new TextEncoder().encode(value);

test("uploads in parts, and continues after an interruption", async () => {
  const { id } = (await start()).body.asset;
  const put = (offset: number, value: string) =>
    ana("PUT", `/api/assets/${id}/upload?offset=${offset}`, bytes(value));
  expect((await put(0, "01234")).body.received).toBe(5);
  expect((await ana("POST", `/api/assets/${id}/upload/finish`)).status).toBe(409);
  // The answer to a part got lost, so the browser sends it again.
  expect((await put(0, "01234")).body.received).toBe(5);
  expect((await put(8, "89")).status).toBe(409);
  // What a browser compares before it goes on with a file that was chosen again.
  const { body } = await ana("GET", `/api/assets/${id}/upload/hashes`);
  expect(body.hashes).toEqual([createHash("sha256").update("01234").digest("hex")]);
  expect(body.received).toBe(5);
  expect((await put(5, "567890")).status).toBe(413);
  expect((await ana("GET", `/api/assets/${id}/upload`)).body.received).toBeLessThanOrEqual(10);
  expect((await put(5, "56789")).body.received).toBe(10);
  const done = await ana("POST", `/api/assets/${id}/upload/finish`);
  expect(done.body.status).toBe("processing");
  expect((await put(0, "01234")).status).toBe(409);
});

test("an upload that breaks off before it is read does not stop the server", async () => {
  const { id } = (await start()).body.asset;
  let breakOff = () => {};
  const body = new ReadableStream({
    start(controller) {
      breakOff = () => controller.error(new Error("aborted"));
    },
  });
  // Refused without a look at the body. An error nobody handles fails the whole test run.
  // Without a length, the size check would wait for the end of the body first.
  const origin = "http://localhost:5173";
  const headers = { cookie: ana.cookie, origin, "content-length": "2" };
  const answer = await server.app.request(`/api/assets/${id}/upload?offset=8`, {
    ...({ method: "PUT", headers, body, duplex: "half" } as RequestInit),
  });
  expect(answer.status).toBe(409);
  breakOff();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect((await ana("GET", `/api/assets/${id}/upload`)).body.received).toBe(0);
});

test("a repeated first part does not destroy the parts after it", async () => {
  const { assets } = server.services;
  const { id } = (await start({ sizeBytes: 15 })).body.asset;
  const asset = await assets.get(id, ana.userId);
  const part = (value: string) => Readable.from([Buffer.from(value)]);
  const gate = () => {
    let open = () => {};
    const wait = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { open, wait };
  };
  // This one looked at the file while it was still empty, and writes to it much later.
  const [late, rest] = [gate(), gate()];
  vi.spyOn(assets, "received").mockImplementationOnce(async () => {
    await late.wait;
    return 0;
  });
  const repeated = assets.appendPart(asset, 0, part("01234"));
  await assets.appendPart(asset, 0, part("01234"));
  const slow = async function* () {
    yield Buffer.from("56789");
    await rest.wait;
    yield Buffer.from("abcde");
  };
  const second = assets.appendPart(asset, 5, Readable.from(slow()));
  await until(async () => (await assets.received(asset)) === 10);
  late.open();
  await repeated;
  rest.open();
  await second;
  expect(readFileSync(assets.uploadPath(id), "utf8")).toBe("0123456789abcde");
});

test("finishing twice at once starts the work once", async () => {
  const { id } = (await start()).body.asset;
  await ana("PUT", `/api/assets/${id}/upload?offset=0`, bytes("0123456789"));
  const finish = () => ana("POST", `/api/assets/${id}/upload/finish`);
  const answers = await Promise.all([finish(), finish(), finish()]);
  expect(answers.map((a) => a.body.status)).toEqual(Array(3).fill("processing"));
  const { db } = server.services.database;
  const made = await db.select().from(jobs).where(sql`${jobs.payload}->>'assetId' = ${id}`);
  expect(made).toHaveLength(1);
});

test("an upload whose work could not be started can be finished again", async () => {
  const { jobs: queue, database } = server.services;
  const { id } = (await start()).body.asset;
  await ana("PUT", `/api/assets/${id}/upload?offset=0`, bytes("0123456789"));
  vi.spyOn(queue, "enqueue").mockRejectedValueOnce(new Error("The database is away."));
  const finish = () => ana("POST", `/api/assets/${id}/upload/finish`);
  expect((await finish()).status).toBe(500);
  expect((await ana("GET", `/api/assets/${id}`)).body.status).toBe("uploading");
  expect((await finish()).body.status).toBe("processing");
  const made = await database.db
    .select()
    .from(jobs)
    .where(sql`${jobs.payload}->>'assetId' = ${id}`);
  expect(made).toHaveLength(1);
});

test("clears away uploads nobody finished", async () => {
  const { assets, database } = server.services;
  const [old, fresh] = [(await start()).body.asset, (await start()).body.asset];
  for (const { id } of [old, fresh]) {
    await ana("PUT", `/api/assets/${id}/upload?offset=0`, bytes("01234"));
  }
  const createdAt = new Date(Date.now() - 7 * 24 * 3600_000);
  await database.db.update(rows).set({ createdAt }).where(eq(rows.id, old.id));
  await assets.removeAbandoned();
  expect(existsSync(assets.uploadPath(old.id))).toBe(false);
  expect(existsSync(assets.uploadPath(fresh.id))).toBe(true);
  expect((await ana("GET", `/api/assets/${old.id}`)).status).toBe(404);
});

test("clears away videos that no style learned from, which nobody can see or remove", async () => {
  const { assets, database, storage } = server.services;
  const cleo = await server.signUp("cleo");
  const upload = async () => {
    const about = { name: "a.mp4", mime: "video/mp4", sizeBytes: 10, reference: true };
    const { id } = (await cleo("POST", "/api/assets", about)).body.asset;
    await cleo("PUT", `/api/assets/${id}/upload?offset=0`, bytes("0123456789"));
    const done = await cleo("POST", `/api/assets/${id}/upload/finish`);
    expect(done.body.status).toBe("ready");
    return id as string;
  };
  const [forgotten, another] = [await upload(), await upload()];
  const [used, fresh] = [await upload(), await upload()];
  const ownerId = cleo.userId;
  await database.db.insert(styles).values({ id: "sty_kept", ownerId, name: "Kept" });
  await database.db.insert(styleExamples).values({
    ...{ id: "exm_kept", ownerId, styleId: "sty_kept", name: "a.mp4", assetId: used },
    ...{ keep: true, status: "ready" },
  });
  const createdAt = new Date(Date.now() - 7 * 24 * 3600_000);
  for (const id of [forgotten, another, used])
    await database.db.update(rows).set({ createdAt }).where(eq(rows.id, id));
  // One that cannot go yet does not hold up the others, and goes the next time.
  vi.spyOn(storage, "remove").mockRejectedValueOnce(new Error("The storage is away."));
  await expect(assets.removeAbandoned()).rejects.toThrow("Some style videos could not go yet.");
  expect(await assets.getMany([forgotten, another], ownerId)).toHaveLength(1);
  await assets.removeAbandoned();
  const left = await assets.getMany([forgotten, another, used, fresh], ownerId);
  expect(left.map(({ id }) => id).sort()).toEqual([used, fresh].sort());
  expect(existsSync(assets.uploadPath(forgotten))).toBe(false);
  expect(await assets.usedBytes(ownerId)).toBe(20);
});

test("a style video goes for good, also when the server stopped just after storing it", async () => {
  const { assets, storage, config } = server.services;
  const file = join(config.DATA_DIR, "stored");
  writeFileSync(file, "0123456789");
  const about = { ownerId: ana.userId, kind: "video", name: "a", mime: "video/mp4" } as const;
  const learned = await assets.create({ ...about, status: "processing", source: "reference" });
  // The row does not name it yet.
  const key = `assets/${learned.id}/original`;
  await storage.putFile(key, file, "video/mp4");
  await assets.discardReference(learned);
  expect(await storage.size(key)).toBeNull();
});

test("does not clear away an upload that is finished at that moment", async () => {
  const { assets, database } = server.services;
  const { id } = (await start()).body.asset;
  await ana("PUT", `/api/assets/${id}/upload?offset=0`, bytes("0123456789"));
  const createdAt = new Date(Date.now() - 7 * 24 * 3600_000);
  await database.db.update(rows).set({ createdAt }).where(eq(rows.id, id));
  // Finished after the cleaning found it, and before it was removed.
  const remove = assets.remove.bind(assets);
  const finish = () => ana("POST", `/api/assets/${id}/upload/finish`);
  vi.spyOn(assets, "remove").mockImplementationOnce(async (...args) => {
    await finish();
    return remove(...args);
  });
  const [, finished] = await Promise.all([assets.removeAbandoned(), finish()]);
  const there = existsSync(assets.uploadPath(id));
  expect(there).toBe(finished.status === 200);
  const shown = (await ana("GET", `/api/assets/${id}`)).status;
  expect(shown).toBe(there ? 200 : 404);
  vi.restoreAllMocks();
});

test("deleting a file for good also deletes previews that its import never got to name", async () => {
  const { assets, config, storage } = server.services;
  const { id } = (await start()).body.asset;
  const file = join(config.DATA_DIR, "preview");
  writeFileSync(file, "preview");
  const stored = ["proxy.mp4", "proxy.webm", "thumb"].map((name) => `assets/${id}/${name}`);
  for (const key of stored) await storage.putFile(key, file, "video/mp4");
  await assets.erase(await assets.get(id, ana.userId));
  expect(await Promise.all(stored.map((key) => storage.size(key)))).toEqual([null, null, null]);
});

test("a file that could not be stored leaves nothing on the disk", async () => {
  const root = join(server.services.config.DATA_DIR, "disk");
  const disk = new DiskStorage(root);
  // Opening a folder works, and reading it fails, like a disk that fills up halfway.
  await expect(disk.putFile("film/original", server.services.config.DATA_DIR)).rejects.toThrow();
  expect(readdirSync(join(root, "film"))).toEqual([]);
});

test("an exported file is not shown as one that can be generated again", async () => {
  const { id } = await server.services.assets.create({
    ...{ ownerId: ana.userId, kind: "video", name: "Test.mp4", mime: "video/mp4" },
    ...{ status: "ready", source: "export" },
    generation: { export: { format: "mp4" }, revision: 3 },
  });
  expect((await ana("GET", `/api/assets/${id}`)).body.generation).toBeNull();
});

test("refuses an empty change", async () => {
  const { id } = (await start()).body.asset;
  expect((await ana("PATCH", `/api/assets/${id}`, {})).status).toBe(400);
});

test("a download that is given up frees its connection to a store that does not answer", async () => {
  let open = 0;
  const store = createServer((request, response) => {
    open++;
    response.on("close", () => open--);
    if (request.url?.includes("begun")) {
      response.writeHead(200, { "content-length": 1000 });
      response.write("x");
    }
  });
  await new Promise<void>((resolve) => store.listen(0, resolve));
  vi.stubEnv("AWS_ENDPOINT_URL_S3", `http://localhost:${(store.address() as AddressInfo).port}`);
  vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
  vi.stubEnv("AWS_REGION", "test");
  const files = new S3Storage("bucket");
  const downloads = ["silent", "begun"].map((key) => files.read(key));
  for (const download of downloads) download.resume();
  await until(async () => open === 2);
  for (const download of downloads) download.destroy();
  await until(async () => open === 0);
  vi.unstubAllEnvs();
  store.close();
});

test("refuses other file types, oversized files, and other people's assets", async () => {
  expect((await start({ mime: "application/x-mpegURL" })).status).toBe(422);
  expect((await start({ mime: "image/svg+xml" })).status).toBe(422);
  expect((await start({ sizeBytes: 5 * 1024 ** 3 })).status).toBe(413);
  const { id } = (await start()).body.asset;
  const bob = await server.signUp("bob");
  for (const [method, path] of [
    ["GET", ""],
    ["PUT", "/upload?offset=0"],
    ["GET", "/upload/hashes"],
    ["POST", "/upload/finish"],
    ["GET", "/files/original"],
    ["GET", "/download"],
    ["DELETE", ""],
  ] as const) {
    expect((await bob(method, `/api/assets/${id}${path}`)).status).toBe(404);
  }
});

test("serves files whole and in ranges", async () => {
  const { assets, storage, config } = server.services;
  const { id } = (await start()).body.asset;
  const file = join(config.DATA_DIR, "sample");
  writeFileSync(file, "0123456789");
  await storage.putFile("a/original", file, "video/mp4");
  await assets.update(id, { status: "ready", files: { original: "a/original" } });
  const get = (range?: string) =>
    server.app.request(`/api/assets/${id}/files/original`, {
      headers: { cookie: ana.cookie, ...(range && { range }) },
    });
  const whole = await get();
  expect([whole.status, await whole.text()]).toEqual([200, "0123456789"]);
  const part = await get("bytes=2-4");
  expect([part.status, await part.text()]).toEqual([206, "234"]);
  expect(part.headers.get("content-range")).toBe("bytes 2-4/10");
  expect((await get("bytes=50-")).status).toBe(416);
  expect((await ana("GET", `/api/assets/${id}/files/proxy`)).status).toBe(404);
  expect((await ana("GET", `/api/assets/${id}/files/constructor`)).status).toBe(404);

  // A browser keeps its copy, and asks each time whether this person may still use it.
  const etag = whole.headers.get("etag")!;
  expect(whole.headers.get("cache-control")).toBe("private, no-cache");
  const ask = (cookie: string, headers: Record<string, string>) =>
    server.app.request(`/api/assets/${id}/files/original`, { headers: { cookie, ...headers } });
  expect((await ask(ana.cookie, { "if-none-match": `"other", W/${etag}` })).status).toBe(304);
  expect((await ask(ana.cookie, { "if-none-match": '"other"' })).status).toBe(200);
  const bob = await server.signUp("bob");
  expect((await ask(bob.cookie, { "if-none-match": etag })).status).toBe(404);
  const rest = { range: "bytes=2-4", "if-range": etag };
  expect((await ask(ana.cookie, rest)).status).toBe(206);
  expect((await ask(ana.cookie, { ...rest, "if-range": '"other"' })).status).toBe(200);

  await ana("DELETE", `/api/assets/${id}`);
  expect((await ana("GET", `/api/assets/${id}`)).status).toBe(404);
  expect((await get()).status, "clips made with it still play").toBe(200);
});

test("programs get download addresses that last 15 minutes", async () => {
  const { assets, storage } = server.services;
  const s3 = new S3Storage("bucket");
  vi.stubEnv("AWS_REGION", "us-east-1");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
  vi.spyOn(storage, "signedUrl").mockImplementation((key, options) => s3.signedUrl(key, options));
  const { id } = (await start()).body.asset;
  await assets.update(id, { status: "ready", files: { original: "a/original" } });
  const { key } = (await ana("POST", "/api/api-keys", { name: "k", scopes: ["read"] })).body;
  const seconds = async (headers: Record<string, string>) => {
    const answer = await server.app.request(`/api/assets/${id}/download`, { headers });
    expect(answer.status).toBe(302);
    return new URL(answer.headers.get("location")!).searchParams.get("X-Amz-Expires");
  };
  expect(await seconds({ authorization: `Bearer ${key}` })).toBe("900");
  expect(await seconds({ cookie: ana.cookie })).toBe("21600");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("reads range headers", () => {
  expect(parseRange(undefined, 10)).toBeNull();
  expect(parseRange("bytes=0-", 10)).toEqual({ start: 0, end: 9 });
  expect(parseRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
  expect(parseRange("bytes=3-99", 10)).toEqual({ start: 3, end: 9 });
  expect(parseRange("bytes=10-", 10)).toBe("invalid");
});

test("a shared video is public until its owner stops sharing it", async () => {
  const { assets, storage, config } = server.services;
  const { id } = (await start()).body.asset;
  const make = () => ana("POST", "/api/shares", { assetId: id, title: "My <b>trip</b>" });
  expect((await make()).status).toBe(422);
  const file = join(config.DATA_DIR, "shared");
  writeFileSync(file, "0123456789");
  await storage.putFile("s/original", file, "video/mp4");
  await assets.update(id, { status: "ready", files: { original: "s/original" } });

  const share = (await make()).body;
  expect((await make()).body.id).toBe(share.id);
  const path = new URL(share.url).pathname;
  const page = await server.anonymous("GET", path);
  expect(page.status).toBe(200);
  expect(page.body).toContain("My &lt;b&gt;trip&lt;/b&gt;");
  expect((await server.anonymous("GET", `${path}/video`)).body).toBe("0123456789");

  expect(page.body).toContain("<video");
  const allowed = (answer: { headers: Headers }) => answer.headers.get("content-security-policy")!;
  expect(allowed(page)).toContain("script-src 'self';");
  // The video itself comes from the store, by a redirect that the page must allow.
  vi.spyOn(storage, "signedUrl").mockResolvedValue("https://store.example/uploads/s?sig=1");
  expect(allowed(await server.anonymous("GET", path))).toMatch(
    /media-src [^;]* https:\/\/store\.example;/,
  );
  vi.restoreAllMocks();
  expect(allowed(await server.anonymous("GET", "/docs/api"))).toContain("script-src 'self'");
  expect(allowed(await ana("GET", `/api/assets/${id}/files/original`))).toContain("sandbox");
  await assets.update(id, { mime: "image/gif" });
  const animation = (await server.anonymous("GET", path)).body;
  expect(animation).toMatch(new RegExp(`<img src="[^"]*${path}/video"`));
  expect(animation).not.toContain("<video");

  const bob = await server.signUp("bob");
  expect((await bob("DELETE", `/api/shares/${share.id}`)).status).toBe(404);
  await ana("DELETE", `/api/shares/${share.id}`);
  const gone = await server.anonymous("GET", path);
  expect(gone.status).toBe(404);
  expect(gone.body).toContain("This video is not available");
  expect((await server.anonymous("GET", `${path}/video`)).status).toBe(404);
});

test("a reported link is hidden until the owner of the server has looked", async () => {
  const { assets, storage, config, database } = server.services;
  const { id } = (await start()).body.asset;
  const file = join(config.DATA_DIR, "reported");
  writeFileSync(file, "0123456789");
  await storage.putFile("r/original", file, "video/mp4");
  await assets.update(id, { status: "ready", files: { original: "r/original" } });
  const share = async () =>
    (await ana("POST", "/api/shares", { assetId: id, title: "A speech" })).body;
  let link = await share();
  const shown = async () => (await ana("GET", `/api/shares?assetId=${id}`)).body.hidden;
  expect([link.hidden, await shown()]).toEqual([false, false]);
  const path = () => `/s/${link.id}`;
  const watch = async () => [
    (await server.anonymous("GET", path())).status,
    (await server.anonymous("GET", `${path()}/video`)).status,
  ];
  const report = (reason: string) =>
    server.anonymous(
      "POST",
      `${path()}/report`,
      Buffer.from(new URLSearchParams({ reason }).toString()),
      {
        "content-type": "application/x-www-form-urlencoded",
      },
    );

  const page = await server.anonymous("GET", path());
  expect(page.body).toMatch(new RegExp(`href="[^"]*${path()}/report"`));
  const form = await server.anonymous("GET", `${path()}/report`);
  expect(form.body).toContain('<form method="post">');
  expect(form.headers.get("content-security-policy")).toContain("form-action 'self'");
  expect((await report(" ")).status).toBe(422);
  expect((await report("x".repeat(20_000))).status).toBe(413);
  expect(await watch()).toEqual([200, 200]);

  expect((await report("This is \0my voice")).body).toContain("Thank you");
  expect(await watch()).toEqual([404, 404]);
  // The first may be a joke, so the next is saved as well.
  expect((await report("It is me, really")).body).toContain("Thank you");
  // A new link to the same video is no way around it.
  await ana("DELETE", `/api/shares/${link.id}`);
  const old = link.id;
  link = await share();
  expect(link.id).not.toBe(old);
  // Whoever shared it is told.
  expect([link.hidden, await shown()]).toEqual([true, true]);
  expect(await watch()).toEqual([404, 404]);
  const waiting = async () => (await waitingReports(database.db)).map((w) => w.report);
  expect(await waiting()).toMatchObject([
    { shareId: old, ownerId: ana.userId, title: "A speech", reason: "This is my voice" },
    { shareId: old, reason: "It is me, really" },
  ]);

  // Kept: later reports arrive, and do not hide it again.
  expect(await decide(database.db, "no-such-report", "kept")).toBe(false);
  const last = async () => (await waiting()).at(-1)!.id;
  expect(await decide(database.db, await last(), "kept")).toBe(true);
  expect(await waiting()).toEqual([]);
  expect(await watch()).toEqual([200, 200]);
  await report("Look again");
  expect(await watch()).toEqual([200, 200]);
  expect(await shown()).toBe(false);
  expect(await waiting()).toMatchObject([{ shareId: link.id, reason: "Look again" }]);

  // Silly ones cannot use up the places for ever, and nobody is told that a lost one arrived.
  for (let i = 1; i < 20; i++) expect((await report("silly")).status).toBe(200);
  const lost = await report("One too many");
  expect([lost.status, lost.body]).toEqual([429, expect.stringContaining("was not saved")]);
  expect(await waiting()).toHaveLength(20);
  // One more arrives after the owner of the server has read the list.
  const read = await last();
  await database.db.delete(reports).where(eq(reports.id, (await waiting())[0]!.id));
  expect((await report("This is really me")).body).toContain("Thank you");
  await decide(database.db, read, "kept");
  expect(await waiting()).toMatchObject([{ reason: "This is really me" }]);

  const newest = await last();
  await report("Not read yet");
  await decide(database.db, newest, "removed");
  expect(await watch()).toEqual([404, 404]);
  expect((await report("Too late")).status).toBe(404);
  expect(await waitingReports(database.db)).toMatchObject([
    { report: { reason: "Not read yet" }, removed: true },
  ]);
  await decide(database.db, await last(), "removed");
  // Nothing that strangers wrote is kept once it is decided.
  const left = await database.db.select().from(reports).where(eq(reports.assetId, id));
  expect(left.filter((r) => r.reason || r.decision !== "removed")).toEqual([]);
});

test("a stranger's words stay on their line in the terminal", () => {
  expect(oneLine("mine\r\nlink    abc\u001b[2K\u202Eहाँ 👨‍👩‍👧")).toBe(
    "mine link    abc [2K हाँ 👨‍👩‍👧",
  );
});

test("a project lists the files it uses from elsewhere, and only its owner's", async () => {
  const make = async (person: typeof ana, name: string) =>
    (await person("POST", "/api/projects", { name })).body.id as string;
  const [first, second] = [await make(ana, "First"), await make(ana, "Second")];
  const used = (await start({ projectId: first })).body.asset;
  const other = (await start({ projectId: first })).body.asset;
  const own = (await start({ projectId: second })).body.asset;
  const { id, kind, name, durationMs, width, height, hasAudio } = used;
  const asset = { id, kind, name, durationMs, width, height, hasAudio };
  const added = await ana("POST", `/api/projects/${second}/commits`, {
    label: "Add",
    ops: [{ type: "asset.add", asset }],
  });
  expect(added.status).toBe(200);
  const listed = async (person: typeof ana, projectId: string) =>
    (await person("GET", `/api/assets?projectId=${projectId}`)).body.map(
      (a: { id: string }) => a.id,
    );
  expect((await listed(ana, second)).sort()).toEqual([own.id, used.id].sort());
  expect(await listed(ana, first)).toEqual([other.id, used.id]);
  const ben = await server.signUp("ben");
  expect(await listed(ben, second)).toEqual([]);

  await ana("DELETE", `/api/assets/${used.id}`);
  expect(await listed(ana, second)).toEqual([own.id]);
});

test("the jobs of a file are listed for its owner, also without a project", async () => {
  const { id } = (await start()).body.asset;
  const { userId: ownerId } = ana;
  const add = (type: string, assetId: string) =>
    server.services.jobs.enqueue({ type, ownerId, payload: { assetId } });
  const find = await add("highlights.find", id);
  const listen = await add("asset.transcribe.local", id);
  await add("highlights.find", "another");
  const listed = async (query = "") =>
    (await ana("GET", `/api/assets/${id}/jobs${query}`)).body.map((job: { id: string }) => job.id);
  expect(await listed()).toEqual([listen.id, find.id]);
  expect(await listed("?type=highlights.find")).toEqual([find.id]);
  expect(await listed("?type=asset.transcribe")).toEqual([listen.id]);
  const eve = await server.signUp("eve");
  expect((await eve("GET", `/api/assets/${id}/jobs`)).status).toBe(404);
});
