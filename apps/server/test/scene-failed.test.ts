import { AssetRef, Op, type OpInput } from "@picassio/core";
import type { FilmInput } from "@picassio/scenes";
import { eq, sql } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { Assets } from "../src/assets/service.ts";
import { jobs as jobTable } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { FILM_JOB, filmScene, sceneOf, startFilming } from "../src/scenes/film.ts";
import { fakeClaude } from "./fake-claude.ts";
import { testServer, until } from "./helpers.ts";

/** A film that failed never passes as finished. A real browser draws it. */
vi.setConfig({ testTimeout: 280_000, hookTimeout: 60_000 });

let server: Awaited<ReturnType<typeof testServer>>;
afterEach(() => server?.close());

const film: FilmInput = {
  title: "The bone",
  cast: { rex: { kind: "animal", animal: "fox" } },
  places: { yard: { ground: "grass", people: { rex: { at: [0, 0] } } } },
  shots: [{ id: "a", place: "yard", seconds: 1, does: [{ who: "rex", do: "jump" }] }],
};

/** A project with a film on its timeline, whose job waits. */
async function filming(settings: Record<string, string> = {}) {
  server = await testServer({
    ...{ SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true", SCENES_BROWSERS: "2" },
    ...{ ANTHROPIC_API_KEY: "test", PLATFORM_LIMIT_USD: "1000", ...settings },
  });
  const { services } = server;
  const ana = await server.signUp("ana");
  const project = await services.projects.create(ana.userId, "Story");
  const place = { ownerId: ana.userId, projectId: project.id };
  const asset = await startFilming(services, place, { name: "film", film, voices: {} });
  const clip = { type: "video", id: "clip_aaa111", assetId: asset.id } as const;
  const ops: OpInput[] = [
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
    { type: "clip.add", trackId: "trk_main", clip: { ...clip, startMs: 0, durationMs: 1000 } },
  ];
  await services.projects.commit({
    ...{ ...place, author: "user", label: "Film", ops: ops.map((op) => Op.parse(op)) },
  });
  const db = services.database.db;
  return {
    ...{ services, ana, place, asset, db },
    see: async () => (await ana("GET", `/api/assets/${asset.id}`)).body,
    films: () => db.select().from(jobTable).where(eq(jobTable.type, FILM_JOB)),
    exportIt: () =>
      ana("POST", `/api/projects/${project.id}/exports`, { format: "mp4", quality: "small" }),
  };
}

test("a server that stops twice while filming leaves a draft that says so, and it is filmed again in full", async () => {
  const { services, ana, place, asset, db, see, films, exportIt } = await filming();
  const [job] = await films();
  const stop = new AbortController();
  const progress = (_: number, message?: string) => {
    if (message?.startsWith("Filming in full size")) stop.abort("lost");
  };
  await expect(filmScene(services, { job: job!, signal: stop.signal, progress })).rejects.toBe(
    "lost",
  );
  expect(await see()).toMatchObject({ status: "ready", error: null, film: { draft: true } });
  expect((await exportIt()).body.error.message).toContain("is still being filmed in full size");

  // As two workers leave it that were cut off, and never came back.
  const gone = { status: "running" as const, attempts: 2, leaseUntil: sql`now() - interval '1 h'` };
  await db.update(jobTable).set(gone).where(eq(jobTable.id, job!.id));
  registerMediaJobs(services);
  await services.jobs.start(2);
  const failed = await until(async () => {
    const now = await see();
    return now.error && now;
  });
  expect(failed.film).toEqual({ draft: true });
  expect(failed.error).toMatch(/The server stopped .* Only the small draft .* Film it again/);
  const refused = await exportIt();
  expect(refused.status).toBe(409);
  expect(refused.body.error.message).toBe(`"The bone" is not finished. ${failed.error}`);

  // The assistant hears the same, and does not call it ready.
  const claude = fakeClaude();
  claude.will([{ tool: "progress", input: { files: [] } }], ["It failed."]);
  const { body: chat } = await ana("POST", "/api/chats", { projectId: place.projectId });
  await ana("POST", `/api/chats/${chat.id}/messages`, { text: "Is my film ready?" });
  await until(async () => claude.requests.length === 2);
  expect(claude.lastRequest()).toContain("only a small draft, because filming failed");
  vi.unstubAllGlobals();

  const again = `/api/assets/${asset.id}/film-again`;
  const both = await Promise.all([ana("POST", again), ana("POST", again)]);
  expect(both.some((answer) => answer.status === 202)).toBe(true);
  expect((await films()).filter(({ status }) => status !== "failed")).toHaveLength(1);
  const done = await until(async () => {
    const now = await see();
    expect(now.error).toBeNull();
    return !now.film.draft && now;
  }, 200_000);
  expect(done).toMatchObject({ status: "ready", width: 1080, height: 1920 });
  expect(sceneOf(await services.assets.get(asset.id, ana.userId))?.draft).toBeUndefined();
  expect((await exportIt()).status).toBeLessThan(300);
  expect((await ana("POST", again)).status).toBe(409);
});

test("without Chromium a film says why it failed, and is made when it is filmed again", async () => {
  const { services, ana, asset, see, exportIt } = await filming({
    SCENES_CHROMIUM: "/nowhere/chromium",
  });
  registerMediaJobs(services);
  await services.jobs.start(1);
  const failed = await until(async () => {
    const now = await see();
    return now.status === "failed" && now;
  }, 60_000);
  expect(failed.error).toMatch(/has no Chromium.* Film it again\.$/);
  expect((await exportIt()).body.error.message).toContain("has no Chromium");
  services.config.SCENES_CHROMIUM = undefined;
  const going = await ana("POST", `/api/assets/${asset.id}/film-again`);
  expect(going.body).toMatchObject({ status: "processing", error: null });
  await until(async () => (await see()).status === "ready", 120_000);
});

test("a second film waits its turn, a change takes the place of its own film, and a fifth is too many", async () => {
  const { services, place, films } = await filming();
  const start = (name: string) => startFilming(services, place, { name, film, voices: {} });
  const waiting = async () =>
    (await films())
      .filter(({ status, cancelRequested }) => status === "queued" && !cancelRequested)
      .map(({ payload }) => payload.name)
      .sort();
  await start("film-2");
  expect(await waiting()).toEqual(["film", "film-2"]);
  await start("film");
  expect(await waiting()).toEqual(["film", "film-2"]);
  await start("film-3");
  await start("film-4");
  await expect(start("film-5")).rejects.toThrow("Wait for one of them, or stop it.");
});
