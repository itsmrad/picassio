import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type assets, comments } from "../src/db/schema.ts";
import { TextFile } from "../src/projects/package.ts";
import { addReport, decide, waitingReports } from "../src/share/reports.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let bob: typeof ana;
beforeAll(async () => {
  server = await testServer();
  [ana, bob] = [await server.signUp("ana"), await server.signUp("bob")];
});
afterAll(() => server.close());

const newProject = async (person = ana) =>
  (await person("POST", "/api/projects", { name: "Trip" })).body.id as string;
const write = (project: string, atMs: number, text: string, person = ana) =>
  person("POST", `/api/projects/${project}/comments`, { atMs, text });
const list = async (project: string) =>
  (await ana("GET", `/api/projects/${project}/comments`)).body;

test("comments are listed by their time, marked as done, and deleted", async () => {
  const project = await newProject();
  const heard: unknown[] = [];
  const stop = server.services.events.subscribe((e) => {
    if (e.projectId === project) heard.push([e.type, e.ownerId]);
  });
  const later = (await write(project, 4000, "Too loud")).body;
  const first = (await write(project, 1500, "  Shorter\nplease ")).body;
  expect(await list(project)).toEqual([
    {
      id: first.id,
      name: null,
      atMs: 1500,
      text: "Shorter\nplease",
      done: false,
      createdAt: first.createdAt,
    },
    {
      id: later.id,
      name: null,
      atMs: 4000,
      text: "Too loud",
      done: false,
      createdAt: later.createdAt,
    },
  ]);
  const one = `/api/projects/${project}/comments/${first.id}`;
  expect((await ana("PATCH", one, { done: true })).body.done).toBe(true);
  expect((await list(project)).map((c: { done: boolean }) => c.done)).toEqual([true, false]);
  expect((await ana("DELETE", one)).status).toBe(200);
  expect((await ana("DELETE", one)).status).toBe(404);
  expect(await list(project)).toHaveLength(1);
  await expect.poll(() => heard).toEqual(Array(4).fill(["comments", ana.userId]));
  stop();
});

test("only somebody who may open the project reads or changes its comments", async () => {
  const project = await newProject();
  const { id } = (await write(project, 0, "Secret")).body;
  const his = await newProject(bob);
  const tries = [
    await bob("GET", `/api/projects/${project}/comments`),
    await write(project, 0, "Hello", bob),
    await bob("PATCH", `/api/projects/${project}/comments/${id}`, { done: true }),
    await bob("DELETE", `/api/projects/${project}/comments/${id}`),
    // Through a project that he may open.
    await bob("PATCH", `/api/projects/${his}/comments/${id}`, { done: true }),
    await bob("DELETE", `/api/projects/${his}/comments/${id}`),
  ];
  expect(tries.map((t) => t.status)).toEqual(Array(6).fill(404));
  expect((await server.anonymous("GET", `/api/projects/${project}/comments`)).status).toBe(401);
  expect(await list(project)).toMatchObject([{ id, text: "Secret", done: false }]);
});

test("no copy, version, or file of a project has its comments", async () => {
  const project = await newProject();
  await ana("POST", `/api/projects/${project}/commits`, {
    label: "Title",
    ops: [
      {
        type: "clip.add",
        trackId: "trk_overlay",
        clip: { id: "t", type: "text", startMs: 0, durationMs: 1000, text: "Hello" },
      },
    ],
  });
  await write(project, 500, "Unspoken words");
  const copy = (await ana("POST", `/api/projects/${project}/duplicate`)).body;
  expect(await list(copy.id)).toEqual([]);
  const whole = [(await ana("GET", `/api/projects/${project}`)).body, copy];
  // The texts in the zip of a project.
  for (const name of TextFile.options) {
    const file = await ana("GET", `/api/projects/${project}/package/${name}`);
    expect([name, file.status]).toEqual([name, 200]);
    whole.push(file.body);
  }
  expect(JSON.stringify(whole)).toContain("Hello");
  expect(JSON.stringify(whole)).not.toContain("Unspoken");
});

test("a comment needs words, a time on the timeline, and room", async () => {
  const project = await newProject();
  for (const [atMs, text] of [
    [0, "   "],
    [-1, "x"],
    [3_000_000_000, "x"],
    [0, "x".repeat(2001)],
  ] as const) {
    expect((await write(project, atMs, text)).status).toBe(400);
  }
  expect(await list(project)).toEqual([]);
});

/** A video exported from the project, without its first second. */
async function sharedVideo(more: Partial<typeof assets.$inferInsert> = {}) {
  const projectId = await newProject();
  const { id: assetId } = await server.services.assets.create({
    ...{ ownerId: ana.userId, projectId, kind: "video", name: "Trip.mp4", mime: "video/mp4" },
    ...{ status: "ready", source: "export", durationMs: 5000 },
    generation: { export: { startMs: 1000 } },
    ...more,
  });
  const share = async (settings = {}) =>
    ana("POST", "/api/shares", { assetId, title: "Trip", ...settings });
  return { projectId, assetId, share };
}
let visitors = 0;
/** Each from an address of its own, unless one is given. */
const visit = async (
  path: string,
  body: unknown,
  from = `10.0.${++visitors >> 8}.${visitors & 255}`,
) => {
  const response = await server.app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { incoming: { socket: { remoteAddress: from } } },
  );
  return { status: response.status, body: await response.text() };
};
const words = { name: "Cleo", text: "Louder", atMs: 2000 };

