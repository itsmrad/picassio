import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SOUNDS } from "@picassio/core";
import { and, eq, getTableName, is, isNotNull, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { openDatabase } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { isHidden } from "../src/share/reports.ts";
import { newWork } from "../src/work.ts";
import { saveKey, testServer, until } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<Server["signUp"]>>;
const PASSWORD = "correct horse battery";
const url = process.env.TEST_DATABASE_URL;
const name = `deleted_${crypto.randomUUID().slice(0, 8)}`;
let server: Server;
let folder: string;
/** Is in the projects of the others. */
let guest: Person;

const admin = async (command: string) => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query(command).finally(() => client.end());
};
beforeAll(async () => {
  // These tests compare the whole database, so nobody else may write to it.
  if (url) await admin(`create database ${name}`);
  const own = url && Object.assign(new URL(url), { pathname: name }).href;
  server = await testServer({}, { database: await openDatabase({ url: own }) });
  folder = server.services.config.DATA_DIR;
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
  guest = await server.signUp("guest");
});
afterAll(async () => {
  await server.close();
  if (url) await admin(`drop database ${name}`);
});

const db = () => server.services.database.db;
const TABLES = Object.values(schema as Record<string, unknown>).filter((t) => is(t, PgTable));
/** Every row of every table as text. The workers say that they are alive all the time. */
async function everyRow() {
  const all: Record<string, string[]> = {};
  for (const table of TABLES.filter((t) => t !== schema.workers)) {
    const found = await db()
      .select({ row: sql<string>`${table}::text` })
      .from(table as PgTable);
    all[getTableName(table)] = found.map(({ row }) => row).sort();
  }
  return all;
}
const everyFile = () =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return `${path} ${readFileSync(path).toString("base64").slice(0, 2000)}`;
    })
    .sort();

const remove = (person: Person, password = PASSWORD) =>
  person("POST", "/api/account/delete", { password });
const isGone = async ({ userId }: Person) => {
  const t0 = Date.now();
  const hung = setTimeout(() => say(`HUNG in finishAll after 4 s`), 4000);
  if (since.id !== userId) Object.assign(since, { id: userId, at: Date.now(), told: false });
  if (!since.told && Date.now() - since.at > 4000) {
    since.told = true;
    const { execSync } = await import("node:child_process");
    say("STUCK processes " + execSync("ps -eo pid,ppid,stat,etimes,time,args | grep -E 'ffmpeg|ffprobe' | grep -v grep | cut -c1-400 || true; uptime").toString());
    say("STUCK jobs " + JSON.stringify(await db().select().from(schema.jobs).where(eq(schema.jobs.ownerId, userId))).slice(0, 5000));
  }
  await server.services.accounts.finishAll();
  clearTimeout(hung);
  const left = await db().select({ t: schema.jobs.type, s: schema.jobs.status, c: schema.jobs.cancelRequested, o: schema.jobs.ownerId, p: schema.jobs.progress, m: schema.jobs.message, e: schema.jobs.error }).from(schema.jobs).where(sql`${schema.jobs.status} in ('queued','running')`);
  say(`${expect.getState().currentTestName?.slice(0, 50)} ${Date.now() - t0}ms ${userId.slice(0, 5)} ${JSON.stringify(left)}`);
  return !(await db().$count(schema.user, eq(schema.user.id, userId)));
};
const emailOf = async ({ userId }: Person) =>
  (await db().select().from(schema.user).where(eq(schema.user.id, userId)))[0]!.email;
const quiet = () =>
  until(async () => {
    const busy = sql`${schema.jobs.status} in ('queued', 'running')`;
    return !(await db().$count(schema.jobs, busy));
  }, 30_000);

let clip: Uint8Array;
async function upload(person: Person, projectId: string | null, reference = false) {
  if (!clip) {
    const path = join(folder, "clip.mp4");
    const { ffmpeg } = server.services;
    await ffmpeg.run(["-f", "lavfi", "-i", "testsrc=s=64x36:d=1", "-pix_fmt", "yuv420p", path]);
    clip = readFileSync(path);
  }
  const file = { name: "clip.mp4", mime: "video/mp4", sizeBytes: clip.length, projectId };
  const { asset } = (await person("POST", "/api/assets", { ...file, reference })).body;
  await person("PUT", `/api/assets/${asset.id}/upload?offset=0`, clip);
  expect((await person("POST", `/api/assets/${asset.id}/upload/finish`)).status).toBe(200);
  return asset.id as string;
}

