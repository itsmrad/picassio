import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newId } from "@picassio/core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { linkStopped } from "../src/assets/from-link.ts";
import { jobs as jobTable, projectAssets, projectMembers } from "../src/db/schema.ts";
import type { Job } from "../src/jobs/queue.ts";
import { forgetSnapshots } from "../src/media/export.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { CLIPS_JOB, clipsStopped } from "../src/smart/clips.ts";
import { saveKey, testServer, until } from "./helpers.ts";

/** Work of someone who is taken out of a project, and work of a key that is for one project. */
let server: Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<typeof server.signUp>>;
let ana: Person;
let ed: Person;
beforeAll(async () => {
  server = await testServer();
  [ana, ed] = (await Promise.all(["ana", "ed"].map(server.signUp))) as [Person, Person];
});
afterAll(() => server.close());

const db = () => server.services.database.db;
const newProject = async (role: "editor" | "viewer" = "editor") => {
  const id = (await ana("POST", "/api/projects", { name: "Trip" })).body.id as string;
  await db().insert(projectMembers).values({ projectId: id, userId: ed.userId, role });
  return id;
};
const comeBack = (projectId: string) =>
  db().insert(projectMembers).values({ projectId, userId: ed.userId, role: "editor" });
const leave = async (projectId: string) =>
  expect((await ana("DELETE", `/api/projects/${projectId}/people/${ed.userId}`)).status).toBe(200);
const words = [{ text: "Hello there.", startMs: 0, endMs: 60_000 }];
const addVideo = (person: Person, projectId: string, more = {}) =>
  server.services.assets.create({
    ...{ ownerId: person.userId, projectId, kind: "video", name: "a.mp4", status: "ready" },
    ...{ source: "upload", mime: "video/mp4", durationMs: 100_000, hasAudio: true },
    ...{ width: 640, height: 360, transcript: { language: "en", words } },
    ...more,
  } as Parameters<typeof server.services.assets.create>[0]);
const addJob = async (type: string, projectId: string | null, more = {}): Promise<Job> => {
  const values = { id: newId("tsk"), type, ownerId: ed.userId };
  const row = { ...values, projectId, payload: {}, ...more };
  return (await db().insert(jobTable).values(row).returning())[0]!;
};
const jobRow = async (id: string) =>
  (await db().select().from(jobTable).where(eq(jobTable.id, id)))[0]!;
const keyOf = async (person: Person, projectId: string) => {
  const scopes = ["read", "edit", "generate"];
  const { body } = await person("POST", "/api/api-keys", { name: "one", scopes, projectId });
  return async (path: string, json: unknown = {}) => {
    const response = await server.app.request(path, {
      method: "POST",
      headers: { authorization: `Bearer ${body.key}`, "content-type": "application/json" },
      body: JSON.stringify(json),
    });
    // biome-ignore lint/suspicious/noExplicitAny: each test checks the shape it needs
    return { status: response.status, body: (await response.json()) as any };
  };
};

test("a finished export stays when the person who made it is gone before the clean-up", async () => {
  const { services } = server;
  const projectId = await newProject();
  const done = { status: "succeeded", finishedAt: new Date() };
  const job = await addJob("export", projectId, done);
  const original = `exports/${job.id}/original`;
  const file = join(services.config.DATA_DIR, "made.mp4");
  await writeFile(file, "film");
  await services.storage.putFile(original, file, "video/mp4");
  const snapshot = { snapshot: `exports/${job.id}.json` };
  await db().update(jobTable).set({ payload: snapshot }).where(eq(jobTable.id, job.id));
  const asset = await addVideo(ed, projectId, { source: "export", files: { original } });
  await leave(projectId);
  expect((await services.assets.get(asset.id, ana.userId)).ownerId).toBe(ana.userId);
  await forgetSnapshots(services, new Date());
  expect((await jobRow(job.id)).payload).toEqual({});
  expect(await services.storage.size(original)).toBe(4);
});

test("a key for one project cannot stop or repeat the making of clips", async () => {
  const projectId = await newProject();
  const key = await keyOf(ed, projectId);
  const running = await addJob(CLIPS_JOB, projectId);
  expect((await key(`/api/jobs/${running.id}/cancel`)).body.error.code).toBe("one_project");
  const failed = await addJob(CLIPS_JOB, projectId, { status: "failed" });
  expect((await key(`/api/jobs/${failed.id}/retry`)).body.error.code).toBe("one_project");
  expect((await jobRow(failed.id)).status).toBe("failed");
  expect((await ed("POST", `/api/jobs/${failed.id}/retry`)).status).toBe(200);
});

