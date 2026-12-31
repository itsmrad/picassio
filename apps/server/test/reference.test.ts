import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { ZodType } from "zod";
import { EditSession } from "../src/agent/session.ts";
import { findFilm, madeOf } from "../src/agent/tools/films.ts";
import {
  assets,
  chatMessages,
  jobs,
  projects,
  revisions,
  runs,
  runTasks,
  styleExamples,
  styles,
  styleUses,
} from "../src/db/schema.ts";
import { hashOf } from "../src/films/index-page.ts";
import { saveFilm } from "../src/films/store.ts";
import { NOTES, Problem } from "../src/reference/notes.ts";
import type { Operation, Spec } from "../src/reference/spec.ts";
import { Plan } from "../src/studio/plan.ts";
import type { Analysis } from "../src/style/analyse.ts";
import { BLOCKY_JOKE } from "../src/style/recipe-examples.ts";
import { testServer } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ana: Awaited<ReturnType<Server["signUp"]>>;
let spec: Spec;
beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") });
  ana = await server.signUp("ana");
  spec = (await server.anonymous("GET", "/api/openapi.json")).body;
});
afterAll(() => {
  vi.unstubAllGlobals();
  return server.close();
});

const operations = () =>
  Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(
      ([method, operation]) =>
        [`${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ":$1")}`, operation] as [
          string,
          Operation,
        ],
    ),
  );

test("describes every route keys can use, and nothing else", () => {
  const names = operations().map(([name]) => name);
  expect(names).toContain("POST /projects/:id/commits");
  expect(names.filter((name) => name.includes("api-keys"))).toEqual([]);
  // A note for a route that is gone, or misspelled.
  expect(Object.keys(NOTES).filter((name) => !names.includes(name))).toEqual([]);
  const ids = operations().map(([, o]) => o.operationId);
  expect(new Set(ids).size).toBe(ids.length);
});