/** Gives a person something in every table and every place of the storage. */
async function fill(person: Person) {
  const { userId: ownerId } = person;
  const { services } = server;
  const made = async (path: string, body: object) => {
    const answer = await person("POST", path, body);
    expect(answer.status, `${path} ${JSON.stringify(answer.body)}`).toBeLessThan(300);
    return answer.body;
  };
  const projectId = (await made("/api/projects", { name: "Holiday" })).id as string;
  const title = { id: "c_1", type: "text", startMs: 0, durationMs: 200, text: "Hello" };
  const ops = [{ type: "clip.add", trackId: "trk_overlay", clip: title }];
  await made(`/api/projects/${projectId}/commits`, { ops, label: "Add a title" });
  await made(`/api/projects/${projectId}/versions`, { name: "First" });
  await made(`/api/projects/${projectId}/comments`, { atMs: 100, text: "Too fast here" });
  const inBin = (await made("/api/projects", { name: "Old" })).id;
  await made(`/api/projects/${inBin}/comments`, { atMs: 0, text: "Not this one" });
  await person("DELETE", `/api/projects/${inBin}`);
  // The same content and the same sound for everybody.
  const assetId = await upload(person, projectId);
  await made(`/api/projects/${projectId}/invites`, { email: "a@example.com", role: "viewer" });
  const reference = await upload(person, null, true);
  await db()
    .insert(schema.projectMembers)
    .values({ projectId, userId: guest.userId, role: "editor" });
  await db().insert(schema.projectAssets).values({ projectId, assetId: reference });
  await made(`/api/sounds/${SOUNDS[0]!.id}`, { projectId });
  const job = await made(`/api/projects/${projectId}/exports`, { format: "mp4", resolution: 144 });
  await quiet();
  const exported = (await person("GET", `/api/jobs/${job.id}`)).body;
  expect(exported.status, exported.error).toBe("succeeded");
  const { url: link } = await made("/api/shares", {
    ...{ assetId: exported.result.assetId, title: "Watch this", comments: true },
  });
  const said = { name: "Somebody", text: "Nice", atMs: 50 };
  const path = `${new URL(link).pathname}/comments`;
  expect((await server.anonymous("POST", path, said)).status).toBe(201);
  // What the server learned about the picture, and what a stopped import and upload leave behind.
  const notes = join(folder, "notes");
  writeFileSync(notes, "anything");
  for (const key of ["look4-0", "look3-0", "proxy.webm", "strip.partial"])
    await services.storage.putFile(`assets/${assetId}/${key}`, notes, "image/png");
  // A copy with a cleaned voice, whose original has gone before it.
  const original = `ast_gone_${ownerId}`;
  await db()
    .insert(schema.assets)
    .values({
      ...{ id: `ast_copy_${ownerId}`, ownerId, kind: "video", name: "Copy", mime: "video/mp4" },
      ...{ status: "ready", source: "edited" },
      generation: { from: original, how: "clean-voice-3" },
    });
  await services.storage.putFile(`assets/${original}/look4-0`, notes, "application/json");
  const half = (
    await made("/api/assets", { name: "half.mp4", mime: "video/mp4", sizeBytes: 9, projectId })
  ).asset.id;
  await person("PUT", `/api/assets/${half}/upload?offset=0`, new Uint8Array(5));
  // An export that failed keeps its project, and its parts for another try.
  const snapshot = `exports/snap-${ownerId}.json`;
  await services.storage.putFile(snapshot, notes, "application/json");
  const [failed] = await db()
    .insert(schema.jobs)
    .values({
      ...{ id: `tsk_f${ownerId}`, type: "export", ownerId, projectId, payload: { snapshot } },
      status: "failed",
    })
    .returning();
  await services.storage.putFile(`exports/${failed!.id}/original`, notes, "video/mp4");
  mkdirSync(join(folder, "work", `export-${failed!.id}`), { recursive: true });
  writeFileSync(join(folder, "work", `export-${failed!.id}`, "part.mp4"), "half a video");
  // The server was killed during an import.
  writeFileSync(join(await newWork(services, "ingest", { ownerId }), "proxy.mp4"), "half a video");

  const key = (await made("/api/api-keys", { name: "k", scopes: ["read"] })).key as string;
  await made("/api/webhooks", { url: "https://example.com/hook", events: ["run.finished"] });
  await saveKey(services, ownerId, "fal", "a-secret-key");
  const styleId = (await made("/api/styles", { name: "Mine" })).id;
  const sharedStyle = (await made("/api/shares", { styleId })).id as string;
  await made(`/api/shares/${sharedStyle}/copy`, {});
  const chatId = `cht_${ownerId}`;
  const runId = `run_${ownerId}`;
  const own = { ownerId, projectId };
  await db()
    .insert(schema.styleExamples)
    .values({
      ...{ id: `exm_${ownerId}`, ownerId, styleId, name: "Example" },
      ...{ assetId: reference, keep: true, status: "ready" },
    });
  await db()
    .insert(schema.styleUses)
    .values({
      ...{ ...own, styleId, jobId: "tsk_x", values: {}, looks: {}, made: {} as never },
      report: {} as never,
    });
  await db()
    .insert(schema.chats)
    .values({ id: chatId, ...own });
  await db()
    .insert(schema.chatMessages)
    .values({ id: `msg_${ownerId}`, chatId, role: "user" });
  await db()
    .insert(schema.runs)
    .values({ id: runId, ...own, input: {}, status: "review", budgetUsd: 1, maxParallel: 1 });
  await db()
    .insert(schema.runTasks)
    .values({
      ...{ runId, key: "plan", kind: "plan", title: "Plan", position: 0, needs: [], input: {} },
      status: "succeeded",
    });
  await db().insert(schema.aiSettings).values({ ownerId });
  // Not of the shared video, which people still open.
  const about = { ownerId, assetId };
  await db()
    .insert(schema.reports)
    .values({ id: `rep_${ownerId}`, ...about, shareId: "x", title: "Mine", reason: "It is me" });
  await db()
    .insert(schema.generationRecords)
    .values({
      ...{ id: `rec_${ownerId}`, ...about, kind: "image", model: "m", prompt: "a red bicycle" },
      outcome: "made",
    });
  await db()
    .insert(schema.verification)
    .values({ id: ownerId, identifier: "reset", value: ownerId, expiresAt: new Date(2100, 0) });
  const call = { ...own, runId, jobId: job.id, keyId: "key_x", provider: "fal", model: "m" };
  const calls = [
    ["spent", "platform", 0.5],
    ["sent", "platform", 0.25],
    ["reserved", "platform", 0.125],
    ["spent", "user", 2],
  ] as const;
  for (const [status, paidBy, costUsd] of calls)
    await db()
      .insert(schema.usage)
      .values({
        ...{ ...call, id: `use_${status}_${paidBy}_${ownerId}`, purpose: "scene" },
        ...{ status, paidBy, costUsd },
      });
  const styleLink = `/api/shared-styles/${sharedStyle}`;
  return { projectId, assetId, key, link: new URL(link).pathname, styleLink };
}