test("a key for a project where its person only looks starts no work in another one", async () => {
  await saveKey(server.services, ed.userId, "anthropic", "sk-ant-test");
  await saveKey(server.services, ed.userId, "elevenlabs", "sk_test");
  const [looks, edits] = [await newProject("viewer"), await newProject()];
  for (const [path, transcript] of [
    ["/api/smart/highlights", { language: "en", words }],
    ["transcript", null],
  ] as const) {
    const { id: assetId } = await addVideo(ana, looks, { transcript });
    await db().insert(projectAssets).values({ projectId: edits, assetId });
    const at = path === "transcript" ? `/api/generate/${assetId}/transcript` : path;
    const key = await keyOf(ed, looks);
    const body = at === path ? { assetId } : {};
    expect([path, (await key(at, body)).body.error?.code]).toEqual([path, "view_only"]);
    const theirs = and(eq(jobTable.projectId, edits), eq(jobTable.ownerId, ed.userId));
    expect(await db().$count(jobTable, theirs)).toBe(0);
    // Without a key it is theirs to do there.
    expect([path, (await ed("POST", at, body)).status]).toEqual([path, 202]);
    await db().delete(jobTable).where(theirs);
  }
});

test("whoever was taken out of a project no longer reads what was made there", async () => {
  const projectId = await newProject();
  const other = await newProject();
  const { id: assetId } = await addVideo(ana, projectId);
  await db().insert(projectAssets).values({ projectId: other, assetId });
  const result = { clips: [{ title: "The secret of the kitchen" }] };
  await addJob(CLIPS_JOB, projectId, { status: "succeeded", payload: { assetId }, result });
  const lists = ["/api/smart/clips", `/api/assets/${assetId}/jobs`];
  const secret = async (path: string) =>
    JSON.stringify((await ed("GET", path)).body).includes("The secret of the kitchen");
  for (const path of lists) expect([path, await secret(path)]).toEqual([path, true]);
  await leave(projectId);
  for (const path of lists) expect([path, await secret(path)]).toEqual([path, false]);
});

test("a link that was being fetched for someone who is gone says so to the owner", async () => {
  const projectId = await newProject();
  const waiting = { status: "processing", sizeBytes: 0, transcript: null };
  const asset = await addVideo(ed, projectId, waiting);
  const job = await addJob("asset.link", projectId, { payload: { assetId: asset.id } });
  await leave(projectId);
  await linkStopped(server.services, { ...job, status: "cancelled" });
  expect(await server.services.assets.get(asset.id, ana.userId)).toMatchObject({
    ...{ status: "failed", error: "Fetching this video was stopped." },
  });
});

test("a link is not fetched again for a file that belongs to the owner by now", async () => {
  registerMediaJobs(server.services);
  const projectId = await newProject();
  const failed = { status: "failed", sizeBytes: 0, transcript: null };
  const asset = await addVideo(ed, projectId, failed);
  const payload = { assetId: asset.id, url: "https://youtu.be/dQw4w9WgXcQ", projectId };
  const job = await addJob("asset.link", projectId, { status: "failed", payload });
  await leave(projectId);
  await comeBack(projectId);
  const { config } = server.services;
  const program = join(config.DATA_DIR, "fetch");
  const called = join(config.DATA_DIR, "called");
  await writeFile(program, `#!/bin/sh\ntouch ${called}\nexit 1\n`, { mode: 0o755 });
  config.YTDLP_PATH = program;
  expect((await ed("POST", `/api/jobs/${job.id}/retry`)).status).toBe(200);
  await server.services.jobs.start(1);
  const ended = await until(async () => {
    const row = await jobRow(job.id);
    return row.status === "failed" && row;
  });
  expect(ended.error).toBe(
    "This video belongs to the owner of the project now. Add its link again.",
  );
  await expect(stat(called)).rejects.toThrow();
});

test("clips that stopped with a removal ask for a new transcript the next time", async () => {
  const projectId = await newProject();
  const { id: assetId } = await addVideo(ed, projectId, { transcript: null });
  const listening = await addJob("asset.transcribe", projectId, { payload: { assetId } });
  const job = await addJob(CLIPS_JOB, projectId, {
    ...{ status: "running", payload: { assetId, listening: listening.id } },
  });
  await leave(projectId);
  await clipsStopped(server.services, await jobRow(job.id));
  expect((await jobRow(job.id)).payload).toEqual({ assetId });
});
