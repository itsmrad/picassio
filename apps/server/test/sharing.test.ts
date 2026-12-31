import { mkdir, writeFile } from "node:fs/promises";
import { join as joinPath } from "node:path";
import { AssetRef, newId, Op, SOUNDS } from "@picassio/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { requireRight } from "../src/access/project.ts";
import { EditSession } from "../src/agent/session.ts";
import { madeOf } from "../src/agent/tools/films.ts";
import { Assets } from "../src/assets/service.ts";
import {
  assets as assetTable,
  chatMessages,
  comments,
  events as eventRows,
  filmTakes,
  jobs as jobTable,
  projectAssets,
  projectInvites,
  projectMembers,
  projects as projectTable,
  runs as runTable,
  usage,
  user,
} from "../src/db/schema.ts";
import { hashOf } from "../src/films/index-page.ts";
import { changeFilm, noteShot } from "../src/films/store.ts";
import { ingest } from "../src/media/ingest.ts";
import { saveKey, testServer, until } from "./helpers.ts";
import { openMailbox } from "./mailbox.ts";
import { findsNobody } from "./provider.ts";

type Person = Awaited<ReturnType<typeof server.signUp>>;
type Role = "editor" | "viewer";
let server: Awaited<ReturnType<typeof testServer>>;
/** Owns the projects. */
let ana: Person;
/** Edits. */
let ed: Person;
/** Only looks. */
let vic: Person;
/** Was never invited. */
let eve: Person;

beforeAll(async () => {
  PER_MINUTE.generate = 1000;
  PER_MINUTE.export = 1000;
  server = await testServer();
  [ana, ed, vic, eve] = (await Promise.all(["ana", "ed", "vic", "eve"].map(server.signUp))) as [
    Person,
    Person,
    Person,
    Person,
  ];
});
const forgetInvites = () => {
  const { limits } = server.services.people as unknown as { limits: { forget(id: string): void } };
  limits.forget(ana.userId);
};
// Invitations an hour are counted for each person.
beforeEach(() => {
  forgetInvites();
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

const emailOf = async (person: Person) =>
  (await person("GET", "/api/auth/get-session")).body.user.email as string;
const invite = async (projectId: string, email: string, role: Role = "editor") => {
  const made = await ana("POST", `/api/projects/${projectId}/invites`, { email, role });
  expect(made.status).toBe(201);
  return (made.body.link as string).split("#")[1]!;
};
const join = async (projectId: string, person: Person, role: Role) => {
  const token = await invite(projectId, await emailOf(person), role);
  expect((await person("POST", "/api/invites/accept", { token })).body).toEqual({ projectId });
};
const makeAsset = (
  person: Person,
  projectId: string | null,
  more: Partial<typeof assetTable.$inferInsert> = {},
) =>
  server.services.assets.create({
    ...{ ownerId: person.userId, projectId, kind: "video", name: "a.mp4", status: "ready" },
    ...{ source: "upload", mime: "video/mp4", durationMs: 10_000, hasAudio: true },
    ...{ width: 640, height: 360 },
    ...more,
  } as Parameters<Assets["create"]>[0]);
let nextStart = 0;
const addOps = (asset: Awaited<ReturnType<typeof makeAsset>>) =>
  [
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: {
        id: newId("clip"),
        type: "video",
        assetId: asset.id,
        startMs: 1000 * nextStart++,
        durationMs: 1000,
      },
    },
  ].map((op) => Op.parse(op));
const place = (person: Person, projectId: string, asset: Awaited<ReturnType<typeof makeAsset>>) =>
  person("POST", `/api/projects/${projectId}/commits`, { label: "Add", ops: addOps(asset) });
/** As the chat does it, without the look at the files that an edit from outside gets first. */
const placeInside = (
  { userId: ownerId }: Person,
  projectId: string,
  asset: Awaited<ReturnType<typeof makeAsset>>,
) =>
  server.services.projects.commit({
    ...{ projectId, ownerId, author: "user", label: "Add", ops: addOps(asset) },
  });
const newProject = async (name = "Trip") =>
  (await ana("POST", "/api/projects", { name })).body.id as string;
/** A film with one shot, which was looked at, and filmed into this file. */
async function filmOf(projectId: string, assetId: string) {
  const { services } = server;
  const place = { ownerId: ana.userId, projectId };
  const shot = { id: "one", line: "Three hearts beat.", page: "<b>Three hearts</b>" };
  const film = await changeFilm(services, place, "Sea", async () => ({ shots: [shot] }));
  const made = madeOf(await EditSession.open(services, { ...place, groupId: "films" }), film, shot);
  const hash = hashOf(made);
  await noteShot(services, place, "Sea", "one", { seen: hash });
  const take = { id: newId("tak"), filmId: film.id, shotId: "one", assetId, hash, made };
  await services.database.db.insert(filmTakes).values(take);
  return { id: film.id, hash };
}
/** A project of Ana's with an editor and a viewer. */
const sharedProject = async () => {
  const id = await newProject();
  await server.services.database.db.insert(projectMembers).values([
    { projectId: id, userId: ed.userId, role: "editor" },
    { projectId: id, userId: vic.userId, role: "viewer" },
  ]);
  return id;
};
const remove = (projectId: string, person: Person) =>
  ana("DELETE", `/api/projects/${projectId}/people/${person.userId}`);

async function listen(person: Person, projectId: string, lastEventId?: number) {
  const response = await server.app.request(`/api/events?projectId=${projectId}`, {
    headers: {
      cookie: person.cookie,
      ...(lastEventId !== undefined && { "last-event-id": String(lastEventId) }),
    },
  });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let seen = "";
  let isOver = false;
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += value;
    }
    isOver = true;
  })().catch(() => {});
  if (response.status === 200 && lastEventId === undefined)
    await until(async () => seen.includes("event: hello"));
  return {
    status: response.status,
    text: () => seen,
    isOver: () => isOver,
    stop: () => reader.cancel(),
  };
}