test("everything of a person goes, and nothing of anybody else", async () => {
  const max = await server.signUp("max");
  const his = await fill(max);
  const [rows, files] = [await everyRow(), everyFile()];

  const ana = await server.signUp("ana");
  const hers = await fill(ana);
  const email = await emailOf(ana);
  // A new table or place has to be thought of here.
  const filled = await everyRow();
  const same = Object.keys(rows).filter((table) => rows[table]!.length === filled[table]!.length);
  expect(same).toEqual([]);
  for (const place of ["files/assets", "files/exports", "uploads", "work"])
    expect(
      everyFile().filter((file) => file.startsWith(join(folder, place))).length,
    ).toBeGreaterThan(files.filter((file) => file.startsWith(join(folder, place))).length);

  const summary = (await ana("GET", "/api/account")).body;
  expect(summary).toEqual({
    ...{ projects: 2, files: 4, exports: 1, styles: 2, links: 2 },
    ...{ apiKeys: 1, webhooks: 1, providerKeys: 1, staying: 0, others: 1 },
    proof: "password",
  });
  for (const link of [hers.link, hers.styleLink])
    expect((await server.anonymous("GET", link)).status).toBe(200);

  expect((await remove(ana)).status).toBe(200);
  // At once, whatever is still left to delete.
  expect((await ana("GET", "/api/projects")).status).toBe(401);
  const withKey = { headers: { authorization: `Bearer ${hers.key}` } };
  expect((await server.app.request("/api/projects", withKey)).status).toBe(401);
  for (const link of [hers.link, hers.styleLink])
    expect((await server.anonymous("GET", link)).status).toBe(404);
  // Only what came through the other person's link.
  expect(await db().$count(schema.comments, isNotNull(schema.comments.shareId))).toBe(1);
  const signIn = { email, password: PASSWORD };
  expect((await server.anonymous("POST", "/api/auth/sign-in/email", signIn)).status).toBe(401);
  await until(() => isGone(ana));

  const left = await everyRow();
  const kept = left.usage!.filter((row) => !rows.usage!.includes(row));
  // The page of the other person in it hears that it is closed.
  const events = left.events!.filter((row) => !row.includes(guest.userId));
  expect({ ...left, events, usage: rows.usage }).toEqual(rows);
  expect(everyFile()).toEqual(files);
  // What the server paid, without a word about who it was for.
  expect(kept).toHaveLength(2);
  const nobody = { ownerId: null, projectId: null, runId: null, jobId: null, keyId: null };
  const anonymous = await db()
    .select()
    .from(schema.usage)
    .where(sql`${schema.usage.ownerId} is null`)
    .orderBy(schema.usage.costUsd);
  expect(anonymous).toMatchObject([
    { ...nobody, status: "unknown", costUsd: 0.25 },
    { ...nobody, status: "spent", costUsd: 0.5 },
  ]);

  // Everything of the other person still works, also what had the same content.
  const file = await max("GET", `/api/assets/${his.assetId}/files/original`);
  expect(file.status).toBe(200);
  expect((await server.anonymous("GET", `${his.link}/video`)).status).toBe(200);
  expect((await server.anonymous("GET", his.styleLink)).status).toBe(200);
  expect((await max("GET", `/api/sounds/${SOUNDS[0]!.id}/file`)).status).toBe(200);
  // The address is free for a new, empty account.
  const again = { ...signIn, name: "ana" };
  expect((await server.anonymous("POST", "/api/auth/sign-up/email", again)).status).toBe(200);
}, 90_000);