test("whoever watches can comment only when the owner allows it, until the link is gone", async () => {
  const { projectId, share } = await sharedVideo();
  await write(projectId, 0, "Mine");
  const made = (await share()).body;
  expect(made.comments).toBe(false);
  const page = new URL(made.url).pathname;
  const seen = async () => (await server.anonymous("GET", page)).body as string;
  expect(await seen()).not.toContain("<form");
  expect((await visit(`${page}/comments`, words)).status).toBe(409);

  expect((await share({ comments: true })).body).toMatchObject({ id: made.id, comments: true });
  // A new title leaves the choice alone.
  expect((await share({ title: "Trip 2" })).body.comments).toBe(true);
  const answer = await server.anonymous("GET", page);
  expect(answer.body).toContain("<form");
  const script = /<script>([\s\S]*?)<\/script>/.exec(answer.body)![1]!;
  const hash = createHash("sha256").update(script).digest("base64");
  expect(answer.headers.get("content-security-policy")).toContain(`'sha256-${hash}'`);

  expect((await visit(`${page}/comments`, words)).status).toBe(201);
  await visit(`${page}/comments`, { ...words, atMs: 60_000, text: "<b>End</b>" });
  // On the timeline, where the export began at one second. Nothing is later than the video.
  expect(await list(projectId)).toMatchObject([
    { name: null, atMs: 0, text: "Mine" },
    { name: "Cleo", atMs: 3000, text: "Louder", done: false },
    { name: "Cleo", atMs: 6000, text: "<b>End</b>" },
  ]);
  expect(await seen()).not.toContain("Louder");

  await share({ comments: false });
  // The video still plays, so it is not "not found".
  const refused = await visit(`${page}/comments`, words);
  expect([refused.status, JSON.parse(refused.body).error.code]).toEqual([409, "no_comments"]);
  expect(await list(projectId)).toHaveLength(3);
  await ana("DELETE", `/api/shares/${made.id}`);
  expect((await visit(`${page}/comments`, words)).status).toBe(404);
  expect(await list(projectId)).toMatchObject([{ text: "Mine" }]);
});

test("a link takes comments only for an export of a project that is there", async () => {
  for (const other of [{ source: "upload" }, { mime: "image/gif" }, { projectId: null }] as const) {
    const { share } = await sharedVideo(other);
    expect((await share({ comments: true })).body.error.code).toBe("no_comments");
  }
  const { projectId, assetId, share } = await sharedVideo();
  const page = new URL((await share({ comments: true })).body.url).pathname;
  await ana("DELETE", `/api/projects/${projectId}`);
  expect((await visit(`${page}/comments`, words)).status).toBe(404);
  await ana("POST", `/api/projects/${projectId}/restore`);
  expect((await visit(`${page}/comments`, words)).status).toBe(201);
  // Nobody can watch a reported video, so nobody comments on it either.
  const { db } = server.services.database;
  const report = { ownerId: ana.userId, shareId: page.split("/").at(-1)!, title: "Trip" };
  await addReport(db, { ...report, assetId, reason: "This is me" });
  expect((await visit(`${page}/comments`, words)).status).toBe(404);
  await decide(db, (await waitingReports(db))[0]!.report.id, "kept");
  expect((await visit(`${page}/comments`, words)).status).toBe(201);
  await ana("DELETE", `/api/assets/${assetId}`);
  expect((await visit(`${page}/comments`, words)).status).toBe(404);
});

test("comments through a link have tight limits, and only plain words get in", async () => {
  const { projectId, share } = await sharedVideo();
  const { url } = (await share({ comments: true })).body;
  const path = `${new URL(url).pathname}/comments`;
  for (const wrong of [
    { name: " " },
    { name: "x".repeat(61) },
    { text: "" },
    { text: "x".repeat(1001) },
    { atMs: -1 },
    { text: "a\0b" },
  ]) {
    expect((await visit(path, { ...words, ...wrong })).status).toBe(400);
  }
  expect((await visit(path, { ...words, text: "x".repeat(20_000) })).status).toBe(413);
  // A form on another website can send this without asking first.
  const form = await server.app.request(path, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify(words),
  });
  expect(form.status).toBe(400);

  // One home has many IPv6 addresses.
  const home = (i: number) => `2001:db8:1:2::${i}`;
  for (let i = 1; i <= 20; i++) expect((await visit(path, words, home(i))).status).toBe(201);
  expect((await visit(path, words, home(21))).status).toBe(429);
  for (let i = 21; i <= 40; i++) expect((await visit(path, words)).status).toBe(201);
  expect((await visit(path, words)).status).toBe(429);
  expect(await list(projectId)).toHaveLength(40);

  const another = await sharedVideo();
  const full = (await another.share({ comments: true })).body;
  const row = { projectId: another.projectId, shareId: full.id, name: "x", atMs: 0, text: "x" };
  await server.services.database.db
    .insert(comments)
    .values(Array.from({ length: 200 }, (_, i) => ({ ...row, id: `cmt_full${i}` })));
  const answer = await visit(`${new URL(full.url).pathname}/comments`, words);
  expect([answer.status, JSON.parse(answer.body).error.code]).toEqual([409, "too_many_comments"]);
  // The owner still has room.
  expect((await write(another.projectId, 0, "Mine")).status).toBe(201);
});