test("every reference inside the document leads somewhere", () => {
  const text = JSON.stringify(spec);
  const refs = [...text.matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map((m) => m[1]!);
  expect(refs.length).toBeGreaterThan(50);
  expect(refs.filter((id) => !spec.components.schemas[id])).toEqual([]);
  expect(text).not.toContain('"$id"');
  const edit = spec.paths["/projects/{id}/commits"]!.post!;
  expect(edit["x-scope"]).toBe("edit");
  const body = spec.components.schemas.postProjectsIdCommitsBody!;
  expect(body.additionalProperties).toBe(false);
  const once = operations().filter(([, o]) => o.parameters.some((p) => p.in === "header"));
  expect(once.map(([name]) => name).sort()).toEqual([
    "POST /generate",
    "POST /generate/:assetId/retry",
    "POST /generate/:assetId/vary",
    "POST /runs",
    "POST /styles/:id/examples/:exampleId/make",
  ]);
  expect(body.properties!.ops!.items!.$ref).toBe("#/components/schemas/Op");
});

test("real answers match what the reference says", async () => {
  const tried = new Set<string>();
  const matches = async (name: string, path: string, body?: unknown) => {
    tried.add(name);
    const answer = await ana(name.split(" ")[0]!, `/api/v1${path}`, body);
    expect([name, answer.status < 300]).toEqual([name, true]);
    const result = (NOTES[name]!.answer as ZodType).safeParse(answer.body);
    expect([name, result.error?.issues]).toEqual([name, undefined]);
    return answer.body;
  };
  const { id } = await matches("POST /projects", "/projects", { name: "One" });
  await matches("GET /projects", "/projects");
  await matches("GET /projects/:id", `/projects/${id}`);
  await matches("POST /projects/:id/commits", `/projects/${id}/commits`, {
    label: "Louder",
    baseRevision: 0,
    ops: [{ type: "project.update", masterGainDb: 3 }],
  });
  await matches("POST /projects/import", "/projects/import", {
    ...{ name: "Back", media: {} },
    doc: (await ana("GET", `/api/projects/${id}`)).body.doc,
  });
  await matches("GET /projects/:id/changes", `/projects/${id}/changes?after=0`);
  await matches("GET /projects/:id/history", `/projects/${id}/history`);
  await matches("POST /projects/:id/undo", `/projects/${id}/undo`, {});
  await matches("POST /projects/:id/redo", `/projects/${id}/redo`, {});
  const version = await matches("POST /projects/:id/versions", `/projects/${id}/versions`, {
    name: "Draft",
  });
  await matches("GET /projects/:id/versions", `/projects/${id}/versions`);
  await matches(
    "POST /projects/:id/versions/:versionId/restore",
    `/projects/${id}/versions/${version.id}/restore`,
    {},
  );
  const comments = `/projects/${id}/comments`;
  const comment = await matches("POST /projects/:id/comments", comments, { atMs: 0, text: "Hi" });
  await matches("GET /projects/:id/comments", comments);
  const one = `${comments}/${comment.id}`;
  await matches("PATCH /projects/:id/comments/:commentId", one, { done: true });
  await matches("DELETE /projects/:id/comments/:commentId", one);
  const { asset } = await matches("POST /assets", "/assets", {
    ...{ name: "a.mp4", mime: "video/mp4", sizeBytes: 3, projectId: id },
  });
  await matches("GET /assets", "/assets");
  await matches("GET /assets/:id", `/assets/${asset.id}`);
  await matches("PATCH /assets/:id", `/assets/${asset.id}`, { tags: ["a"] });
  await matches("GET /assets/:id/jobs", `/assets/${asset.id}/jobs`);
  await matches("GET /assets/:id/upload", `/assets/${asset.id}/upload`);
  await matches("PUT /assets/:id/upload", `/assets/${asset.id}/upload?offset=0`, new Uint8Array(3));
  await matches("GET /assets/:id/upload/hashes", `/assets/${asset.id}/upload/hashes`);
  await matches("POST /assets/:id/upload/finish", `/assets/${asset.id}/upload/finish`);
  // Only a server that can clean up after a job ends it at once when it is cancelled.
  server.services.jobs.handle("asset.ingest", async () => undefined);
  const [job] = await matches("GET /projects/:id/jobs", `/projects/${id}/jobs`);
  await matches("GET /jobs/:id", `/jobs/${job.id}`);
  await matches("POST /jobs/:id/cancel", `/jobs/${job.id}/cancel`);
  await matches("POST /jobs/:id/retry", `/jobs/${job.id}/retry`);
  await matches("GET /smart", `/smart?projectId=${id}`);
  await matches("POST /smart/:name", "/smart/reframe", { projectId: id });
  await matches("POST /projects/:id/commits", `/projects/${id}/commits`, {
    label: "Say hello",
    ops: [
      {
        ...{ type: "clip.add", trackId: "trk_overlay" },
        clip: { id: "clip_hello", type: "text", text: "Hello", startMs: 0, durationMs: 1000 },
      },
    ],
  });
  await matches("POST /projects/:id/exports", `/projects/${id}/exports`, { format: "mp4" });
  await matches("GET /projects/:id/exports", `/projects/${id}/exports`);
  const run = await server.services.runs.create({
    ...{ ownerId: ana.userId, projectId: id, input: { brief: "x" }, budgetUsd: 1, maxParallel: 1 },
    ...{ idempotencyKey: "secret", tasks: [{ key: "a", kind: "none", title: "A" }] },
  });
  const request = { projectId: id, brief: "Why rivers bend", voice: "none" };
  await matches("POST /runs/estimate", "/runs/estimate", request);
  const video = await matches("POST /runs", "/runs", request);
  const row = { db: server.services.database.db, mine: eq(runs.id, video.id) };
  const scene = {
    ...{ id: "s01", chapter: 0, narration: "Rivers bend.", headline: "Bends", show: "A river" },
    ...{ templates: ["title"], mustShow: [], picture: "graphic", continues: false },
  };
  const bible = {
    ...{ message: "Banks differ", audience: "Adults", tone: ["calm"], arc: "Cause, result" },
    ...{ theme: "newsprint", pace: "steady", music: "calm" },
    ...{ cast: [], facts: [], avoid: [], say: [] },
  };
  const chapters = [{ title: "Bends", goal: "Explain" }];
  const plan = Plan.parse({ version: 1, title: "Rivers", bible, chapters, scenes: [scene] });
  await row.db.update(runs).set({ status: "review", plan }).where(row.mine);
  await matches("PUT /runs/:id/plan", `/runs/${video.id}/plan`, plan);
  await row.db.update(runs).set({ status: "succeeded" }).where(row.mine);
  const done = { runId: video.id, title: "Done", needs: [], status: "succeeded" as const };
  await row.db.insert(runTasks).values([
    { ...done, key: "voice:s01", kind: "voice", position: 8, input: { scene: "s01" }, output: {} },
    { ...done, key: "assemble", kind: "assemble", position: 9, input: {} },
  ]);
  const picture = { type: "text", id: `${video.id}_s01_picture`, text: "Bends" };
  const place = { trackId: "trk_overlay", clip: { ...picture, startMs: 2000, durationMs: 1000 } };
  const placed = { label: "Scene", ops: [{ type: "clip.add", ...place }] };
  expect((await ana("POST", `/api/projects/${id}/commits`, placed)).status).toBe(200);
  await matches("POST /runs/:id/scenes", `/runs/${video.id}/scenes`, {
    scenes: [{ id: "s01", note: "Show the water" }],
  });
  await matches("GET /runs", `/runs?projectId=${id}`);
  await matches("GET /runs/:id", `/runs/${run.id}`);
  await matches("GET /runs/:id/tasks/:key", `/runs/${run.id}/tasks/a`);
  await matches("POST /runs/:id/cancel", `/runs/${run.id}/cancel`);
  await matches("POST /runs/:id/resume", `/runs/${run.id}/resume`, { budgetUsd: 2 });
  await ana("POST", `/api/runs/${run.id}/cancel`);
  await matches("POST /runs/:id/redo", `/runs/${run.id}/redo`, { tasks: ["a"] });
  await matches("GET /chats/models", "/chats/models");
  const chat = await matches("POST /chats", "/chats", { projectId: id });
  await matches("GET /chats", `/chats?projectId=${id}`);
  const { answer } = await matches("POST /chats/:id/messages", `/chats/${chat.id}/messages`, {
    text: "Cut the first second",
    context: { playheadMs: 0 },
  });
  const message = (action: string) => `/chats/${chat.id}/messages/${answer.id}/${action}`;
  await matches("POST /chats/:id/messages/:messageId/stop", message("stop"));
  await matches("POST /chats/:id/messages/:messageId/retry", message("retry"), {});
  const proposal = { labels: ["Cut"], ops: [], baseRevision: 1, status: "open" as const };
  const parts = [
    { type: "text" as const, text: "I suggest a cut." },
    {
      ...{ type: "tool" as const, id: "a", name: "cut", title: "Cutting" },
      status: "done" as const,
    },
  ];
  const { db } = server.services.database;
  const change = { status: "done" as const, proposal, parts };
  await db.update(chatMessages).set(change).where(eq(chatMessages.id, answer.id));
  await matches("POST /chats/:id/messages/:messageId/proposal", message("proposal"), {
    accept: false,
  });
  await matches("GET /chats/:id", `/chats/${chat.id}`);
  await matches("DELETE /chats/:id", `/chats/${chat.id}`);
  await server.services.assets.update(asset.id, { status: "ready" });
  const title = { type: "text", id: "clip_a", startMs: 0, durationMs: 1000, text: "Hi" };
  await ana("POST", `/api/projects/${id}/commits`, {
    ...{ label: "Title", ops: [{ type: "clip.add", trackId: "trk_overlay", clip: title }] },
  });
  await matches("POST /projects/:id/exports", `/projects/${id}/exports`, { format: "mp4" });
  await matches("GET /projects/:id/exports", `/projects/${id}/exports`);
  const keys = { FAL_KEY: "x", ELEVENLABS_API_KEY: "x", ANTHROPIC_API_KEY: "x" };
  Object.assign(server.services.config, keys);
  const real = fetch;
  vi.stubGlobal(
    "fetch",
    async (url: string | URL, init?: RequestInit) =>
      findsNobody(String(url), init) ?? real(url, init),
  );
  const wish = { kind: "image", prompt: "A cup", projectId: id };
  await matches("GET /generate/models", "/generate/models");
  await matches("POST /generate/estimate", "/generate/estimate", wish);
  const made = await matches("POST /generate", "/generate", wish);
  await matches("POST /generate/:assetId/vary", `/generate/${made.id}/vary`, { prompt: "Two" });
  await server.services.assets.update(made.id, { status: "failed" });
  await matches("POST /generate/:assetId/retry", `/generate/${made.id}/retry`);
  await server.services.assets.update(asset.id, { hasAudio: true });
  await matches(
    "POST /generate/:assetId/transcript/estimate",
    `/generate/${asset.id}/transcript/estimate`,
    {},
  );
  const words = [{ text: "Hi.", startMs: 0, endMs: 500 }];
  await server.services.assets.update(asset.id, {
    ...{ durationMs: 90_000, transcript: { language: "en", words } },
  });
  const clips = { assetId: asset.id };
  await matches("POST /smart/clips/estimate", "/smart/clips/estimate", clips);
  await matches("POST /smart/clips", "/smart/clips", clips);
  await matches("GET /smart/clips", "/smart/clips");
  await matches("POST /assets/from-link", "/assets/from-link", {
    url: "https://youtu.be/dQw4w9WgXcQ",
  });
  await matches("POST /smart/highlights/estimate", "/smart/highlights/estimate", {
    assetId: asset.id,
  });
  await matches("POST /smart/highlights", "/smart/highlights", { assetId: asset.id });
  await matches("POST /smart/highlights/projects", "/smart/highlights/projects", {
    assetId: asset.id,
    clips: [{ startMs: 0, endMs: 5000, title: "One" }],
  });
  const captions = [
    {
      ...{ type: "caption", id: "clip_b", startMs: 0, durationMs: 1000 },
      words: [{ text: "Hi.", startMs: 0, endMs: 500 }],
    },
  ];
  await ana("POST", `/api/projects/${id}/commits`, {
    ...{ label: "Say", ops: [{ type: "captions.set", trackId: "trk_captions", clips: captions }] },
  });
  const publish = { projectId: id, model: "anthropic/claude-haiku-5-5" };
  await matches("POST /smart/publish/estimate", "/smart/publish/estimate", publish);
  await matches("POST /smart/publish", "/smart/publish", publish);
  await matches("POST /generate/:assetId/transcript", `/generate/${asset.id}/transcript`, {});
  const cue = { type: "caption", id: "clip_cue", startMs: 0, durationMs: 500, words };
  await ana("POST", `/api/projects/${id}/commits`, {
    ...{
      label: "Captions",
      ops: [{ type: "captions.set", trackId: "trk_captions", clips: [cue] }],
    },
  });
  const translate = `/projects/${id}/captions/translate`;
  await matches("POST /projects/:id/captions/translate/estimate", `${translate}/estimate`, {
    language: "hi",
  });
  await matches("POST /projects/:id/captions/translate", translate, { language: "hi" });
  await matches("POST /shares", "/shares", { assetId: asset.id, title: "A" });
  const share = await matches("GET /shares", `/shares?assetId=${asset.id}`);
  await matches("DELETE /shares/:id", `/shares/${share.id}`);
  const shared = await matches("POST /styles", "/styles", { name: "S", preset: "vertical-short" });
  const link = await matches("POST /shares", "/shares", { styleId: shared.id });
  await matches("GET /shares", `/shares?styleId=${shared.id}`);
  await matches("POST /shares/:id/copy", `/shares/${link.id}/copy`);
  await matches("PATCH /projects/:id", `/projects/${id}`, { name: "Two" });
  const copy = await matches("POST /projects/:id/duplicate", `/projects/${id}/duplicate`);
  await matches("DELETE /projects/:id", `/projects/${copy.id}`);
  await matches("GET /projects/removed", "/projects/removed");
  await matches("POST /projects/:id/restore", `/projects/${copy.id}/restore`);
  const series = await matches("POST /projects/:id/series", `/projects/${id}/series`, {
    name: "Tides",
  });
  const its = `/series/${series.id}`;
  const episode = await matches("POST /series/:id/episodes", `${its}/episodes`, { name: "Low" });
  await matches("POST /series/:id/episodes/:episodeId/move", `${its}/episodes/${episode.id}/move`, {
    season: 2,
    before: null,
  });
  await matches("PATCH /series/:id", its, { name: "High tides" });
  await matches("GET /projects/:id/series", `/projects/${id}/series`);
  await matches("GET /series/:id", its);
  await matches("DELETE /series/:id", its);
  await matches("GET /series/removed", "/series/removed");
  await matches("POST /series/:id/restore", `${its}/restore`);
  const context = { ownerId: ana.userId, projectId: id, purpose: "chat", runId: run.id };
  await server.services.spending.reserve(context, {
    ...{ provider: "anthropic", model: "m", paidBy: "platform", maxUsd: 0.1 },
  });
  const spent = await matches("GET /usage", `/usage?projectId=${id}`);
  expect([spent.byRun.length, spent.recent.length > 1]).toEqual([1, true]);
  await matches("DELETE /assets/:id", `/assets/${asset.id}`);
  const { stock } = server.services;
  const found = {
    ...{ source: "openverse" as const, id: "a1", kind: "image" as const, title: "Hill" },
    ...{ author: "Bo", license: "CC0", sourceUrl: "https://example.com/hill" },
    ...{ fileUrl: "https://example.com/hill.png", mime: "image/png", width: 8, height: 8 },
  };
  stock["sources"].openverse.search = async () => ({ items: [found], more: false });
  stock.fetch = async () => new Response(null, { status: 404 });
  await matches("GET /stock", "/stock?query=hill&kind=image&source=openverse");
  const chosen = { source: "openverse", kind: "image", id: "a1", projectId: id };
  const added = await matches("POST /stock", "/stock", chosen);
  expect(added.attribution).toMatchObject({ author: "Bo", license: "CC0" });
  await matches("GET /styles/fields", "/styles/fields");
  const style = await matches("POST /styles", "/styles", { name: "Calm" });
  await matches("PATCH /styles/:id", `/styles/${style.id}`, {
    chosen: { "pace.shotMs": 900, "captions.color": "#ffffff" },
  });
  await matches("GET /styles", "/styles");
  await matches("GET /styles/presets", "/styles/presets");
  await matches("GET /styles/recipe", "/styles/recipe");
  await matches("GET /styles/recipe/estimate", "/styles/recipe/estimate?durationMs=45000");
  await matches("POST /styles/:id/apply", `/styles/${style.id}/apply`, { projectId: id });
  await server.services.database.db.insert(styleUses).values({
    ...{ styleId: style.id, projectId: id, ownerId: ana.userId, looks: {} },
    ...{ made: {}, jobId: "job_x", report: { changes: 0, parts: [], notes: [] } },
    values: { "pace.shotMs": 900 },
  });
  const learned = `/styles/${style.id}/corrections?projectId=${id}`;
  await matches("GET /styles/:id/corrections", learned);
  const [film] = await server.services.database.db
    .insert(assets)
    .values({
      ...{ id: "ast_film", ownerId: ana.userId, kind: "video", name: "f", status: "ready" },
      ...{ source: "export", mime: "video/mp4" },
    })
    .returning();
  await matches("POST /styles/:id/compare", `/styles/${style.id}/compare`, { assetId: film!.id });
  const { url } = await matches("POST /imports/check", "/imports/check", {
    url: "https://youtu.be/aaaaaaaaaaa",
  });
  const learning = `/styles/${style.id}/examples`;
  const example = await matches("POST /styles/:id/examples", learning, { url });
  const measured = { value: 900, confidence: 1, evidence: [{ atMs: 0, note: "a" }] };
  await server.services.database.db
    .update(styles)
    .set({ measured: { "pace.shotMs": measured } })
    .where(eq(styles.id, style.id));
  await matches("GET /styles/:id", `/styles/${style.id}`);
  await server.services.database.db
    .update(styleExamples)
    .set({ status: "failed" })
    .where(eq(styleExamples.id, example.id));
  await matches(
    "POST /styles/:id/examples/:exampleId/retry",
    `${learning}/${example.id}/retry`,
    {},
  );
  await matches("GET /styles/:id/examples/:exampleId", `${learning}/${example.id}`);
  await server.services.database.db
    .update(styleExamples)
    .set({ analysis: { recipe: BLOCKY_JOKE } as Analysis })
    .where(eq(styleExamples.id, example.id));
  await matches(
    "PATCH /styles/:id/examples/:exampleId/recipe",
    `${learning}/${example.id}/recipe`,
    { kind: "Two figures joke." },
  );
  const like = { mine: { about: "Two figures and a bicycle." } };
  await matches(
    "POST /styles/:id/examples/:exampleId/make/estimate",
    `${learning}/${example.id}/make/estimate`,
    like,
  );
  await matches(
    "POST /styles/:id/examples/:exampleId/make",
    `${learning}/${example.id}/make`,
    like,
  );
  await matches("DELETE /styles/:id/examples/:exampleId", `${learning}/${example.id}`);
  await matches("DELETE /styles/:id", `/styles/${style.id}`);
  await matches("GET /sounds", "/sounds");
  await matches("POST /sounds/:id", "/sounds/pop", {});
  await triesFilms(id, matches);

  const described = operations().filter(([name]) => NOTES[name]?.answer);
  expect(described.map(([name]) => name).filter((name) => !tried.has(name))).toEqual([]);
  expect(operations().filter(([name]) => !NOTES[name]?.answer && !NOTES[name]?.answers)).toEqual(
    [],
  );
});

type Matches = (name: string, path: string, body?: unknown) => Promise<{ [key: string]: string }>;

/** A film as if the chat had written it and looked at it. */
async function triesFilms(projectId: string, matches: Matches) {
  const { services } = server;
  const place = { ownerId: ana.userId, projectId };
  const shot = { id: "one", line: "Three hearts beat.", page: "<b>Three hearts</b>" };
  const film = { name: "Sea", shape: "9:16", shared: "" } as const;
  await saveFilm(services, place, { ...film, shots: [shot] });
  const session = await EditSession.open(services, { ...place, groupId: "films" });
  const found = (await findFilm(session, "Sea"))!.film;
  const seen = hashOf(madeOf(session, found, found.shots[0]!));
  await saveFilm(services, place, { ...film, shots: [{ ...shot, seen }] });
  const library = join(services.config.DATA_DIR, "library.json");
  writeFileSync(library, "{}");
  vi.stubEnv("FAKE_FILM_LIBRARY", library);

  await matches("GET /projects/:id/films", `/projects/${projectId}/films`);
  const at = (what: string) => `/projects/${projectId}/films/${found.id}/shots/one/${what}`;
  const name = (what: string) => `POST /projects/:id/films/:filmId/shots/:shotId/${what}`;
  await matches(name("play"), at("play"), {});
  const change = { hash: seen, words: [{ at: 0, text: "Two hearts" }], colours: [] };
  await matches(name("change"), at("change"), change);
  const { assetId } = await matches(name("film"), at("film"), {});
  const ready = { status: "ready", sizeBytes: 1, durationMs: 2000 } as const;
  await services.database.db.update(assets).set(ready).where(eq(assets.id, assetId!));
  await matches(name("place"), at("place"), { assetId });
  vi.unstubAllEnvs();
}

test("long lists continue from the last one, also when many share a moment", async () => {
  const bea = await server.signUp("bea");
  const ownerId = bea.userId;
  const { db } = server.services.database;
  const projectId = (await bea("POST", "/api/projects", { name: "Long" })).body.id;
  const moment = new Date("2027-01-01");
  const each = <T>(count: number, row: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => row(i));
  const file = { kind: "video", status: "ready", source: "upload", mime: "video/mp4" } as const;
  await db.insert(assets).values(
    each(501, (i) => ({
      id: `ast_long${i}`,
      ownerId,
      projectId,
      name: "a",
      createdAt: moment,
      ...file,
    })),
  );
  await db.insert(jobs).values(
    each(101, (i) => ({
      id: `tsk_long${i}`,
      type: "x",
      ownerId,
      projectId,
      payload: {},
      createdAt: moment,
    })),
  );
  await db.insert(runs).values(
    each(101, (i) => ({
      ...{ id: `run_long${i}`, ownerId, projectId, input: {}, budgetUsd: 1, maxParallel: 1 },
      createdAt: moment,
    })),
  );
  const edit = {
    projectId,
    kind: "edit" as const,
    author: "user" as const,
    label: "x",
    ops: [],
    effects: [],
  };
  await db.insert(revisions).values(each(501, (i) => ({ ...edit, revision: i + 1 })));
  await db.update(projects).set({ revision: 501 }).where(eq(projects.id, projectId));
  const { id } = (await ana("POST", "/api/projects", { name: "Other" })).body;
  const all = async (path: string, next: (last: { id: string; revision: number }) => string) => {
    const seen = new Set<string | number>();
    for (let more = "", pages = 0; pages < 4; pages++) {
      const rows = (await bea("GET", `/api${path}${path.includes("?") ? "&" : "?"}${more}`)).body;
      if (!rows.length) return seen.size;
      for (const row of rows) seen.add(row.id ?? row.revision);
      more = next(rows.at(-1));
    }
    return seen.size;
  };
  expect(await all(`/assets?projectId=${projectId}`, (last) => `before=${last.id}`)).toBe(501);
  expect(await all(`/projects/${projectId}/jobs`, (last) => `before=${last.id}`)).toBe(101);
  expect(await all(`/runs?projectId=${projectId}`, (last) => `before=${last.id}`)).toBe(101);
  expect(await all(`/projects/${projectId}/history`, (l) => `before=${l.revision}`)).toBe(501);
  // `after` comes last, so it replaces the first one.
  const first = (await bea("GET", `/api/projects/${projectId}/changes?after=0`)).body;
  const rest = await bea(
    "GET",
    `/api/projects/${projectId}/changes?after=${first.at(-1).revision}`,
  );
  expect([first.length, rest.body.length]).toEqual([500, 1]);
  // Someone else's id is not a place to continue from, and neither is a revision that cannot be.
  const history = `/api/projects/${projectId}/history?before=`;
  const refused = [
    await ana("GET", "/api/assets?before=ast_long1"),
    await ana("GET", `/api/projects/${id}/jobs?before=tsk_long1`),
    await ana("GET", `/api/runs?projectId=${id}&before=run_long1`),
    await bea("GET", history),
    await bea("GET", `${history}99999999999999`),
    await bea("GET", `/api/projects/${projectId}/changes?after=99999999999999`),
  ];
  expect(refused.map((r) => r.status)).toEqual(refused.map(() => 400));
  // The last one of a page can be gone by the time the next page is asked for.
  expect(refused[0]!.body.error.message).toBe(
    "The item in before no longer exists. Use the id of one you got earlier, or start again without before.",
  );
});

test("a wrong address, a wrong method, and a body that is too large say so", async () => {
  const made = await ana("POST", "/api/api-keys", { name: "k", scopes: ["read", "edit"] });
  const send = async (method: string, path: string, body?: string) => {
    const answers = [];
    for (const who of [
      ["authorization", `Bearer ${made.body.key}`],
      ["cookie", ana.cookie],
    ]) {
      const headers = {
        [who[0]!]: who[1]!,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      };
      const answer = await server.app.request(path, { method, headers, body });
      const problem = Problem.parse(await answer.json());
      answers.push([answer.status, problem.error.code, answer.headers.get("allow")]);
    }
    expect(answers[0]).toEqual(answers[1]);
    return answers[0];
  };
  expect(await send("GET", "/api/v1/projcts")).toEqual([404, "not_found", null]);
  expect(await send("PUT", "/api/v1/projects")).toEqual([405, "wrong_method", "GET, POST"]);
  const large = JSON.stringify({ name: "x".repeat(11 * 1024 * 1024) });
  expect(await send("POST", "/api/v1/projects", large)).toEqual([413, "too_large", null]);
});

test("a zero character is refused in ids and names, and replaced in edits", async () => {
  const name = "a\0b";
  const { id } = (await ana("POST", "/api/projects", { name: "p" })).body;
  const refused = [
    await ana("GET", "/api/projects/prj_%00"),
    await ana("GET", "/api/assets?projectId=%00"),
    await ana("POST", "/api/projects", { name }),
    await ana("PATCH", `/api/projects/${id}`, { name }),
    await ana("POST", `/api/projects/${id}/versions`, { name }),
    await ana("POST", "/api/assets", { name, mime: "video/mp4", sizeBytes: 1 }),
    await ana("POST", `/api/projects/${id}/undo`, { groupId: name }),
    await ana("POST", `/api/projects/${id}/undo`, { commitId: name }),
    await ana("POST", `/api/projects/${id}/redo`, { commitId: name }),
  ];
  expect(refused.map((r) => [r.status, r.body.error.code])).toEqual(
    refused.map(() => [400, "invalid"]),
  );
  const ops = [{ type: "project.update", masterGainDb: 1 }];
  const saved = await ana("POST", `/api/projects/${id}/commits`, { label: name, ops });
  expect(saved.status).toBe(200);
  expect((await ana("GET", `/api/projects/${id}/history`)).body[0].label).toBe("a\ufffdb");
});

test("a broken body gets the same kind of answer as any other mistake", async () => {
  const answer = await server.app.request("/api/v1/projects", {
    method: "POST",
    headers: { cookie: ana.cookie, "content-type": "application/json" },
    body: "{oops",
  });
  expect(answer.status).toBe(400);
  expect(Problem.safeParse(await answer.json()).error).toBeUndefined();
});

test("the page loads nothing from elsewhere, and its links and examples are whole", async () => {
  const { body, status } = await server.anonymous("GET", "/docs/api");
  expect(status).toBe(200);
  expect(body).not.toMatch(/<script|<link|<img|@import|url\(/);
  for (const [, operation] of operations()) expect(body).toContain(`id="${operation.operationId}"`);
  expect(body).toContain("&lt;&lt;&lt;&quot;$UPLOAD&quot;");
  expect(body).not.toMatch(/<{7}|>{7}|={7}/);
  // The examples name this server, not the one in the files.
  expect(body).not.toContain("localhost:8787");
  expect(body).toContain("PICASSIO_URL:-http://localhost:5173}");
  const ids = [...body.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  const links = [...body.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  expect(links.filter((link) => !ids.includes(link))).toEqual([]);
});