test("a new account does not bring new money for this server's keys", async () => {
  const { config, spending } = server.services;
  const call = { provider: "elevenlabs", model: "m", paidBy: "platform" } as const;
  const spend = (person: Person, maxUsd: number) =>
    spending.reserve({ ownerId: person.userId, purpose: "voice" }, { ...call, maxUsd });
  const zoe = await server.signUp("zoe");
  const paid = await spend(zoe, config.PLATFORM_LIMIT_USD);
  await paid.sent();
  await paid.settle(config.PLATFORM_LIMIT_USD, {});
  expect((await remove(zoe)).status).toBe(200);
  await until(() => isGone(zoe));

  const again = await server.signUp("zoe");
  await expect(spend(again, 0.01)).rejects.toMatchObject({ code: "platform_limit" });
});

test("work and paid calls stop first, and what a stopping job still stores goes too", async () => {
  const { jobs, spending, storage } = server.services;
  const eva = await server.signUp("eva");
  const asset = await upload(eva, null);
  await quiet();
  const late = Promise.withResolvers<void>();
  const refused: string[] = [];
  const call = { provider: "fal", model: "m", paidBy: "platform", maxUsd: 0.01 } as const;
  jobs.handle("slow", async ({ job, signal }) => {
    const pays = { ownerId: job.ownerId, purpose: "scene", jobId: job.id, workerId: job.workerId };
    await (await spending.reserve(pays, call)).sent();
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    await spending.reserve(pays, call).catch((error) => refused.push(error.code));
    await late.promise;
    const from = join(folder, "files", "assets", asset, "original");
    await storage.putFile(`assets/${asset}/thumb`, from, "image/jpeg");
    return undefined;
  });
  const { id } = await jobs.enqueue({ type: "slow", ownerId: eva.userId, payload: {} });
  const sent = and(eq(schema.usage.jobId, id), eq(schema.usage.status, "sent"));
  await until(() => db().$count(schema.usage, sent));

  expect((await remove(eva)).status).toBe(200);
  await until(async () => refused.length);
  expect(refused).toEqual(["stopped"]);
  expect(await isGone(eva)).toBe(false);
  expect(readdirSync(join(folder, "files", "assets", asset))).toContain("original");
  late.resolve();
  await until(() => isGone(eva));
  expect(everyFile().filter((file) => file.includes(asset))).toEqual([]);
  expect(await db().$count(schema.jobs, eq(schema.jobs.id, id))).toBe(0);
});