// Every route about a project or a file in it. `needs` is the right that it takes.
// PROJECT, ASSET, and HASH in a body stand for those of the test.
const ROUTES: Record<string, { needs: "read" | "edit" | "own"; body?: unknown }> = {
  "GET /projects/:id": { needs: "read" },
  "GET /projects/:id/changes": { needs: "read" },
  "GET /projects/:id/history": { needs: "read" },
  "GET /projects/:id/versions": { needs: "read" },
  "GET /projects/:id/jobs": { needs: "read" },
  "GET /projects/:id/exports": { needs: "read" },
  "GET /projects/:id/people": { needs: "read" },
  "GET /projects/:id/comments": { needs: "read" },
  "POST /projects/:id/comments": { needs: "edit", body: { atMs: 0, text: "Shorter" } },
  "PATCH /projects/:id/comments/:commentId": { needs: "edit", body: { done: true } },
  // Written by the owner.
  "DELETE /projects/:id/comments/:commentId": { needs: "own" },
  "GET /projects/:id/package": { needs: "read" },
  "GET /projects/:id/package/:file": { needs: "read" },
  "GET /projects/:id/captions/:format": { needs: "read" },
  "POST /projects/:id/captions/translate/estimate": {
    needs: "read",
    body: { language: "hi" },
  },
  "POST /projects/:id/captions/translate": {
    needs: "edit",
    body: { language: "hi", show: "both" },
  },
  "GET /projects/:id/films": { needs: "read" },
  "POST /projects/:id/films/:filmId/shots/:shotId/play": { needs: "read", body: {} },
  "POST /projects/:id/films/:filmId/shots/:shotId/change": {
    needs: "edit",
    body: { hash: "HASH", words: [{ at: 0, text: "Two hearts" }], colours: [] },
  },
  "POST /projects/:id/films/:filmId/shots/:shotId/film": { needs: "edit", body: {} },
  "POST /projects/:id/films/:filmId/shots/:shotId/place": {
    needs: "edit",
    body: { assetId: "ASSET" },
  },
  "GET /assets/:id": { needs: "read" },
  "GET /assets/:id/jobs": { needs: "read" },
  "GET /assets/:id/parts/:name": { needs: "read" },
  "GET /assets/:id/upload": { needs: "read" },
  "GET /assets/:id/upload/hashes": { needs: "read" },
  "GET /assets/:id/download": { needs: "read" },
  "GET /assets/:id/files/:file": { needs: "read" },
  "POST /projects/:id/duplicate": { needs: "read" },
  "GET /projects/:id/series": { needs: "read" },
  "POST /projects/:id/series": { needs: "edit", body: { name: "Tides" } },
  "PATCH /projects/:id": { needs: "edit", body: { name: "New" } },
  "POST /projects/:id/commits": {
    needs: "edit",
    body: { label: "x", ops: [{ type: "project.update", masterGainDb: -1 }] },
  },
  "POST /projects/:id/undo": { needs: "edit", body: {} },
  "POST /projects/:id/redo": { needs: "edit", body: {} },
  "POST /projects/:id/versions": { needs: "edit", body: { name: "One" } },
  "POST /projects/:id/versions/:versionId/restore": { needs: "edit", body: {} },
  "POST /projects/:id/exports": { needs: "edit", body: { format: "mp4" } },
  "PATCH /assets/:id": { needs: "edit", body: { name: "b.mp4" } },
  "PUT /assets/:id/upload": { needs: "edit", body: new Uint8Array([1]) },
  "POST /assets/:id/upload/finish": { needs: "edit" },
  "POST /generate/:assetId/vary": { needs: "edit", body: {} },
  "POST /generate/:assetId/transcript": { needs: "edit", body: {} },
  "POST /generate/:assetId/transcript/estimate": { needs: "read", body: {} },
  // Trying again uses the money of whoever made the file, here the owner.
  "POST /generate/:assetId/retry": { needs: "own" },
  // The file is the owner's. An editor deletes their own.
  "DELETE /assets/:id": { needs: "own" },
  "POST /projects/:id/invites": { needs: "own", body: { email: "x@example.com", role: "viewer" } },
  "DELETE /projects/:id/invites/:inviteId": { needs: "own" },
  "PATCH /projects/:id/people/:userId": { needs: "own", body: { role: "editor" } },
  "DELETE /projects/:id/people/:userId": { needs: "own" },
  "POST /projects/:id/restore": { needs: "own" },
  "DELETE /projects/:id": { needs: "own" },
  "POST /assets": {
    needs: "edit",
    body: { name: "a.mp4", mime: "video/mp4", sizeBytes: 10, projectId: "PROJECT" },
  },
  "POST /assets/from-link": {
    needs: "edit",
    body: { url: "https://youtu.be/aqz-KE-bpKQ", projectId: "PROJECT" },
  },
  "POST /sounds/:id": { needs: "edit", body: { projectId: "PROJECT" } },
  "POST /stock": {
    needs: "edit",
    // Needs a key, so nothing is asked on the internet.
    body: { source: "pexels", kind: "image", id: "x", projectId: "PROJECT" },
  },
  "POST /generate": {
    needs: "edit",
    body: { kind: "image", prompt: "A cat", projectId: "PROJECT" },
  },
  "POST /chats": { needs: "edit", body: { projectId: "PROJECT" } },
  "POST /runs": { needs: "edit", body: { projectId: "PROJECT", brief: "A film about tea" } },
  "POST /runs/estimate": {
    needs: "read",
    body: { projectId: "PROJECT", brief: "A film about tea" },
  },
  "POST /smart/:name": { needs: "edit", body: { projectId: "PROJECT" } },
  "POST /smart/highlights": { needs: "edit", body: { assetId: "ASSET" } },
  "POST /smart/highlights/estimate": { needs: "read", body: { assetId: "ASSET" } },
  "POST /smart/clips": { needs: "edit", body: { assetId: "ASSET" } },
  "POST /smart/clips/estimate": { needs: "read", body: { assetId: "ASSET" } },
  "POST /smart/publish": {
    needs: "edit",
    body: { projectId: "PROJECT", model: "anthropic/claude-haiku-5-5" },
  },
  "POST /smart/publish/estimate": {
    needs: "read",
    body: { projectId: "PROJECT", model: "anthropic/claude-haiku-5-5" },
  },
  "POST /live/jobs": { needs: "read", body: { projectId: "PROJECT" } },
  "POST /styles/:id/apply": { needs: "edit", body: { projectId: "PROJECT" } },
  "POST /shares": { needs: "own", body: { assetId: "ASSET", title: "Film" } },
  "DELETE /shares/:id": { needs: "own" },
  "GET /series/:id": { needs: "read" },
  "PATCH /series/:id": { needs: "edit", body: { name: "Tides" } },
  "POST /series/:id/episodes": { needs: "edit", body: {} },
  "POST /series/:id/episodes/:episodeId/move": {
    needs: "edit",
    body: { season: 1, before: null },
  },
  "DELETE /series/:id": { needs: "own" },
  "POST /series/:id/restore": { needs: "own" },
};
// A chat or a run is for whoever started it, and works only while they may edit. See the test below.
const OWN_WORK: Record<string, unknown> = {
  "POST /chats/:id/messages": { text: "Shorter" },
  "POST /chats/:id/messages/:messageId/retry": {},
  "POST /chats/:id/messages/:messageId/proposal": { accept: true },
  // Agreeing to a price spends money, so it needs the right too.
  "POST /chats/:id/messages/:messageId/offer": { accept: true, partId: "x", upToUsd: 1 },
  "POST /runs/:id/scenes": { scenes: [{ id: "s1", note: "Brighter" }] },
  "POST /runs/:id/resume": {},
  "POST /runs/:id/redo": { tasks: ["a"] },
};
/** They change nothing in a project that others work on. */
const PERSONAL = [
  /^\w+ \/(account|api-keys|providers|connections|webhooks|imports|setup|auth|invites|usage)\b/,
  /^POST \/projects(\/import)?$/,
  // Prices, and stopping or deleting one's own work.
  "POST /generate/estimate",
  "DELETE /chats/:id",
  "POST /chats/:id/messages/:messageId/stop",
  "POST /runs/:id/cancel",
  "POST /jobs/:id/cancel",
  // Asks for the right again when the work is put in line.
  "POST /jobs/:id/retry",
  // Takes a whole plan, and looks at the right first.
  "PUT /runs/:id/plan",
  // Makes projects of one's own from a file that one can see.
  "POST /smart/highlights/projects",
  // One's own styles, also a copy of a shared one.
  "POST /shares/:id/copy",
  /^\w+ \/styles(?!\/:id\/apply)/,
];

