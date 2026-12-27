import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newId } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { assets as assetTable } from "../../src/db/schema.ts";
import { testServer, until } from "../helpers.ts";
import { plainFootage } from "./proof.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<Server["signUp"]>>;
let server: Server;
let ann: Person;
let ben: Person;
let dir: string;
let projectId: string;
let exported: string;

/** A project with a take of somebody talking, three other shots, and music. */
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "picassio-use-"));
  [server] = await Promise.all([testServer()]);
  server.services.styleUse.registerJobs();
  await server.services.jobs.start(2);
  [ann, ben] = [await server.signUp("ann"), await server.signUp("ben")];
  const footage = await plainFootage(dir, { width: 1920, height: 1080, fps: 30 });
  const { body: project } = await ann("POST", "/api/projects", { name: "Morning" });
  projectId = project.id;
  const { projects, assets, storage, database } = server.services;
  const [{ ownerId }] = [await database.db.query.projects.findFirst()] as [{ ownerId: string }];
  const doc = structuredClone(footage.doc);
  const ids = new Map<string, string>();
  for (const [name, path] of footage.files) {
    const { kind, durationMs } = doc.assets[name]!;
    const asset = await assets.create({
      ...{ ownerId, projectId, kind, name, status: "ready", source: "upload" },
      ...{ mime: "video/mp4", durationMs, hasAudio: true, files: { original: `assets/${name}` } },
    });
    await storage.putFile(`assets/${name}`, path, "video/mp4");
    const words = footage.transcripts.get(name);
    if (words) {
      const transcript = { language: "en", words };
      await database.db.update(assetTable).set({ transcript }).where(eq(assetTable.id, asset.id));
    }
    ids.set(name, asset.id);
  }
  exported = ids.get("broll")!;
  const renamed = JSON.parse(
    JSON.stringify(doc).replace(/"(talk|broll|song)"/g, (_, name) => `"${ids.get(name)}"`),
  );
  await projects.commit({
    ...{ projectId, ownerId, label: "Start", author: "user" },
    ops: [{ type: "doc.restore", doc: renamed }],
  });
}, 120_000);
afterAll(async () => {
  await server?.close();
  await rm(dir, { recursive: true, force: true });
});

const done = (id: string) =>
  until(async () => {
    const { body } = await ann("GET", `/api/jobs/${id}`);
    if (body.status === "failed") throw new Error(body.error);
    return body.status === "succeeded" && body;
  }, 60_000);
const read = async () => (await ann("GET", `/api/projects/${projectId}`)).body;
const track = (doc: { tracks: Array<{ role: string }> }, role: string) =>
  doc.tracks.find((t) => t.role === role) as never as {
    id: string;
    clips: Array<{ color: object }>;
    captionStyle: { text: { color: string } };
  };

test("starts from a built-in style, edits a project in it, and undoes it in one step", async () => {
  const presets = (await ann("GET", "/api/styles/presets")).body;
  const preset = presets[0].id;
  const { body: mine } = await ann("POST", "/api/styles", { name: "Mine", preset });
  expect(mine.values).toEqual(presets[0].values);
  expect((await ann("POST", "/api/styles", { name: "x", preset: "nope" })).status).toBe(400);

  const url = `/api/styles/${mine.id}`;
  expect((await ann("GET", `${url}/corrections?projectId=${projectId}`)).status).toBe(409);
  const before = await read();
  const started = await ann("POST", `${url}/apply`, { projectId });
  expect(started.status).toBe(202);
  const { result } = await done(started.body.id);
  expect(result.changes).toBeGreaterThan(0);
  const after = await read();
  expect(track(after.doc, "main").clips.length).toBeGreaterThan(8);
  expect(track(after.doc, "captions").clips.length).toBeGreaterThan(8);

  // A correction by hand comes back as a value the style can take.
  expect((await ann("GET", `${url}/corrections?projectId=${projectId}`)).body).toEqual({});
  const { id: trackId, captionStyle: style } = track(after.doc, "captions");
  const op = {
    type: "track.update",
    trackId,
    patch: { captionStyle: { ...style, text: { ...style.text, color: "#33ff66" } } },
  };
  const edit = await ann("POST", `/api/projects/${projectId}/commits`, {
    ops: [op],
    label: "Green",
  });
  expect(edit.status).toBe(200);
  const found = await ann("GET", `${url}/corrections?projectId=${projectId}`);
  expect(found.body).toEqual({ "captions.color": "#33ff66" });
  const taught = await ann("PATCH", url, { chosen: found.body });
  expect(taught.body.values["captions.color"]).toBe("#33ff66");

  await ann("POST", `/api/projects/${projectId}/undo`, {});
  await ann("POST", `/api/projects/${projectId}/undo`, {});
  expect((await read()).doc).toEqual(before.doc);
}, 90_000);

test("applies only the parts asked for", async () => {
  const { body: style } = await ann("POST", "/api/styles", {
    ...{ name: "Colours only", preset: "quiet-documentary" },
  });
  const before = await read();
  const started = await ann("POST", `/api/styles/${style.id}/apply`, {
    ...{ projectId, parts: ["color"] },
  });
  await done(started.body.id);
  const [was, now] = [track(before.doc, "main").clips, track((await read()).doc, "main").clips];
  expect(now.length).toBe(was.length);
  expect(now[0]!.color).not.toEqual(was[0]!.color);
}, 60_000);

test("says how close a finished video came", async () => {
  const { body: style } = await ann("POST", "/api/styles", { name: "C", preset: "loud-challenge" });
  const { body: job } = await ann("POST", `/api/styles/${style.id}/compare`, { assetId: exported });
  const { result } = await done(job.id);
  expect(result.total).toBeGreaterThan(0.2);
  expect(result.fields[0]).toMatchObject({ key: expect.any(String), label: expect.any(String) });
}, 60_000);

test("nobody else can use the style, the project, or the video", async () => {
  const [mine, theirs] = await Promise.all(
    [ann, ben].map(async (p) => (await p("POST", "/api/styles", { name: "S" })).body.id),
  );
  const tries = await Promise.all([
    ben("POST", `/api/styles/${mine}/apply`, { projectId }),
    ben("POST", `/api/styles/${theirs}/apply`, { projectId }),
    ben("GET", `/api/styles/${mine}/corrections?projectId=${projectId}`),
    ben("GET", `/api/styles/${theirs}/corrections?projectId=${projectId}`),
    ben("POST", `/api/styles/${theirs}/compare`, { assetId: exported }),
    ann("POST", `/api/styles/${mine}/apply`, { projectId: newId("prj") }),
  ]);
  expect(tries.map((t) => t.status)).toEqual(Array(6).fill(404));
});