test("a round that fails is done again, and holds up nobody else", async () => {
  const { storage, assets, log } = server.services;
  const [gus, ida] = [await server.signUp("gus"), await server.signUp("ida")];
  const [his, hers] = [await upload(gus, null), await upload(ida, null)];
  await quiet();
  const real = storage.remove.bind(storage);
  const erase = vi.spyOn(storage, "remove");
  erase.mockImplementation(async (keys) => {
    if (keys.some((key) => key.includes(his))) throw new Error("The storage is away.");
    return real(keys);
  });
  const warned = vi.spyOn(log, "warn");
  await remove(gus);
  await remove(ida);
  await until(() => isGone(ida));
  expect(everyFile().filter((file) => file.includes(hers))).toEqual([]);
  expect(await isGone(gus)).toBe(false);
  expect(warned).toHaveBeenCalled();
  // Out already, and without a name.
  expect((await gus("GET", "/api/projects")).status).toBe(401);
  expect(await emailOf(gus)).toBe(`${gus.userId}@deleted.invalid`);

  erase.mockRestore();
  // A request that was under way adds a job after the others were cancelled.
  const cancel = vi.spyOn(server.services.jobs, "cancelAll").mockResolvedValue();
  const job = { id: "tsk_late", type: "import", ownerId: gus.userId, payload: {} };
  await db()
    .insert(schema.jobs)
    .values({ ...job, runAt: new Date(2100, 0) });
  expect(await isGone(gus)).toBe(false);
  expect(everyFile().filter((file) => file.includes(his))).not.toEqual([]);
  cancel.mockRestore();

  // Another one adds a file after the others have gone.
  const reallyErase = assets.erase.bind(assets);
  const late = { ownerId: gus.userId, kind: "image", name: "late.png", mime: "image/png" } as const;
  vi.spyOn(assets, "erase").mockImplementationOnce(async (asset) => {
    await reallyErase(asset);
    await assets.create({ ...late, status: "uploading", source: "upload" });
  });
  expect(await isGone(gus)).toBe(false);
  expect(await isGone(gus)).toBe(true);
});