test("every route about a project gives each role what it may do, and outsiders nothing", async () => {
  const known = server.app.routes
    .filter(
      ({ method, path }) => method !== "ALL" && path.startsWith("/api/") && !path.includes("*"),
    )
    .map(({ method, path }) => ({ name: `${method} ${path.slice(4)}`, method, path }));
  const missing = known.filter(
    ({ name, method, path }) =>
      (method !== "GET" || /^\/api\/(projects\/:id|assets\/:id|generate\/:assetId)/.test(path)) &&
      !(name in ROUTES || name in OWN_WORK) &&
      !PERSONAL.some((one) => (typeof one === "string" ? one === name : one.test(name))),
  );
  expect(missing.map(({ name }) => name)).toEqual([]);
  const names = known.map(({ name }) => name);
  expect(names).toEqual(expect.arrayContaining([...Object.keys(ROUTES), ...Object.keys(OWN_WORK)]));

  const { assets, storage, projects } = server.services;
  const words = { language: "en", words: [{ text: "Hi", startMs: 0, endMs: 300 }] };
  const generation = {
    ...{ tryId: "t", usageId: "u", sent: null, paidBy: "platform", costUsd: 0 },
    context: { purpose: "image" },
    request: { kind: "image", prompt: "A cat", model: "none", params: {}, referenceAssetIds: [] },
  };
  const file = { files: { original: "assets/x/original" }, transcript: words, generation };
  await storage.putFile("assets/x/original", new URL(import.meta.url).pathname, "video/mp4");

  const { db } = server.services.database;
  const bo = await server.signUp("bo");
  /** Could edit, until a moment ago. */
  const rex = await server.signUp("rex");
  const styles = new Map<Person, string>();
  for (const person of [ana, ed, vic, eve, rex]) {
    styles.set(person, (await person("POST", "/api/styles", { name: "Mine" })).body.id);
  }
  const setUp = async (name: string) => {
    const id = await sharedProject();
    await db.insert(projectMembers).values([
      { projectId: id, userId: bo.userId, role: "viewer" },
      { projectId: id, userId: rex.userId, role: "editor" },
    ]);
    const asset = await makeAsset(ana, id, file as never);
    await place(ana, id, asset);
    const parts = assets.partsPath(asset.id);
    await mkdir(parts, { recursive: true });
    await writeFile(joinPath(parts, "parts.m3u8"), "#EXTM3U");
    const { id: version } = await projects.saveVersion(id, ana.userId, "Mine");
    await invite(id, "someone@example.com");
    const [pending] = await db
      .select()
      .from(projectInvites)
      .where(eq(projectInvites.projectId, id));
    const words = { atMs: 0, text: "Louder" };
    const comment = await ana("POST", `/api/projects/${id}/comments`, words);
    let share = "";
    if (name === "DELETE /shares/:id") {
      share = (await ana("POST", "/api/shares", { assetId: asset.id, title: "Film" })).body.id;
    }
    const film = name.includes("/films/") ? await filmOf(id, asset.id) : { id: "", hash: "" };
    let [series, episode] = ["", ""];
    if (name.includes(" /series/")) {
      series = (await ana("POST", `/api/projects/${id}/series`, { name: "Trips" })).body.id;
      episode = (await ana("POST", `/api/series/${series}/episodes`, {})).body.id;
    }
    expect((await remove(id, rex)).status).toBe(200);
    const [method, route] = name.split(" ") as [string, string];
    const path = route
      .replace("/shares/:id", `/shares/${share}`)
      .replace(":filmId", film.id)
      .replace(":shotId", "one")
      .replace("/series/:id", `/series/${series}`)
      .replace(":episodeId", episode)
      .replace("/sounds/:id", `/sounds/${SOUNDS[0]!.id}`)
      .replace("/smart/:name", "/smart/reframe")
      .replace(":name", "parts.m3u8")
      .replace(":versionId", version)
      .replace(":commentId", comment.body.id)
      .replace(":inviteId", pending!.id)
      .replace(":userId", bo.userId)
      .replace(":format", "srt")
      .replace(":file", route.startsWith("/assets") ? "original" : "project.json")
      .replace("/assets/:id", `/assets/${asset.id}`)
      .replace(":assetId", asset.id)
      .replace(":id", id)
      .replace(/changes$/, "changes?after=0")
      .replace(/upload$/, "upload?offset=0");
    const { body: wish } = ROUTES[name]!;
    const sent =
      wish instanceof Uint8Array || !wish
        ? wish
        : JSON.parse(
            JSON.stringify(wish)
              .replace("PROJECT", id)
              .replace("ASSET", asset.id)
              .replace("HASH", film.hash),
          );
    return async (person: Person) => {
      const at = path.replace(`/styles/${id}`, `/styles/${styles.get(person)}`);
      const { status, body } = await person(method, `/api${at}`, sent);
      return { status, code: body?.error?.code as string | undefined };
    };
  };
  const people = [
    [vic, "read"],
    [ed, "edit"],
    [ana, "own"],
  ] as const;
  const rank = { read: 0, edit: 1, own: 2 };
  const check = async ([name, { needs }]: [string, (typeof ROUTES)[string]]) => {
    forgetInvites();
    let ask = await setUp(name);
    // The list of jobs holds only one's own, so an outsider sees an empty one.
    const outside = name === "GET /projects/:id/jobs" ? 200 : 404;
    expect([name, (await ask(eve)).status]).toEqual([name, outside]);
    expect([name, "removed", (await ask(rex)).status]).toEqual([name, "removed", outside]);
    for (const [person, right] of people) {
      // The editor has just done it, and some things can be done only once.
      if (right === "own" && needs === "edit") ask = await setUp(name);
      const { status, code } = await ask(person);
      // The bin says "not found" to all but the owner. A wish that makes no sense is still allowed.
      const isRefused = status === 403 || code === "not_found";
      expect([name, right, isRefused, code]).toEqual([
        name,
        right,
        rank[right] < rank[needs],
        code,
      ]);
    }
  };
  const left = Object.entries(ROUTES);
  const work = async () => {
    for (let next = left.pop(); next; next = left.pop()) await check(next);
  };
  await Promise.all([work(), work(), work(), work()]);
}, 120_000);

test("one's own chat and run stop working with the right to edit, and with the removal", async () => {
  const id = await sharedProject();
  const { runs, database } = server.services;
  const chat = (await ed("POST", "/api/chats", { projectId: id })).body.id;
  const [message] = await database.db
    .insert(chatMessages)
    .values({ id: newId("msg"), chatId: chat, role: "assistant", status: "done" } as never)
    .returning();
  const run = await runs.create({
    ...{ ownerId: ed.userId, projectId: id, input: {}, budgetUsd: 1, maxParallel: 1 },
    tasks: [{ key: "a", kind: "nobody", title: "A" }],
  });
  const ask = async () => {
    const answers: Record<string, number> = {};
    for (const [name, body] of Object.entries(OWN_WORK)) {
      const path = name
        .replace("POST ", "/api")
        .replace("/chats/:id", `/chats/${chat}`)
        .replace("/runs/:id", `/runs/${run.id}`)
        .replace(":messageId", message!.id);
      answers[name] = (await ed("POST", path, body)).status;
    }
    return answers;
  };
  const all = (status: number) =>
    Object.fromEntries(Object.keys(OWN_WORK).map((name) => [name, status]));
  await ana("PATCH", `/api/projects/${id}/people/${ed.userId}`, { role: "viewer" });
  expect(await ask()).toEqual(all(403));
  const savePlan = () => server.services.studio.savePlan(run.id, ed.userId, {} as never);
  await expect(savePlan()).rejects.toThrow("You can only view this");
  await remove(id, ed);
  expect(await ask()).toEqual(all(404));
  await expect(savePlan()).rejects.toThrow("not found");
});

test("an editor deletes their own comments, the owner any, and a viewer only reads", async () => {
  const id = await sharedProject();
  const path = `/api/projects/${id}/comments`;
  const write = async (person: Person) =>
    (await person("POST", path, { atMs: 0, text: "Louder" })).body.id as string;
  const [hers, his, another] = [await write(ana), await write(ed), await write(ed)];
  const may = async (person: Person) =>
    Object.fromEntries(
      (await person("GET", path)).body.map((c: { id: string; mayDelete: boolean }) => [
        c.id,
        c.mayDelete,
      ]),
    );
  expect(await may(ana)).toEqual({ [hers]: true, [his]: true, [another]: true });
  expect(await may(ed)).toEqual({ [hers]: false, [his]: true, [another]: true });
  expect(await may(vic)).toEqual({ [hers]: false, [his]: false, [another]: false });
  const page = await listen(vic, id);
  const refused = await ed("DELETE", `${path}/${hers}`);
  expect([refused.status, refused.body.error.code]).toEqual([403, "not_yours"]);
  expect((await ed("DELETE", `${path}/${his}`)).status).toBe(200);
  expect((await ana("DELETE", `${path}/${another}`)).status).toBe(200);
  expect(Object.keys(await may(ana))).toEqual([hers]);
  await until(async () => page.text().includes("event: comments"));
  await page.stop();
});