test("work stops at once, also while the files of another account are being deleted", async () => {
  const { jobs, spending, storage } = server.services;
  const [tom, lea] = [await server.signUp("tom"), await server.signUp("lea")];
  const his = await upload(tom, null);
  await quiet();
  jobs.handle("waits", async ({ signal }) => {
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    signal.throwIfAborted();
    return undefined;
  });
  const { id } = await jobs.enqueue({ type: "waits", ownerId: lea.userId, payload: {} });
  const isNow = (status: "running" | "cancelled") =>
    db().$count(schema.jobs, and(eq(schema.jobs.id, id), eq(schema.jobs.status, status)));
  await until(() => isNow("running"));

  const held = Promise.withResolvers<void>();
  const real = storage.remove.bind(storage);
  const erase = vi.spyOn(storage, "remove").mockImplementation(async (keys) => {
    if (keys.some((key) => key.includes(his))) await held.promise;
    return real(keys);
  });
  try {
    await remove(tom);
    await until(async () => erase.mock.calls.some(([keys]) => keys.join().includes(his)));
    expect((await remove(lea)).status).toBe(200);
    await until(() => isNow("cancelled"));
    // Their own keys are gone, so this server would pay.
    const call = { provider: "fal", model: "m", paidBy: "platform", maxUsd: 0.01 } as const;
    const more = spending.reserve({ ownerId: lea.userId, purpose: "chat" }, call);
    await expect(more).rejects.toMatchObject({ code: "stopped" });
    expect(await db().$count(schema.user, eq(schema.user.id, tom.userId))).toBe(1);
  } finally {
    held.resolve();
  }
  await until(async () => (await isGone(tom)) && (await isGone(lea)));
  erase.mockRestore();
});

test("a row for somebody else whose account has just gone does not ask to sign in again", async () => {
  const sam = await server.signUp("sam");
  const projectId = (await sam("POST", "/api/projects", { name: "Ours" })).body.id;
  const add = (userId: string) =>
    db().insert(schema.projectMembers).values({ projectId, userId, role: "viewer" });
  const change = vi.spyOn(server.services.people, "change");
  change.mockImplementationOnce(async () => void (await add("usr_gone")));
  const path = `/api/projects/${projectId}/people/usr_gone`;
  const other = await sam("PATCH", path, { role: "viewer" });
  expect([other.status, other.body.error.code]).toEqual([404, "person_gone"]);
  // The asker's own account.
  change.mockImplementationOnce(async () => {
    await db().delete(schema.user).where(eq(schema.user.id, sam.userId));
    await db()
      .insert(schema.projects)
      .values({
        ...{ id: "prj_late", ownerId: sam.userId, name: "Late", doc: {} as never },
      });
  });
  const own = await sam("PATCH", path, { role: "viewer" });
  expect([own.status, own.body.error.code]).toEqual([401, "signed_out"]);
  change.mockRestore();
});

test("what a crash leaves of work in a project goes with its owner, whoever started it", async () => {
  const [amy, bob] = [await server.signUp("amy"), await server.signUp("bob")];
  const projectId = (await amy("POST", "/api/projects", { name: "Ours" })).body.id;
  const work = await newWork(server.services, "voice", { ownerId: bob.userId, projectId });
  writeFileSync(join(work, "sound.wav"), "her voice");
  expect((await remove(bob)).status).toBe(200);
  await until(() => isGone(bob));
  expect(readdirSync(work)).toEqual(["sound.wav"]);
  expect((await remove(amy)).status).toBe(200);
  await until(() => isGone(amy));
  expect(everyFile().filter((file) => file.includes(work))).toEqual([]);
});

test("somebody who comments through a link at that moment does not stop it", async () => {
  const amy = await server.signUp("amy");
  const assetId = await upload(amy, null);
  await quiet();
  const link = { assetId, title: "Watch this" };
  expect((await amy("POST", "/api/shares", link)).status).toBeLessThan(300);
  const mine = eq(schema.shares.ownerId, amy.userId);
  const removed = await db().transaction(async (tx) => {
    // The same two steps as a comment: it locks the link, and then its event needs the person.
    await tx.select().from(schema.shares).where(mine).for("update");
    const answer = remove(amy);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const event = { ownerId: amy.userId, type: "comments", data: {} };
    await tx.insert(schema.events).values(event);
    return { answer };
  });
  expect((await removed.answer).status).toBe(200);
  await until(() => isGone(amy));
});

test("a request that ends after the account is gone is refused, and stores nothing", async () => {
  const liv = await server.signUp("liv");
  const warned = vi.spyOn(server.services.log, "error");
  const held = [
    ["/api/projects", { name: "Late" }],
    ["/api/styles", { name: "Late" }],
    ["/api/assets", { name: "late.png", mime: "image/png", sizeBytes: 9 }],
  ].map(([path, words]) => {
    const text = JSON.stringify(words);
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const headers = {
      ...{ cookie: liv.cookie, origin: "http://localhost:5173" },
      ...{ "content-type": "application/json", "content-length": String(text.length) },
    };
    const init = { method: "POST", headers, body: readable, duplex: "half" } as RequestInit;
    const answer = Promise.resolve(server.app.request(path as string, init));
    const end = async () => {
      const writer = writable.getWriter();
      await writer.write(new TextEncoder().encode(text));
      await writer.close();
    };
    return { answer, end };
  });
  // Until all three are let in and wait for their words.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect((await remove(liv)).status).toBe(200);
  await until(() => isGone(liv));
  for (const { answer, end } of held) {
    const [{ status }] = await Promise.all([answer, end()]);
    expect(status).toBe(401);
  }
  expect(warned).not.toHaveBeenCalled();
  warned.mockRestore();
});

test("only the person can do it, with the password, or a fresh sign-in and the email address", async () => {
  const kim = await server.signUp("kim");
  const { key } = (await kim("POST", "/api/api-keys", { name: "k", scopes: ["read", "edit"] }))
    .body;
  const byKey = await server.app.request("/api/account/delete", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ password: PASSWORD }),
  });
  expect(byKey.status).toBe(403);
  const foreign = { origin: "https://elsewhere.example" };
  const body = { password: PASSWORD };
  expect((await kim("POST", "/api/account/delete", body, foreign)).status).toBe(403);
  expect((await server.anonymous("POST", "/api/account/delete", body)).status).toBe(401);
  for (const wrong of ["", "not my password"]) {
    const { status, body } = await remove(kim, wrong);
    expect([status, body.error.code]).toEqual([403, "wrong_password"]);
  }
  const mine = eq(schema.account.userId, kim.userId);
  // Someone who came with Google has no password.
  const [credential] = await db().select().from(schema.account).where(mine);
  await db().update(schema.account).set({ password: null, providerId: "google" }).where(mine);
  const session = eq(schema.session.userId, kim.userId);
  const proof = async () => (await kim("GET", "/api/account")).body.proof;
  await db()
    .update(schema.session)
    .set({ createdAt: new Date(Date.now() - 3600_000) })
    .where(session);
  expect(await proof()).toBe("sign-in");
  expect((await remove(kim, "")).body.error.code).toBe("sign_in_again");
  await db().update(schema.session).set({ createdAt: new Date() }).where(session);
  expect(await proof()).toBe("email");
  const typed = (email?: string) => kim("POST", "/api/account/delete", { email });
  const email = await emailOf(kim);
  for (const wrong of [undefined, "", " ", `x${email}`]) {
    const { status, body } = await typed(wrong);
    expect([status, body.error.code]).toEqual([403, "wrong_email"]);
  }

  await db().update(schema.account).set(credential!).where(mine);
  // The address is no secret, so it does not replace a password.
  expect((await typed(email)).body.error.code).toBe("wrong_password");
  for (let i = 0; i < 8; i++) await remove(kim, "a guess");
  const last = await remove(kim);
  expect([last.status, Number(last.headers.get("retry-after")) > 0]).toEqual([429, true]);
  expect(await db().$count(schema.user, eq(schema.user.id, kim.userId))).toBe(1);

  await db().update(schema.account).set({ password: null, providerId: "google" }).where(mine);
  expect((await typed(` ${email.toUpperCase()} `)).status).toBe(200);
  await until(() => isGone(kim));
});