test("an invitation works once, only for its address, and its secret is not stored", async () => {
  const id = await newProject("Wedding");
  const { db } = server.services.database;
  const email = await emailOf(ed);
  const old = await invite(id, email.toUpperCase(), "viewer");
  const token = await invite(id, email, "editor");
  const rows = await db.select().from(projectInvites).where(eq(projectInvites.projectId, id));
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(token);
  expect((await ed("POST", "/api/invites/look", { token: old })).status).toBe(404);
  expect((await ed("POST", "/api/invites/look", { token })).body).toEqual({
    ...{ projectName: "Wedding", ownerName: "ana", email, role: "editor", isForYou: true },
  });
  expect((await eve("POST", "/api/invites/look", { token })).body.isForYou).toBe(false);
  const wrong = await eve("POST", "/api/invites/accept", { token });
  expect([wrong.status, wrong.body.error.code]).toEqual([403, "other_address"]);
  expect((await server.anonymous("POST", "/api/invites/accept", { token })).status).toBe(401);
  expect((await eve("GET", `/api/projects/${id}`)).status).toBe(404);

  expect((await ed("POST", "/api/invites/accept", { token })).status).toBe(200);
  expect((await ed("POST", "/api/invites/accept", { token })).status).toBe(404);
  const mine = (await ed("GET", "/api/projects")).body.find((p: { id: string }) => p.id === id);
  expect(mine).toMatchObject({ name: "Wedding", role: "editor" });
  const again = await ana("POST", `/api/projects/${id}/invites`, { email, role: "viewer" });
  expect([again.status, again.body.error.code]).toEqual([409, "already_here"]);

  const late = await invite(id, await emailOf(vic), "viewer");
  await db.update(projectInvites).set({ expiresAt: new Date(Date.now() - 1000) });
  expect((await vic("POST", "/api/invites/accept", { token: late })).status).toBe(404);
});