/** A project of the first person, in which the second one is an editor who adds and exports. */
async function together(owner: Person, editor: Person) {
  const projectId = (await owner("POST", "/api/projects", { name: "Ours" })).body.id as string;
  await db()
    .insert(schema.projectMembers)
    .values({ projectId, userId: editor.userId, role: "editor" });
  const title = { id: "c_1", type: "text", startMs: 0, durationMs: 200, text: "Hello" };
  const ops = [{ type: "clip.add", trackId: "trk_overlay", clip: title }];
  await owner("POST", `/api/projects/${projectId}/commits`, { ops, label: "Add a title" });
  const added = await upload(editor, projectId);
  // From the editor's own library, and used here.
  const lent = await upload(editor, null);
  await db().insert(schema.projectAssets).values({ projectId, assetId: lent });
  const settings = { format: "mp4", resolution: 144 };
  const job = (await editor("POST", `/api/projects/${projectId}/exports`, settings)).body;
  await quiet();
  const exported = (await editor("GET", `/api/jobs/${job.id}`)).body;
  expect(exported.status, exported.error).toBe("succeeded");
  return { projectId, added, lent, exported: exported.result.assetId as string };
}
const opens = async (person: Person, assetId: string) =>
  (await person("GET", `/api/assets/${assetId}/files/original`)).status;

test.each(["is still in it", "was taken out before"])(
  "what someone added to a project of somebody else stays when their account goes and they %s",
  async (when) => {
    const [amy, bob] = [await server.signUp("amy"), await server.signUp("bob")];
    const { projectId, added, lent, exported } = await together(amy, bob);
    const his = await upload(bob, null);
    const report = { id: `report-${added}`, assetId: added, shareId: "gone", title: "Trip" };
    await db()
      .insert(schema.reports)
      .values({ ...report, ownerId: bob.userId, reason: "Mine", decision: "removed" });
    if (when === "was taken out before") {
      const path = `/api/projects/${projectId}/people/${bob.userId}`;
      expect((await amy("DELETE", path)).status).toBeLessThan(300);
    }
    await quiet();
    // Only what goes is counted. What he added is Amy's already once he was taken out.
    const staying = when === "was taken out before" ? 1 : 3;
    expect((await bob("GET", "/api/account")).body).toMatchObject({
      files: 1,
      exports: 0,
      staying,
    });
    expect((await remove(bob)).status).toBe(200);
    await until(() => isGone(bob));

    expect((await amy("GET", `/api/projects/${projectId}`)).status).toBe(200);
    const files = [added, lent, exported];
    expect(await Promise.all(files.map((id) => opens(amy, id)))).toEqual([200, 200, 200]);
    expect(everyFile().filter((file) => file.includes(his))).toEqual([]);
    // A video that was hidden for good stays hidden.
    expect(await isHidden(db(), added)).toBe(true);

    // Now they are hers, so they go with her.
    expect((await remove(amy)).status).toBe(200);
    await until(() => isGone(amy));
    expect(everyFile().filter((file) => files.some((id) => file.includes(id)))).toEqual([]);
  },
  60_000,
);

test("whoever worked in a project keeps their own files when its owner's account goes", async () => {
  const [amy, bob] = [await server.signUp("amy"), await server.signUp("bob")];
  const { projectId, added, lent, exported } = await together(amy, bob);
  const hers = await upload(amy, projectId);
  const token = "somebody";
  await db()
    .insert(schema.projectInvites)
    .values({
      ...{ id: "inv_bob", projectId, email: "x@example.com", role: "viewer", hash: token },
      expiresAt: new Date(2100, 0),
    });
  expect((await remove(amy)).status).toBe(200);
  // At once, also while her files are still being deleted.
  expect((await bob("GET", `/api/projects/${projectId}`)).status).toBe(404);
  await until(() => isGone(amy));
  const files = [added, lent, exported];
  expect(await Promise.all(files.map((id) => opens(bob, id)))).toEqual([200, 200, 200]);
  expect(await opens(bob, hers)).toBe(404);
  expect(everyFile().filter((file) => file.includes(hers))).toEqual([]);
}, 60_000);

import { appendFileSync } from "node:fs";
const since = { id: "", at: 0, told: false };
const say = (x: string) => appendFileSync(process.env.ROUNDS!, `${Date.now() % 1000000} ${x}\n`);
beforeAll(() => {
  const { log } = server.services as any;
  for (const level of ["warn", "error"]) log[level] = (...a: any[]) => say(level + " " + String(a[0]?.err?.stack ?? a[0]?.err ?? "").slice(0, 700).replaceAll("\n", " / ") + " cause " + String(a[0]?.err?.cause ?? "").slice(0, 300) + " | " + a[1]);
});