test("no key can see or let in people, and a password reset ends open invitations", async () => {
  const id = await newProject();
  const { key } = (
    await ana("POST", "/api/api-keys", {
      name: "k",
      scopes: ["read", "edit", "generate", "export"],
    })
  ).body;
  const asKey = (method: string, path: string, body?: unknown) =>
    server.app.request(path, {
      method,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  const email = "x@example.com";
  expect((await asKey("GET", `/api/projects/${id}/people`)).status).toBe(403);
  const made = await asKey("POST", `/api/projects/${id}/invites`, { email, role: "editor" });
  expect(made.status).toBe(403);
  const token = await invite(id, await emailOf(eve));
  await server.services.people.dropInvites(ana.userId);
  expect((await eve("POST", "/api/invites/accept", { token })).status).toBe(404);
});

test("members read the files of a project, but knowing an id opens nothing", async () => {
  const id = await sharedProject();
  const { assets } = server.services;
  // From elsewhere in the library, added before and after the others came.
  const secret = await makeAsset(ana, null, { name: "secret.mp4" });
  const later = await makeAsset(ana, null);
  expect((await ed("GET", `/api/assets/${later.id}`)).status).toBe(404);
  await place(ana, id, later);
  for (const person of [ed, vic]) {
    expect((await person("GET", `/api/assets/${later.id}`)).status).toBe(200);
    const list = (await person("GET", `/api/assets?projectId=${id}`)).body;
    expect(list.map((a: { id: string }) => a.id)).toContain(later.id);
    expect((await person("GET", "/api/assets")).body).not.toContainEqual(
      expect.objectContaining({ id: later.id }),
    );
  }
  // It is the owner's file, so an editor uses it and does not change or delete it.
  expect((await ed("DELETE", `/api/assets/${later.id}`)).status).toBe(403);

  for (const wrong of [secret, { ...secret, id: "ast_nobody" }]) {
    const { status, body } = await place(ed, id, wrong);
    expect([status, body.error.code]).toEqual([422, "wrong_file"]);
    await expect(placeInside(ed, id, wrong)).rejects.toMatchObject({ code: "not_shared" });
  }
  expect((await ed("GET", `/api/assets/${secret.id}`)).status).toBe(404);
  const zip = await ed("GET", `/api/projects/${id}/package/project.json`);
  expect(Object.keys(zip.body.media)).not.toContain(secret.id);

  // What Ed adds of his own is there for everyone, also after he has left and deleted it.
  const own = await makeAsset(ed, null);
  await place(ed, id, own);
  expect((await vic("GET", `/api/assets/${own.id}`)).status).toBe(200);
  await remove(id, ed);
  await ed("DELETE", `/api/assets/${own.id}`);
  const old = new Date(Date.now() - 30 * 24 * 3600_000);
  await server.services.database.db
    .update(assetTable)
    .set({ deletedAt: old })
    .where(eq(assetTable.id, own.id));
  await assets.purge();
  expect((await assets.getMany([own.id], vic.userId)).length).toBe(1);
});

test("the clean-up keeps a removed file that a project of somebody else still uses", async () => {
  const { assets, projects, database } = server.services;
  const { db } = database;
  const old = new Date(Date.now() - 30 * 24 * 3600_000);
  const mine = async (person: Person) =>
    (await person("POST", "/api/projects", { name: "Mine" })).body.id as string;
  const placed = async (person: Person, id: string, asset: Awaited<ReturnType<typeof makeAsset>>) =>
    expect((await place(person, id, asset)).status).toBe(200);
  const shared = await sharedProject();

  const toShared = await makeAsset(ed, null);
  await placed(ed, shared, toShared);
  const inVersion = await makeAsset(ed, null);
  await placed(ed, shared, inVersion);
  await projects.saveVersion(shared, ana.userId, "With it");
  await ed("POST", `/api/projects/${shared}/undo`, {});
  expect((await projects.get(shared, ana.userId)).doc.assets).not.toHaveProperty(inVersion.id);
  // Taken from there into private projects: by the owner, by a member, and by one it was lent to.
  const byOwner = await makeAsset(ed, shared);
  await placed(ana, await mine(ana), byOwner);
  const byMember = await makeAsset(ana, shared);
  await placed(vic, await mine(vic), byMember);
  const lent = await makeAsset(ana, null);
  await placed(ana, shared, lent);
  await placed(ed, await mine(ed), lent);
  await ana("POST", `/api/projects/${shared}/undo`, {});
  // A cleaned copy of a voice, which nobody removed, and which only an undo can bring back.
  const how = { how: "clean-voice-1" };
  const copy = await makeAsset(ed, null, { source: "edited", generation: how } as never);
  await placed(ed, shared, copy);
  await ed("POST", `/api/projects/${shared}/undo`, {});
  const unused = await makeAsset(ed, shared);

  const kept = [toShared, inVersion, byOwner, byMember, lent];
  const ids = [...kept, unused].map(({ id }) => id);
  await db.update(assetTable).set({ deletedAt: old }).where(inArray(assetTable.id, ids));
  await db.update(assetTable).set({ createdAt: old }).where(eq(assetTable.id, copy.id));
  await assets.removeUnusedCopies();
  await assets.purge();
  const left = await db
    .select({ id: assetTable.id, deletedAt: assetTable.deletedAt })
    .from(assetTable)
    .where(inArray(assetTable.id, [...ids, copy.id]));
  expect(left.map(({ id }) => id).sort()).toEqual([...kept, copy].map(({ id }) => id).sort());
  expect(left.find(({ id }) => id === copy.id)!.deletedAt).toBeNull();
});

test("a file that a member named without having it is never shared by its owner later", async () => {
  const { db } = server.services.database;
  const { projects } = server.services;
  const secret = await makeAsset(ana, null, { name: "secret.mp4" });
  const hidden = async (person: Person) =>
    expect((await person("GET", `/api/assets/${secret.id}`)).status).toBe(404);

  // Ed tries, saves a version, and takes it out. Then somebody joins, and Ana restores that version.
  const id = await sharedProject();
  await expect(placeInside(ed, id, secret)).rejects.toMatchObject({ code: "not_shared" });
  const { id: version } = await projects.saveVersion(id, ed.userId, "Trap");
  await join(id, await server.signUp("cy"), "viewer");
  await ana("POST", `/api/projects/${id}/versions/${version}/restore`, {});
  await hidden(ed);

  // The same in a project of his own, to which he invites her.
  const own = (await ed("POST", "/api/projects", { name: "Mine" })).body.id;
  await placeInside(ed, own, secret);
  const trap = await projects.saveVersion(own, ed.userId, "Trap");
  await ed("POST", `/api/projects/${own}/undo`, {});
  await db.insert(projectMembers).values({ projectId: own, userId: ana.userId, role: "editor" });
  const restored = await ana("POST", `/api/projects/${own}/versions/${trap.id}/restore`, {});
  expect(restored.status).toBe(200);
  await hidden(ed);
});

test("a member takes out a file that is not theirs, and undo brings it back", async () => {
  const id = await sharedProject();
  const file = await makeAsset(ana, null);
  await place(ana, id, file);
  const { doc } = (await ed("GET", `/api/projects/${id}`)).body;
  const without = {
    ...doc,
    assets: {},
    tracks: doc.tracks.map((t: object) => ({ ...t, clips: [] })),
  };
  const commit = { label: "Clear", ops: [{ type: "doc.restore", doc: without }] };
  expect((await ed("POST", `/api/projects/${id}/commits`, commit)).status).toBe(200);
  expect((await ed("POST", `/api/projects/${id}/undo`, {})).status).toBe(200);
  expect((await vic("GET", `/api/assets/${file.id}`)).status).toBe(200);
});

test("files that were there before the project was shared can be read, also after undo", async () => {
  const id = await newProject();
  const [used, undone] = [await makeAsset(ana, null), await makeAsset(ana, null)];
  await place(ana, id, used);
  await place(ana, id, undone);
  await ana("POST", `/api/projects/${id}/undo`, {});
  await join(id, ed, "editor");
  for (const { id: asset } of [used, undone]) {
    expect((await ed("GET", `/api/assets/${asset}`)).status).toBe(200);
  }
});

test("a file borrowed from one project cannot be passed on through another", async () => {
  const id = await sharedProject();
  const uploaded = await makeAsset(ed, id);
  const theirs = await makeAsset(ana, id);
  // Ed's own project, which he shares with Eve.
  const own = (await ed("POST", "/api/projects", { name: "Mine" })).body.id;
  const { body } = await ed("POST", `/api/projects/${own}/invites`, {
    ...{ email: await emailOf(eve), role: "viewer" },
  });
  await eve("POST", "/api/invites/accept", { token: body.link.split("#")[1] });
  for (const asset of [uploaded, theirs]) {
    expect((await place(ed, own, asset)).status).toBe(200);
    expect((await ed("GET", `/api/assets/${asset.id}`)).status).toBe(200);
    expect((await eve("GET", `/api/assets/${asset.id}`)).status).toBe(404);
  }
  await remove(id, ed);
  // His own upload goes on working in his own project. It is Ana's file now.
  expect((await ed("GET", `/api/assets/${uploaded.id}`)).status).toBe(200);
  expect((await ed("DELETE", `/api/assets/${uploaded.id}`)).status).toBe(403);
  expect((await ed("GET", `/api/assets/${theirs.id}`)).status).toBe(404);
});

test("chats, jobs, and runs stay with whoever started them", async () => {
  const id = await sharedProject();
  const { jobs, runs } = server.services;
  const chat = (await ed("POST", "/api/chats", { projectId: id })).body.id;
  const own = { ownerId: ed.userId, projectId: id };
  const job = await jobs.enqueue({ type: "nobody", ...own, payload: {} });
  const run = await runs.create({
    ...{ ...own, input: {}, budgetUsd: 1, maxParallel: 1 },
    tasks: [{ key: "a", kind: "a", title: "A" }],
  });
  for (const path of [`chats/${chat}`, `jobs/${job.id}`, `runs/${run.id}`]) {
    expect([path, (await ed("GET", `/api/${path}`)).status]).toEqual([path, 200]);
    for (const other of [ana, vic, eve])
      expect([path, (await other("GET", `/api/${path}`)).status]).toEqual([path, 404]);
  }
  for (const list of [`chats?projectId=${id}`, `runs?projectId=${id}`, `projects/${id}/jobs`]) {
    expect((await ana("GET", `/api/${list}`)).body).toEqual([]);
  }
  // Whoever only looks cannot start any of them.
  const viewer = { ownerId: vic.userId, projectId: id };
  expect((await vic("POST", "/api/chats", { projectId: id })).status).toBe(403);
  await expect(jobs.enqueue({ type: "nobody", ...viewer, payload: {} })).rejects.toThrow(
    "only view",
  );
  const more = { input: {}, budgetUsd: 1, maxParallel: 1, tasks: [] };
  await expect(runs.create({ ...viewer, ...more })).rejects.toThrow("only view");
  await remove(id, ed);
});

test("others see edits as they happen, and no chats or jobs, also after a reconnect", async () => {
  const id = await sharedProject();
  const last = await server.services.events.latestId();
  const pages = await Promise.all([ana, vic].map((person) => listen(person, id)));
  await makeAsset(ed, id);
  await server.services.jobs.enqueue({
    ...{ type: "nobody", ownerId: ed.userId, projectId: id, payload: {} },
  });
  await server.services.events.live({
    ...{ ownerId: ed.userId, projectId: id, type: "chat.typing", data: { text: "hush" } },
  });
  await ed("PATCH", `/api/projects/${id}`, { name: "Renamed" });
  pages.push(await listen(vic, id, last));
  for (const page of pages) {
    await until(async () => page.text().includes("event: project.renamed"));
    expect(page.text()).toContain("event: asset");
    expect(page.text()).not.toMatch(/event: (job|chat)/);
    await page.stop();
  }
  expect((await listen(eve, id)).status).toBe(404);
});

test("removing a person ends pages, live updates, keys, and work at once", async () => {
  const id = await sharedProject();
  const { jobs, runs, database } = server.services;
  const { db } = database;
  const makeKey = async (projectId?: string) =>
    (await ed("POST", "/api/api-keys", { name: "k", scopes: ["read", "edit"], projectId })).body
      .key as string;
  const keys = [await makeKey(), await makeKey(id)];
  const withKey = async (key: string) =>
    (
      await server.app.request(`/api/projects/${id}`, {
        headers: { authorization: `Bearer ${key}` },
      })
    ).status;
  expect(await Promise.all(keys.map(withKey))).toEqual([200, 200]);
  const upload = await makeAsset(ed, id);
  const own = { ownerId: ed.userId, projectId: id };

  let started = 0;
  const reasons: unknown[] = [];
  const wait = (signal: AbortSignal) =>
    new Promise<undefined>((_, reject) => {
      started++;
      signal.addEventListener("abort", () => {
        reasons.push(signal.reason);
        reject(signal.reason);
      });
    });
  jobs.handle("waits.forever", ({ signal }) => wait(signal), { waits: true });
  runs.handle("forever", ({ signal }) => wait(signal));
  await jobs.start(1);
  const running = await jobs.enqueue({ type: "waits.forever", ...own, payload: {} });
  const waiting = await jobs.enqueue({ type: "nobody", ...own, payload: {} });
  const run = await runs.create({
    ...{ ...own, input: {}, budgetUsd: 1, maxParallel: 1 },
    tasks: [
      { key: "a", kind: "forever", title: "A" },
      { key: "b", kind: "forever", title: "B", needs: ["a"] },
    ],
  });
  await until(async () => started === 2);
  const page = await listen(ed, id);
  const other = await listen(vic, id);

  const before = Date.now();
  expect((await remove(id, ed)).status).toBe(200);
  await until(async () => page.isOver());
  expect(page.text()).toContain("event: project.access");
  await until(async () => reasons.length === 2);
  // Sooner than the regular look at who may still be here, which is every 15 seconds.
  expect(Date.now() - before).toBeLessThan(12_000);
  expect(reasons).toEqual(["cancelled", "cancelled"]);
  await until(async () => {
    const [one] = await db.select().from(jobTable).where(eq(jobTable.id, running.id));
    return one!.status === "cancelled";
  });
  const [queued] = await db.select().from(jobTable).where(eq(jobTable.id, waiting.id));
  expect(queued!.cancelRequested).toBe(true);
  const [stopped] = await db.select().from(runTable).where(eq(runTable.id, run.id));
  expect(stopped!.status).toBe("cancelled");

  await ana("PATCH", `/api/projects/${id}`, { name: "Without Ed" });
  await until(async () => other.text().includes("Without Ed"));
  expect(page.text()).not.toContain("Without Ed");
  expect(other.isOver()).toBe(false);
  await other.stop();

  expect(await Promise.all(keys.map(withKey))).toEqual([404, 404]);
  for (const path of [
    `projects/${id}`,
    `events?projectId=${id}`,
    `assets?projectId=${id}`,
    `assets/${upload.id}`,
    `jobs/${running.id}`,
    `runs/${run.id}`,
    `runs?projectId=${id}`,
    `projects/${id}/people`,
  ]) {
    const { status, body } = await ed("GET", `/api/${path}`);
    expect([path, status === 404 || (Array.isArray(body) && !body.length)]).toEqual([path, true]);
  }
  expect((await ed("GET", "/api/projects")).body).not.toContainEqual(
    expect.objectContaining({ id }),
  );
  await expect(jobs.enqueue({ type: "nobody", ...own, payload: {} })).rejects.toThrow("not found");
  expect((await ed("POST", `/api/jobs/${running.id}/retry`)).status).toBe(404);
  // What they added stays, with the owner of the project.
  expect((await server.services.assets.get(upload.id, ana.userId)).ownerId).toBe(ana.userId);
});

test("an editor who may only look from now on keeps the page, and loses the work", async () => {
  const id = await sharedProject();
  const { jobs, database } = server.services;
  const job = await jobs.enqueue({
    ...{ type: "nobody", ownerId: ed.userId, projectId: id, payload: {} },
  });
  const page = await listen(ed, id);
  const path = `/api/projects/${id}/people/${ed.userId}`;
  expect((await ed("PATCH", path, { role: "viewer" })).status).toBe(403);
  expect((await ana("PATCH", path, { role: "viewer" })).status).toBe(200);
  await until(async () => page.text().includes("event: project.access"));
  const [row] = await database.db.select().from(jobTable).where(eq(jobTable.id, job.id));
  expect(row!.cancelRequested).toBe(true);
  expect((await ed("PATCH", `/api/projects/${id}`, { name: "x" })).status).toBe(403);
  await ana("PATCH", `/api/projects/${id}`, { name: "Still here" });
  await until(async () => page.text().includes("Still here"));
  await page.stop();
});

test("people can leave, the owner cannot, and members cannot remove each other", async () => {
  const id = await sharedProject();
  const path = (person: Person) => `/api/projects/${id}/people/${person.userId}`;
  expect((await ed("DELETE", path(vic))).status).toBe(403);
  expect((await ana("DELETE", path(ana))).status).toBe(404);
  expect((await vic("DELETE", path(vic))).status).toBe(200);
  expect((await vic("GET", `/api/projects/${id}`)).status).toBe(404);
  const { people, invites } = (await ed("GET", `/api/projects/${id}/people`)).body;
  expect(people.map((p: { role: string }) => p.role)).toEqual(["owner", "editor"]);
  expect(invites).toEqual([]);
});

test("a project in the bin is gone for everyone but its owner, and comes back for all", async () => {
  const id = await sharedProject();
  const asset = await makeAsset(ana, id);
  const page = await listen(ed, id);
  await ana("DELETE", `/api/projects/${id}`);
  await until(async () => page.isOver());
  expect((await ed("GET", `/api/assets/${asset.id}`)).status).toBe(404);
  expect((await ed("GET", "/api/projects/removed")).body).toEqual([]);
  expect((await ed("POST", `/api/projects/${id}/restore`)).status).toBe(404);
  await ana("POST", `/api/projects/${id}/restore`);
  expect((await ed("GET", `/api/assets/${asset.id}`)).status).toBe(200);
});

test("a request that is held open cannot act after the removal", async () => {
  const id = await sharedProject();
  const { db } = server.services.database;
  const { userId } = ed;
  let removed: Promise<unknown> | undefined;
  let isRemoved = false;
  await db.transaction(async (tx) => {
    expect(await requireRight(tx, userId, id, "edit")).toBe("editor");
    // Only real Postgres has a second connection that can wait.
    if (!process.env.TEST_DATABASE_URL) return;
    removed = remove(id, ed).then(() => {
      isRemoved = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(isRemoved).toBe(false);
  });
  await (removed ?? remove(id, ed));
  await expect(requireRight(db, userId, id, "read")).rejects.toThrow("not found");
  const mine = and(eq(projectMembers.projectId, id), eq(projectMembers.userId, userId));
  expect(await db.$count(projectMembers, mine)).toBe(0);
});

test("whoever starts paid work pays, with their own key", async () => {
  const id = await sharedProject();
  const { services } = server;
  const { db } = services.database;
  await saveKey(services, ana.userId, "fal", "key-of-ana");
  // For the look at the words, which comes before each try.
  services.config.ANTHROPIC_API_KEY = "test-key";
  onTestFinished(() => {
    services.config.ANTHROPIC_API_KEY = undefined;
  });
  const used: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const checked = findsNobody(String(url), init);
    if (checked) return checked;
    used.push(new Headers(init.headers).get("authorization") ?? "");
    return Response.json({ detail: "No." }, { status: 422 });
  });
  const wish = { kind: "image", prompt: "A cat", projectId: id };
  const refused = await ed("POST", "/api/generate", wish);
  // The owner's key is there, and no use to Ed.
  expect([refused.status, refused.body.error.code]).toEqual([422, "no_key"]);

  await saveKey(services, ed.userId, "fal", "key-of-ed");
  const { body } = await ed("POST", "/api/generate", wish);
  await until(async () => (await services.assets.forCleanUp(body.id))?.status === "failed");
  expect(used.length).toBeGreaterThan(0);
  expect(used.every((key) => key.includes("key-of-ed"))).toBe(true);
  const rows = await db.select().from(usage).where(eq(usage.projectId, id));
  expect(rows.every((row) => row.ownerId === ed.userId)).toBe(true);

  // Trying it again would be on Ed's bill.
  const again = await ana("POST", `/api/generate/${body.id}/retry`);
  expect([again.status, again.body.error.code]).toEqual([403, "not_yours"]);
  used.length = 0;
  const varied = await ana("POST", `/api/generate/${body.id}/vary`, {});
  expect(varied.status).toBe(201);
  await until(async () => (await services.assets.forCleanUp(varied.body.id))?.status === "failed");
  expect(used.every((key) => key.includes("key-of-ana"))).toBe(true);

  // A picture that came from a project which is gone by now, with the account of its maker.
  const gone = sql`'"prj_gone"'::jsonb`;
  const { generation } = assetTable;
  await db
    .update(assetTable)
    .set({
      generation: sql`jsonb_set(jsonb_set(${generation}, '{context,projectId}', ${gone}), '{request,projectId}', ${gone})`,
    })
    .where(eq(assetTable.id, varied.body.id));
  const made = await ana("POST", `/api/generate/${varied.body.id}/vary`, {});
  expect([made.status, made.body.projectId]).toEqual([201, id]);
  const tried = await ana("POST", `/api/generate/${varied.body.id}/retry`);
  expect([tried.status, tried.body.error]).toEqual([200, null]);
  for (const one of [made, tried])
    await until(async () => (await services.assets.forCleanUp(one.body.id))?.status === "failed");

  // Ed leaves, his file goes to Ana, and he is let in again: his old job may not use her key.
  const [job] = await db
    .select()
    .from(jobTable)
    .where(and(eq(jobTable.type, "generate"), eq(jobTable.ownerId, ed.userId)));
  await remove(id, ed);
  await join(id, ed, "editor");
  used.length = 0;
  await ed("POST", `/api/jobs/${job!.id}/retry`);
  const ended = await until(async () => {
    const now = await services.jobs.get(job!.id, ed.userId);
    return now.finishedAt && now;
  });
  expect(ended.error).toBe("This file has a new owner.");
  expect(used).toEqual([]);
});

test("undo and redo take back one's own edits, and leave those of others", async () => {
  const id = await sharedProject();
  const [first, second] = [await makeAsset(ana, id), await makeAsset(ed, id)];
  await place(ana, id, first);
  await place(ed, id, second);
  const clips = async () => {
    const { doc } = (await ana("GET", `/api/projects/${id}`)).body;
    return doc.tracks.flatMap((track: { clips: { assetId: string }[] }) =>
      track.clips.map((clip) => clip.assetId),
    );
  };
  const step = (person: Person, kind: "undo" | "redo") =>
    person("POST", `/api/projects/${id}/${kind}`, {});
  const mine = async (person: Person) =>
    (await person("GET", `/api/projects/${id}/history`)).body.map((r: { mine: boolean }) => r.mine);
  expect(await mine(ana)).toEqual([false, true]);
  expect(await mine(vic)).toEqual([false, false]);
  const { body: history } = await vic("GET", `/api/projects/${id}/history`);
  expect(history.map((r: { person: string }) => r.person)).toEqual(["ed", "ana"]);
  const { projects } = server.services;
  expect(await projects.undoable(id, ana.userId)).toEqual([1]);
  expect(await projects.undoable(id, ed.userId)).toEqual([2]);

  expect((await step(ana, "undo")).status).toBe(200);
  expect(await clips()).toEqual([second.id]);
  expect((await step(ana, "undo")).body.error.code).toBe("nothing_to_undo");
  expect((await step(ed, "redo")).body.error.code).toBe("nothing_to_redo");
  expect((await step(ed, "undo")).status).toBe(200);
  expect(await clips()).toEqual([]);
  // What Ed did in between does not end Ana's chance to redo.
  expect((await step(ana, "redo")).status).toBe(200);
  expect(await clips()).toEqual([first.id]);
  expect((await step(ed, "redo")).status).toBe(200);
  expect((await clips()).sort()).toEqual([first.id, second.id].sort());

  // Chosen from the history, another person's edit can go too.
  await projects.undo(id, ana.userId, { revision: 2 });
  expect(await clips()).toEqual([first.id]);
});

test("two people do not pay for the same transcript", async () => {
  const id = await sharedProject();
  const { services } = server;
  const { db } = services.database;
  await saveKey(services, ed.userId, "elevenlabs", "voice-key-of-ed");
  const { id: assetId } = await makeAsset(ana, id);
  await db.insert(jobTable).values({
    ...{ id: `job-${assetId}`, type: "asset.transcribe", ownerId: ana.userId, projectId: id },
    ...{ status: "running", leaseUntil: new Date(Date.now() + 60_000), payload: { assetId } },
  });
  const again = await ed("POST", `/api/generate/${assetId}/transcript`, { language: "en" });
  expect([again.status, again.body.error.code]).toEqual([409, "already_running"]);
  expect(JSON.stringify(again.body)).not.toContain(`job-${assetId}`);
  const his = and(eq(jobTable.ownerId, ed.userId), eq(jobTable.projectId, id));
  expect(await db.$count(jobTable, his)).toBe(0);
});

test("only the owner makes, changes, or ends a public link", async () => {
  const id = await sharedProject();
  const { id: assetId } = await makeAsset(ed, id);
  const made = await ed("POST", "/api/shares", { assetId, title: "Trip" });
  expect([made.status, made.body.error]).toEqual([
    403,
    {
      code: "owner_only",
      message: "Only the owner of this project can make or end a public link. Ask them to do it.",
    },
  ]);
  const { body } = await ana("POST", "/api/shares", { assetId, title: "Trip" });
  for (const person of [ed, vic]) {
    expect((await person("GET", `/api/shares?assetId=${assetId}`)).body.id).toBe(body.id);
    expect((await person("POST", "/api/shares", { assetId, title: "Mine" })).status).toBe(403);
    expect((await person("DELETE", `/api/shares/${body.id}`)).status).toBe(403);
    // Its page would be gone as well.
    expect((await person("DELETE", `/api/assets/${assetId}`)).status).toBe(403);
  }
  // Nor by a new name for the project, which its public pages follow.
  await ed("PATCH", `/api/projects/${id}`, { name: "Ed's" });
  const title = async () => (await ana("GET", `/api/shares?assetId=${assetId}`)).body.title;
  expect(await title()).toBe("Trip");
  await ana("PATCH", `/api/projects/${id}`, { name: "Trip" });
  await ana("PATCH", `/api/projects/${id}`, { name: "Hers" });
  expect(await title()).toBe("Hers");
  expect((await eve("DELETE", `/api/shares/${body.id}`)).status).toBe(404);
  expect((await eve("GET", `/api/shares?assetId=${assetId}`)).body).toBeNull();

  // The owner of a project that borrows the video is not the owner of its link either.
  const other = (await ed("POST", "/api/projects", { name: "Ed's own" })).body.id;
  await server.services.database.db
    .insert(projectMembers)
    .values({ projectId: other, userId: ana.userId, role: "editor" });
  const film = await makeAsset(ana, await newProject("Other"));
  const link = (await ana("POST", "/api/shares", { assetId: film.id, title: "Film" })).body.id;
  await place(ana, other, film);
  expect((await ed("GET", `/api/shares?assetId=${film.id}`)).body.id).toBe(link);
  expect((await ed("DELETE", `/api/shares/${link}`)).status).toBe(403);
  expect((await ana("DELETE", `/api/shares/${link}`)).status).toBe(200);
  expect((await ana("DELETE", `/api/shares/${body.id}`)).status).toBe(200);
});

test("nobody learns what others paid, or the name of a project they cannot see", async () => {
  const id = await sharedProject();
  const { db } = server.services.database;
  const generation = { request: { kind: "image", prompt: "A cat" }, costUsd: 0.5 };
  const page = await listen(ed, id);
  const made = await makeAsset(ana, id, { generation });
  const cost = async (person: Person) =>
    (await person("GET", `/api/assets/${made.id}`)).body.generation.costUsd;
  expect(await Promise.all([ana, ed, vic].map(cost))).toEqual([0.5, null, null]);
  await until(async () => page.text().includes(made.id));
  expect(page.text()).toContain('"costUsd":null');
  expect(page.text()).not.toContain('"costUsd":0.5');
  await page.stop();

  const names = async () =>
    (await ed("GET", "/api/usage")).body.byProject
      .filter((row: { projectId: string }) => row.projectId === id)
      .map((row: { name: string | null }) => row.name);
  await db.insert(usage).values({
    ...{ id: `usage-${id}`, ownerId: ed.userId, projectId: id, purpose: "image", provider: "fal" },
    ...{ model: "m", paidBy: "user", status: "spent", costUsd: 1 },
  } as typeof usage.$inferInsert);
  expect(await names()).toEqual(["Trip"]);
  await remove(id, ed);
  expect(await names()).toEqual([null]);
});

test("an editor deletes only files they added, and the owner any", async () => {
  const id = await sharedProject();
  const [hers, his, another] = [
    await makeAsset(ana, id),
    await makeAsset(ed, id),
    await makeAsset(ed, id),
  ];
  const drop = async (person: Person, asset: { id: string }) => {
    const { status, body } = await person("DELETE", `/api/assets/${asset.id}`);
    return [status, body.error?.code];
  };
  expect(await drop(ed, hers)).toEqual([403, "not_yours"]);
  // To name it is not to delete it.
  expect((await ed("PATCH", `/api/assets/${hers.id}`, { name: "b.mp4" })).status).toBe(200);
  expect(await drop(vic, his)).toEqual([403, "view_only"]);
  expect(await drop(ed, his)).toEqual([200, undefined]);
  expect(await drop(ana, another)).toEqual([200, undefined]);
  expect(await drop(ana, hers)).toEqual([200, undefined]);
});

test("a copy of a project keeps the files of others when the first one is gone for good", async () => {
  const { db } = server.services.database;
  const { assets } = server.services;
  const id = await sharedProject();
  const uploaded = await makeAsset(ed, id);
  await place(ed, id, uploaded);
  const unused = await makeAsset(ed, id);
  const copy = (await ana("POST", `/api/projects/${id}/duplicate`)).body.id;
  await ed("DELETE", `/api/assets/${uploaded.id}`);
  await ana("DELETE", `/api/projects/${id}`);
  const longAgo = new Date(Date.now() - 8 * 24 * 3600_000);
  await db.update(projectTable).set({ deletedAt: longAgo }).where(eq(projectTable.id, id));
  await db.update(assetTable).set({ deletedAt: longAgo }).where(eq(assetTable.id, uploaded.id));
  await assets.rehome();
  await assets.purge();
  expect(await assets.getMany([uploaded.id, unused.id], ana.userId)).toMatchObject([
    { id: uploaded.id, ownerId: ed.userId, projectId: null },
  ]);
  expect((await ana("GET", `/api/projects/${copy}`)).body.doc.assets).toHaveProperty(uploaded.id);
});

test("emptying the bin takes a shared project, and nothing of its people that is used elsewhere", async () => {
  const { assets, projects, database } = server.services;
  const { db } = database;
  const id = await sharedProject();
  await invite(id, "later@example.com");
  // From Ed's own library, uploaded by Ed, and uploaded by Ana.
  const lent = await makeAsset(ed, null);
  const his = await makeAsset(ed, id);
  const hers = await makeAsset(ana, id);
  for (const [person, asset] of [[ed, lent] as const, [ed, his] as const, [ana, hers] as const])
    expect((await place(person, id, asset)).status).toBe(200);
  const unused = await makeAsset(ed, null);
  await place(ed, id, unused);
  await ed("POST", `/api/projects/${id}/undo`, {});
  const copy = (await ana("POST", `/api/projects/${id}/duplicate`)).body.id;
  const own = (await ed("POST", "/api/projects", { name: "Own" })).body.id;
  expect((await place(ed, own, lent)).status).toBe(200);
  for (const [person, project] of [[ed, id] as const, [ana, copy] as const]) {
    const said = { atMs: 0, text: "Here" };
    expect((await person("POST", `/api/projects/${project}/comments`, said)).status).toBe(201);
  }
  const video = await makeAsset(ana, id, { source: "export" });
  const link = await ana("POST", "/api/shares", { assetId: video.id, title: "Trip" });
  expect(link.status).toBe(201);

  await ed("DELETE", `/api/assets/${lent.id}`);
  await ana("DELETE", `/api/projects/${id}`);
  const longAgo = new Date(Date.now() - 8 * 24 * 3600_000);
  await db.update(projectTable).set({ deletedAt: longAgo }).where(eq(projectTable.id, id));
  await db.update(assetTable).set({ deletedAt: longAgo }).where(eq(assetTable.id, lent.id));
  await projects.purge();
  await assets.purge();

  const left = (rows: PgTable & { projectId: PgColumn }) => db.$count(rows, eq(rows.projectId, id));
  expect(await db.$count(projectTable, eq(projectTable.id, id))).toBe(0);
  const inIt = [projectMembers, projectInvites, projectAssets, comments].map(left);
  expect(await Promise.all(inIt)).toEqual([0, 0, 0, 0]);
  const read = async (person: Person) =>
    (
      await assets.getMany(
        [lent, his, hers, unused, video].map((a) => a.id),
        person.userId,
      )
    )
      .map((asset) => asset.id)
      .sort();
  expect(await read(ana)).toEqual([lent, his, hers, video].map((a) => a.id).sort());
  expect(await read(ed)).toEqual([lent, his, unused].map((a) => a.id).sort());
  expect((await assets.forCleanUp(his.id))!).toMatchObject({ ownerId: ed.userId, projectId: null });
  const { doc } = (await ana("GET", `/api/projects/${copy}`)).body;
  expect(Object.keys(doc.assets)).toEqual(expect.arrayContaining([lent.id, his.id, hers.id]));
  expect((await ana("GET", `/api/projects/${copy}/comments`)).body).toHaveLength(1);
  expect((await ed("GET", `/api/projects/${own}`)).status).toBe(200);
  expect((await server.app.request(new URL(link.body.url).pathname)).status).toBe(200);
});

test("the clean-up gives files back that their person could not reach", async () => {
  const { db } = server.services.database;
  const { assets } = server.services;
  const [binned, left] = [await sharedProject(), await sharedProject()];
  const [lost, stranded] = [await makeAsset(ed, binned), await makeAsset(ed, left)];
  const hers = await makeAsset(ana, binned);
  const status = async (person: Person, assetId: string) =>
    (await person("GET", `/api/assets/${assetId}`)).status;

  await ana("DELETE", `/api/projects/${binned}`);
  await assets.rehome();
  // It can still be restored.
  expect((await assets.forCleanUp(lost.id))!.projectId).toBe(binned);
  const longAgo = new Date(Date.now() - 8 * 24 * 3600_000);
  await db.update(projectTable).set({ deletedAt: longAgo }).where(eq(projectTable.id, binned));
  // As if the server had stopped right after taking him out.
  await db.delete(projectMembers).where(eq(projectMembers.projectId, left));
  expect([await status(ed, lost.id), await status(ed, stranded.id)]).toEqual([404, 404]);
  await assets.rehome();

  expect(await assets.forCleanUp(lost.id)).toMatchObject({ ownerId: ed.userId, projectId: null });
  expect((await assets.forCleanUp(hers.id))!.projectId).toBe(binned);
  expect((await ed("DELETE", `/api/assets/${lost.id}`)).status).toBe(200);
  expect(await status(ana, stranded.id)).toBe(200);
  expect((await assets.forCleanUp(stranded.id))!.ownerId).toBe(ana.userId);
});

test("an invitation needs a confirmed address when the server can send email", async () => {
  const mailbox = await openMailbox();
  const other = await testServer({ SMTP_URL: mailbox.url, MAIL_FROM: "P <hello@example.com>" });
  try {
    const { db } = other.services.database;
    const isConfirmed = (userId: string, emailVerified: boolean) =>
      db.update(user).set({ emailVerified }).where(eq(user.id, userId));
    const enter = async (name: string) => {
      const { userId } = await other.signUp(name);
      await isConfirmed(userId, true);
      const [row] = await db.select().from(user).where(eq(user.id, userId));
      const { email } = row!;
      const typed = { email, password: "correct horse battery" };
      const { headers } = await other.anonymous("POST", "/api/auth/sign-in/email", typed);
      const cookie = headers.getSetCookie()[0]!.split(";")[0]!;
      return Object.assign(other.request(cookie), { userId, email });
    };
    const [owner, guest] = [await enter("owner"), await enter("guest")];
    const { email } = guest;
    // Like an account from before the server could send email.
    await isConfirmed(guest.userId, false);
    const { id } = (await owner("POST", "/api/projects", { name: "Trip" })).body;
    const made = await owner("POST", `/api/projects/${id}/invites`, { email, role: "editor" });
    expect(made.body.link).toBeNull();
    const link = await until(async () => mailbox.links(email).find((l) => l.includes("/join#")));
    const token = link.split("#")[1];
    const early = await guest("POST", "/api/invites/accept", { token });
    expect([early.status, early.body.error.code]).toEqual([403, "confirm_email"]);
    await isConfirmed(guest.userId, true);
    expect((await guest("POST", "/api/invites/accept", { token })).status).toBe(200);
  } finally {
    await other.close();
    await mailbox.close();
  }
});

test("invitations that have ended make room for new ones", async () => {
  const id = await newProject();
  const { db } = server.services.database;
  await db.insert(projectInvites).values(
    Array.from({ length: 50 }, (_, n) => ({
      ...{ id: newId("inv"), projectId: id, email: `old${n}@example.com`, role: "viewer" as const },
      ...{ hash: `old-${id}-${n}`, expiresAt: new Date(Date.now() - 1000) },
    })),
  );
  await invite(id, "new@example.com");
});

test("an import goes on when the person who added the file is removed", async () => {
  const id = await sharedProject();
  const { db } = server.services.database;
  const asset = await makeAsset(ed, id, { status: "processing" });
  const picture = joinPath(server.services.config.DATA_DIR, "picture.png");
  await server.services.ffmpeg.run([
    "-f",
    "lavfi",
    "-i",
    "color=red:s=64x64",
    "-frames:v",
    "1",
    picture,
  ]);
  const job = await server.services.jobs.enqueue({
    ...{ type: "asset.ingest", ownerId: ed.userId, projectId: id },
    payload: { assetId: asset.id, path: picture },
  });
  await remove(id, ed);
  const [row] = await db.select().from(jobTable).where(eq(jobTable.id, job.id));
  expect(row).toMatchObject({ ownerId: ana.userId, cancelRequested: false });
  // Also in a worker that took the job just before, and still has the old name on it.
  const taken = { ...row!, ownerId: ed.userId };
  await ingest(server.services, {
    job: taken,
    signal: new AbortController().signal,
    progress: async () => {},
  });
  expect(await server.services.assets.get(asset.id, ana.userId)).toMatchObject({
    ...{ status: "ready", kind: "image" },
  });
});

test("an event about a project never names its content to people outside", async () => {
  const id = await sharedProject();
  await remove(id, vic);
  const rows = await server.services.database.db
    .select()
    .from(eventRows)
    .where(and(eq(eventRows.ownerId, vic.userId), eq(eventRows.type, "project.access")))
    .orderBy(eventRows.id);
  expect(rows.at(-1)!.data).toEqual({ id, episodes: [] });
});
