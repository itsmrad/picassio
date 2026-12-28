import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetRef, newId, Op } from "@picassio/core";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { requireRight } from "../src/access/project.ts";
import { Assets } from "../src/assets/service.ts";
import { openDatabase } from "../src/db/client.ts";
import {
  assets as assetTable,
  jobs as jobTable,
  projectAssets,
  projects as projectTable,
  runs as runTable,
  series as seriesTable,
  user,
} from "../src/db/schema.ts";
import { testServer, until } from "./helpers.ts";

type Person = Awaited<ReturnType<typeof server.signUp>>;
type Listed = { id: string; season: number; episodeNo: number };
let server: Awaited<ReturnType<typeof testServer>>;
/** Owns the projects. */
let ana: Person;
/** Edits. */
let ed: Person;
/** Only looks. */
let vic: Person;
/** Was never invited. */
let eve: Person;
const REAL = process.env.TEST_DATABASE_URL;
const DAY = 24 * 3600_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

beforeAll(async () => {
  PER_MINUTE.generate = 1000;
  server = await testServer();
  [ana, ed, vic, eve] = (await Promise.all(["ana", "ed", "vic", "eve"].map(server.signUp))) as [
    Person,
    Person,
    Person,
    Person,
  ];
});
const limits = () => {
  const { limits } = server.services.people as unknown as { limits: { forget(id: string): void } };
  limits.forget(ana.userId);
};
beforeEach(limits);
afterAll(() => server.close());

const db = () => server.services.database.db;
const ok = async (answer: ReturnType<Person>) => {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body)).toBeLessThan(300);
  return body;
};
const newProject = async (person = ana, name = "Night shift") =>
  (await ok(person("POST", "/api/projects", { name }))).id as string;
const newSeries = async (projectId: string, name = "Tides") =>
  (await ok(ana("POST", `/api/projects/${projectId}/series`, { name }))).id as string;
const addEpisode = async (seriesId: string, body = {}, person = ana) =>
  (await ok(person("POST", `/api/series/${seriesId}/episodes`, body))).id as string;
const move = (seriesId: string, id: string, season: number, before: string | null, person = ana) =>
  person("POST", `/api/series/${seriesId}/episodes/${id}/move`, { season, before });
const status = async (person: Person, projectId: string) =>
  (await person("GET", `/api/projects/${projectId}`)).status;
const list = async (person: Person, projectId: string) =>
  (await ok(person("GET", `/api/projects/${projectId}/series`))).series as {
    id: string;
    episodes: Listed[];
  }[];
/** Such as "1.2" for the second episode of the first season. */
const places = async (seriesId: string) => {
  const { episodes } = await ok(ana("GET", `/api/series/${seriesId}`));
  return Object.fromEntries(
    (episodes as Listed[]).map((one) => [one.id, `${one.season}.${one.episodeNo}`]),
  );
};
const orderOf = async (seriesId: string) =>
  ((await ok(ana("GET", `/api/series/${seriesId}`))).episodes as Listed[]).map((one) => one.id);

const letIn = async (projectId: string, person: Person, role: "editor" | "viewer") => {
  const [{ email }] = (await db()
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, person.userId))) as [{ email: string }];
  const { link } = await ok(ana("POST", `/api/projects/${projectId}/invites`, { email, role }));
  await ok(person("POST", "/api/invites/accept", { token: link.split("#")[1] }));
};
/** A project of Ana's with one series and three episodes. Ed edits, Vic looks. */
const shared = async () => {
  const projectId = await newProject();
  const seriesId = await newSeries(projectId);
  const episodes = [
    await addEpisode(seriesId),
    await addEpisode(seriesId),
    await addEpisode(seriesId),
  ] as [string, string, string];
  await letIn(projectId, ed, "editor");
  await letIn(projectId, vic, "viewer");
  return { projectId, seriesId, episodes };
};
const makeAsset = (person: Person, projectId: string | null) =>
  server.services.assets.create({
    ...{ ownerId: person.userId, projectId, kind: "video", name: "a.mp4", status: "ready" },
    ...{ source: "upload", mime: "video/mp4", durationMs: 10_000, hasAudio: true },
    ...{ width: 640, height: 360 },
  } as Parameters<Assets["create"]>[0]);
let nextStart = 0;
const place = (person: Person, projectId: string, asset: Awaited<ReturnType<typeof makeAsset>>) => {
  const clip = { id: newId("clip"), type: "video", assetId: asset.id };
  const ops = [
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { ...clip, startMs: 1000 * nextStart++, durationMs: 1000 },
    },
  ].map((op) => Op.parse(op));
  return person("POST", `/api/projects/${projectId}/commits`, { label: "Add", ops });
};
const reads = async (person: Person, assetId: string) =>
  (await person("GET", `/api/assets/${assetId}`)).status === 200;
const addTitle = (person: Person, projectId: string, text: string) =>
  person("POST", `/api/projects/${projectId}/commits`, {
    label: "Title",
    ops: [
      {
        ...{ type: "clip.add", trackId: "trk_overlay" },
        clip: { id: newId("clip"), type: "text", text, startMs: 0, durationMs: 1000 },
      },
    ],
  });
async function listen(person: Person, projectId: string) {
  const response = await server.app.request(`/api/events?projectId=${projectId}`, {
    headers: { cookie: person.cookie },
  });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let [seen, isOver] = ["", false];
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += value;
    }
    isOver = true;
  })().catch(() => {});
  await until(async () => seen.includes("event: hello"));
  return { text: () => seen, isOver: () => isOver, stop: () => reader.cancel() };
}

test("a filled database from before series migrates, and its projects stay as they are", async () => {
  const folder = mkdtempSync(join(tmpdir(), "picassio-test-series-"));
  const old = join(folder, "drizzle");
  cpSync(new URL("../drizzle", import.meta.url), old, { recursive: true });
  const path = join(old, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(path, "utf8"));
  const at = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_series"));
  expect(at).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, at);
  writeFileSync(path, JSON.stringify(journal));
  const fill = sql`
    with u as (insert into "user" (id, name, email) values ('u1', 'Ana', 'a@example.com') returning id)
    insert into projects (id, owner_id, name, doc, deleted_at)
    select 'prj_old' || n, u.id, 'Old ' || n, '{}', case when n % 5 = 0 then now() end
    from u, generate_series(1, 2000) n`;
  const look = sql`select count(*)::int as n, count(series_id)::int as episodes,
    count(deleted_at)::int as gone from projects`;
  const same = { rows: [{ n: 2000, episodes: 0, gone: 400 }] };

  if (REAL) {
    const name = `series_${crypto.randomUUID().slice(0, 8)}`;
    const main = new pg.Client(REAL);
    await main.connect();
    await main.query(`create database ${name}`);
    const url = Object.assign(new URL(REAL), { pathname: `/${name}` }).href;
    try {
      const before = new pg.Client(url);
      await before.connect();
      await migrate(drizzle(before), { migrationsFolder: old });
      await drizzle(before).execute(fill);
      await before.end();
      const now = await openDatabase({ url });
      expect(await now.db.execute(look)).toMatchObject(same);
      await now.close();
    } finally {
      await main.query(`drop database if exists ${name} with (force)`);
      await main.end();
    }
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const lite = await PGlite.create(join(folder, "postgres"));
    await migrate(drizzle(lite), { migrationsFolder: old });
    await drizzle(lite).execute(fill);
    await lite.close();
    const now = await openDatabase({ dir: folder });
    expect(await now.db.execute(look)).toMatchObject(same);
    await now.close();
  }
  rmSync(folder, { recursive: true, force: true });
}, 90_000);

test("a project has several series, each with seasons and episodes of its own", async () => {
  const projectId = await newProject();
  const [tides, birds] = [await newSeries(projectId), await newSeries(projectId, "Birds")];
  await ok(
    ana("POST", `/api/projects/${projectId}/commits`, {
      label: "Square",
      ops: [{ type: "project.update", canvas: { width: 1080, height: 1080 } }],
    }),
  );
  const first = await ok(ana("POST", `/api/series/${tides}/episodes`, { name: "Low" }));
  expect(first).toMatchObject({ name: "Low", season: 1, episodeNo: 1, durationMs: 0 });
  // The shape of the project, and then of the newest episode.
  expect(first.canvas).toMatchObject({ width: 1080, height: 1080 });
  const second = await addEpisode(tides, { season: 2 });
  const third = await addEpisode(tides);
  const bird = await addEpisode(birds);
  expect(await places(tides)).toEqual({ [first.id]: "1.1", [second]: "2.1", [third]: "2.2" });
  expect(await places(birds)).toEqual({ [bird]: "1.1" });
  expect((await list(ana, projectId)).map((one) => one.id)).toEqual([tides, birds]);

  await ok(ana("PATCH", `/api/series/${tides}`, { name: "High tides" }));
  const episode = await ok(ana("GET", `/api/projects/${second}`));
  expect(episode).toMatchObject({ seriesId: tides, role: "owner" });
  expect(await ok(ana("GET", `/api/series/${tides}`))).toMatchObject({
    ...{ name: "High tides", project: { id: projectId, role: "owner" } },
  });
  // Not among the projects, and no place for a series of its own.
  const all = (await ok(ana("GET", "/api/projects"))).map((one: { id: string }) => one.id);
  expect(all).toContain(projectId);
  expect(all.filter((id: string) => [first.id, second, third, bird].includes(id))).toEqual([]);
  const nested = await ana("POST", `/api/projects/${second}/series`, { name: "x" });
  expect([nested.status, nested.body.error.code]).toEqual([409, "is_episode"]);
  // A copy of an episode is an ordinary project.
  const copy = await ok(ana("POST", `/api/projects/${second}/duplicate`));
  expect(copy.seriesId).toBeNull();
});

test("moving episodes keeps every number whole, also of those in the bin", async () => {
  const seriesId = await newSeries(await newProject());
  const [a, b, c, d] = [
    await addEpisode(seriesId),
    await addEpisode(seriesId),
    await addEpisode(seriesId),
    await addEpisode(seriesId),
  ];
  const before = await ok(ana("GET", `/api/projects/${d}`));
  await ok(move(seriesId, d, 1, a));
  expect(await places(seriesId)).toEqual({ [d]: "1.1", [a]: "1.2", [b]: "1.3", [c]: "1.4" });
  // A new number is no edit.
  expect((await ok(ana("GET", `/api/projects/${d}`))).updatedAt).toBe(before.updatedAt);

  await ok(ana("DELETE", `/api/projects/${a}`));
  await ok(move(seriesId, c, 1, d));
  expect(await places(seriesId)).toEqual({ [c]: "1.1", [d]: "1.3", [b]: "1.4" });
  expect((await places(seriesId))[a]).toBeUndefined();
  const next = await addEpisode(seriesId);
  await ok(ana("POST", `/api/projects/${a}/restore`));
  expect(await orderOf(seriesId)).toEqual([c, a, d, b, next]);

  await ok(move(seriesId, a, 2, null));
  await ok(move(seriesId, b, 2, a));
  expect(await places(seriesId)).toEqual({
    ...{ [c]: "1.1", [d]: "1.2", [next]: "1.3" },
    ...{ [b]: "2.1", [a]: "2.2" },
  });
  // The neighbour went to another season meanwhile.
  expect((await move(seriesId, c, 1, a)).status).toBe(409);
  const other = await newSeries(await newProject());
  expect((await move(other, c, 1, null)).status).toBe(404);
  expect((await move(seriesId, c, 0, null)).status).toBe(400);
  await expect(
    db().execute(sql`update projects set season = null where id = ${c}`),
  ).rejects.toThrow();
});

test("changes at the same time end in a valid order", async () => {
  const seriesId = await newSeries(await newProject());
  const ids = await Promise.all(Array.from({ length: 6 }, () => addEpisode(seriesId)));
  expect(Object.values(await places(seriesId))).toEqual(["1.1", "1.2", "1.3", "1.4", "1.5", "1.6"]);
  for (let round = 0; round < 5; round++) {
    const order = await orderOf(seriesId);
    const [first, second] = [order[0]!, order[1]!];
    const answers = await Promise.all([
      move(seriesId, order[5]!, 1, first),
      move(seriesId, second, 1, null),
      move(seriesId, order[3]!, 2, null),
      addEpisode(seriesId, { season: 1 }).then(() => ({ status: 200 })),
    ]);
    expect(answers.map((one) => one.status)).toEqual([200, 200, 200, 200]);
    // Both moves counted.
    const after = await orderOf(seriesId);
    expect(after.indexOf(order[5]!)).toBeLessThan(after.indexOf(first));
    const one = (await placesIn(seriesId))[1]!;
    expect(one).toEqual(one.map((_, i) => i + 1));
    await ok(move(seriesId, order[3]!, 1, null));
  }
  expect(new Set(await orderOf(seriesId)).size).toBe(ids.length + 5);
});
const placesIn = async (seriesId: string) => {
  const seasons: Record<number, number[]> = {};
  for (const place of Object.values(await places(seriesId))) {
    const [season, no] = place.split(".").map(Number) as [number, number];
    seasons[season] = [...(seasons[season] ?? []), no];
  }
  return seasons;
};

test("each episode has its own undo", async () => {
  const { projectId, episodes } = await shared();
  const [a, b] = episodes;
  const clips = async (id: string) =>
    (await ok(ana("GET", `/api/projects/${id}`))).doc.tracks.flatMap(
      (track: { clips: unknown[] }) => track.clips,
    ).length;
  for (const id of [a, b, projectId]) await ok(addTitle(ana, id, "Hi"));
  await ok(ana("POST", `/api/projects/${a}/undo`, {}));
  expect(await Promise.all([a, b, projectId].map(clips))).toEqual([0, 1, 1]);
});

test("the people of the project are those of its episodes, with the same rights", async () => {
  const { projectId, seriesId, episodes } = await shared();
  const [a, b] = episodes;
  const rename = { name: "New" };
  const tries: [string, string, unknown, "read" | "edit" | "own"][] = [
    ["GET", `/projects/${a}`, undefined, "read"],
    ["GET", `/projects/${a}/people`, undefined, "read"],
    ["GET", `/projects/${projectId}/series`, undefined, "read"],
    ["GET", `/series/${seriesId}`, undefined, "read"],
    ["PATCH", `/projects/${a}`, rename, "edit"],
    ["POST", `/projects/${projectId}/series`, rename, "edit"],
    ["PATCH", `/series/${seriesId}`, rename, "edit"],
    ["POST", `/series/${seriesId}/episodes`, {}, "edit"],
    ["POST", `/series/${seriesId}/episodes/${b}/move`, { season: 1, before: a }, "edit"],
    ["DELETE", `/projects/${a}`, undefined, "own"],
    ["POST", `/projects/${a}/restore`, undefined, "own"],
    ["DELETE", `/series/${seriesId}`, undefined, "own"],
    ["POST", `/series/${seriesId}/restore`, undefined, "own"],
  ];
  const people = { own: [ana], edit: [ana, ed], read: [ana, ed, vic] };
  for (const [method, path, body, needs] of tries) {
    for (const person of [eve, vic, ed, ana]) {
      const answer = await person(method, `/api${path}`, body);
      const inside = people[needs].includes(person);
      const refused = person === eve || path.endsWith("/restore") ? 404 : 403;
      const name = `${method} ${path} ${["ana", "ed", "vic", "eve"][[ana, ed, vic, eve].indexOf(person)]}`;
      expect([name, inside ? answer.status < 300 : answer.status]).toEqual([
        name,
        inside ? true : refused,
      ]);
    }
  }
  // What an editor adds belongs to the owner.
  const made = await addEpisode(seriesId, {}, ed);
  expect(await ok(ed("GET", `/api/projects/${made}`))).toMatchObject({
    ...{ ownerId: ana.userId, role: "editor" },
  });
  expect((await ok(vic("GET", `/api/projects/${a}/people`))).people).toHaveLength(3);
  // Only the project lets people in.
  const [who, theirs] = [`/api/projects/${a}/people/${ed.userId}`, `/api/projects/${a}/invites`];
  const answers = [
    await ana("POST", theirs, { email: "x@example.com", role: "viewer" }),
    await ana("PATCH", who, { role: "viewer" }),
    await ana("DELETE", who),
    await ed("DELETE", who),
  ];
  expect(answers.map((one) => one.body.error.code)).toEqual(Array(4).fill("is_episode"));
});

test("a change of role and a removal reach open episodes and the work in them", async () => {
  const { projectId, episodes } = await shared();
  const [a, b, c] = episodes;
  const { jobs, runs } = server.services;
  const own = { ownerId: ed.userId, projectId: a };
  let started = 0;
  const wait = (signal: AbortSignal) =>
    new Promise<undefined>((_, reject) => {
      started++;
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  jobs.handle("series.waits", ({ signal }) => wait(signal), { waits: true });
  runs.handle("series-forever", ({ signal }) => wait(signal));
  await jobs.start(1);
  const work = async () => {
    const job = await jobs.enqueue({ type: "series.waits", ...own, payload: {} });
    const run = await runs.create({
      ...{ ...own, input: {}, budgetUsd: 1, maxParallel: 1 },
      tasks: [{ key: "a", kind: "series-forever", title: "A" }],
    });
    return { job, run };
  };
  const stopped = async ({ job, run }: Awaited<ReturnType<typeof work>>) => {
    await until(async () => {
      const [one] = await db().select().from(jobTable).where(eq(jobTable.id, job.id));
      const [two] = await db().select().from(runTable).where(eq(runTable.id, run.id));
      return one!.status === "cancelled" && two!.status === "cancelled";
    });
  };
  const person = `/api/projects/${projectId}/people/${ed.userId}`;

  let going = await work();
  await until(async () => started === 2);
  const page = await listen(ed, a);
  await ok(ana("PATCH", person, { role: "viewer" }));
  await until(async () => page.text().includes("event: project.access"));
  await stopped(going);
  expect((await addTitle(ed, a, "x")).status).toBe(403);
  expect(await status(ed, a)).toBe(200);
  await ok(ana("PATCH", person, { role: "editor" }));

  going = await work();
  await until(async () => started === 4);
  const upload = await makeAsset(ed, b);
  const other = await listen(vic, a);
  const his = await newProject(ed, "Own");
  await ok(place(ed, his, upload));
  const importing = await jobs.enqueue({
    ...{ type: "asset.ingest", ownerId: ed.userId, projectId: c },
    payload: { assetId: "x", path: "x" },
  });
  await ok(ana("DELETE", person));
  await until(async () => page.isOver());
  await stopped(going);
  expect(other.isOver()).toBe(false);
  await other.stop();
  expect(await Promise.all([projectId, a, b, c].map((id) => status(ed, id)))).toEqual(
    Array(4).fill(404),
  );
  // What they added stays with the owner, and works on in their own project.
  const [row] = await db().select().from(assetTable).where(eq(assetTable.id, upload.id));
  expect(row!.ownerId).toBe(ana.userId);
  expect(await reads(ed, upload.id)).toBe(true);
  const [moved] = await db().select().from(jobTable).where(eq(jobTable.id, importing.id));
  expect(moved).toMatchObject({ ownerId: ana.userId, cancelRequested: false });
});

test("a removal waits for an edit of an episode that is under way", async () => {
  const { projectId, episodes } = await shared();
  let removed: Promise<unknown> | undefined;
  let isRemoved = false;
  const remove = () => ana("DELETE", `/api/projects/${projectId}/people/${ed.userId}`);
  await db().transaction(async (tx) => {
    expect(await requireRight(tx, ed.userId, episodes[0], "edit")).toBe("editor");
    // Only real Postgres has a second connection that can wait.
    if (!REAL) return;
    removed = remove().then(() => {
      isRemoved = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(isRemoved).toBe(false);
  });
  await (removed ?? remove());
  await expect(requireRight(db(), ed.userId, episodes[0], "read")).rejects.toThrow("not found");
});

test("a removal finds work whose row is being changed just then", async () => {
  const { projectId, episodes } = await shared();
  const { jobs } = server.services;
  const own = { ownerId: ed.userId, projectId: episodes[1] };
  const job = await jobs.enqueue({ type: "nobody", ...own, payload: {} });
  const its = eq(jobTable.id, job.id);
  let removed: Promise<unknown> | undefined;
  const remove = () => ana("DELETE", `/api/projects/${projectId}/people/${ed.userId}`);
  await db().transaction(async (tx) => {
    await tx.update(jobTable).set({ progress: 0.5 }).where(its);
    // Only real Postgres has a second connection that can wait.
    if (!REAL) return;
    removed = remove();
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await (removed ?? remove());
  const [row] = await db().select().from(jobTable).where(its);
  expect(row).toMatchObject({ progress: 0.5, cancelRequested: true });
});

test("files reach the people of the project, whichever episode they are in", async () => {
  const projectId = await newProject();
  const seriesId = await newSeries(projectId);
  const [a, b] = [await addEpisode(seriesId), await addEpisode(seriesId)];
  const [early, late, secret] = [
    await makeAsset(ana, null),
    await makeAsset(ana, null),
    await makeAsset(ana, null),
  ];
  await ok(place(ana, a, early));
  await letIn(projectId, ed, "editor");
  await letIn(projectId, vic, "viewer");
  await ok(place(ana, b, late));
  for (const person of [ed, vic]) {
    expect(await Promise.all([early, late, secret].map(({ id }) => reads(person, id)))).toEqual([
      ...[true, true, false],
    ]);
  }
  expect(await reads(eve, early.id)).toBe(false);
  // An editor uses what is in the project or another episode, and nothing else of the owner's.
  const logo = await makeAsset(ana, a);
  await ok(place(ed, b, logo));
  expect((await place(ed, b, secret)).status).toBe(422);
  await expect(
    server.services.projects.commit({
      ...{ projectId: b, ownerId: ed.userId, author: "user", label: "Add" },
      ops: [Op.parse({ type: "asset.add", asset: AssetRef.parse(Assets.ref(secret)) })],
    }),
  ).rejects.toThrow("not in this project");
  // It stays there when the episode it came from is gone for good.
  await ok(ana("DELETE", `/api/projects/${a}`));
  await db()
    .update(projectTable)
    .set({ deletedAt: daysAgo(8) })
    .where(eq(projectTable.id, a));
  await server.services.projects.purge();
  expect(await status(ana, a)).toBe(404);
  expect(await reads(vic, logo.id)).toBe(true);
});

test("a file in two episodes stays readable when the one it was added in goes to the bin", async () => {
  for (const person of [ana, ed]) {
    limits();
    const { episodes } = await shared();
    const [first, second] = episodes;
    const his = await makeAsset(ed, first);
    await ok(place(person, second, his));
    const all = () => Promise.all([ana, ed, vic].map((one) => reads(one, his.id)));
    expect(await all()).toEqual([true, true, true]);
    await ok(ana("DELETE", `/api/projects/${first}`));
    expect(await all()).toEqual([true, true, true]);
  }
});

test("a clip is copied from an episode also after the length of its file was corrected", async () => {
  const { episodes } = await shared();
  const file = await makeAsset(ed, episodes[0]);
  await ok(place(ed, episodes[0], file));
  await db().update(assetTable).set({ durationMs: 9_900 }).where(eq(assetTable.id, file.id));
  await ok(place(ed, episodes[1], file));
  const wrong = await place(ed, episodes[2], { ...file, durationMs: 9_000 });
  expect(wrong.status).toBe(422);
});

test("a person who joins while episodes are added misses none of the files", async () => {
  for (let round = 0; round < 8; round++) {
    const projectId = await newProject();
    const seriesId = await newSeries(projectId);
    const assets = await Promise.all(Array.from({ length: 4 }, () => makeAsset(ana, null)));
    const adding = assets.map(async (asset) => ok(place(ana, await addEpisode(seriesId), asset)));
    await Promise.all([letIn(projectId, vic, "viewer"), ...adding]);
    const seen = await Promise.all(assets.map(({ id }) => reads(vic, id)));
    expect(seen).toEqual(Array(4).fill(true));
    limits();
  }
});

test("a key for one project stays in exactly that one", async () => {
  const { projectId, seriesId, episodes } = await shared();
  const [a, b] = episodes;
  const keyFor = async (only?: string) => {
    const body = { name: "k", scopes: ["read", "edit"], projectId: only };
    const { key } = await ok(ana("POST", "/api/api-keys", body));
    return async (method: string, path: string, json?: unknown) => {
      const response = await server.app.request(`/api${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(json !== undefined && { "content-type": "application/json" }),
        },
        ...(json !== undefined && { body: JSON.stringify(json) }),
      });
      return { status: response.status, body: await response.json() };
    };
  };
  const [parent, episode, all] = [await keyFor(projectId), await keyFor(a), await keyFor()];
  const seen = async (key: typeof all, ids: string[]) =>
    Promise.all(ids.map(async (id) => (await key("GET", `/projects/${id}`)).status));
  const ids = [projectId, a, b];
  expect(await seen(parent, ids)).toEqual([200, 404, 404]);
  expect(await seen(episode, ids)).toEqual([404, 200, 404]);
  expect(await seen(all, ids)).toEqual([200, 200, 200]);
  const names = async (key: typeof all) =>
    (await key("GET", "/projects")).body.map((one: { id: string }) => one.id);
  expect(await names(parent)).toEqual([projectId]);
  expect(await names(episode)).toEqual([a]);
  for (const key of [parent, episode]) {
    for (const [method, path, body] of [
      ["GET", `/projects/${projectId}/series`],
      ["POST", `/projects/${projectId}/series`, { name: "x" }],
      ["GET", `/series/${seriesId}`],
      ["GET", "/series/removed"],
      ["PATCH", `/series/${seriesId}`, { name: "x" }],
      ["DELETE", `/series/${seriesId}`],
      ["POST", `/series/${seriesId}/restore`],
      ["POST", `/series/${seriesId}/episodes`, {}],
      ["POST", `/series/${seriesId}/episodes/${a}/move`, { season: 1, before: null }],
    ] as const) {
      const answer = await key(method, path, body);
      expect([path, answer.status, answer.body.error.code]).toEqual([path, 403, "one_project"]);
    }
  }
  expect((await all("GET", `/series/${seriesId}`)).body.episodes).toHaveLength(3);
});

test("the bin takes a project, a series, or an episode, and gives back exactly what it took", async () => {
  const { projectId, seriesId, episodes } = await shared();
  const [a, b, c] = episodes;
  const there = async (person = ed) =>
    (await Promise.all([a, b, c].map((id) => status(person, id)))).map((one) => one === 200);
  const removed = async (path: string) =>
    (await ok(ana("GET", `/api/${path}/removed`)))
      .map((one: { id: string }) => one.id)
      .filter((id: string) => [projectId, seriesId, a, b, c].includes(id));

  await ok(ana("DELETE", `/api/projects/${b}`));
  const page = await listen(ed, a);
  await ok(ana("DELETE", `/api/series/${seriesId}`));
  await until(async () => page.isOver());
  expect([await there(), await there(ana)]).toEqual([Array(3).fill(false), Array(3).fill(false)]);
  expect(await list(ed, projectId)).toEqual([]);
  expect((await ana("GET", `/api/series/${seriesId}`)).status).toBe(404);
  expect((await ana("POST", `/api/series/${seriesId}/episodes`, {})).status).toBe(404);
  // An episode comes back with its series, so it is not offered on its own.
  expect([await removed("projects"), await removed("series")]).toEqual([[], [seriesId]]);
  const alone = await ana("POST", `/api/projects/${b}/restore`);
  expect([alone.status, alone.body.error.code]).toEqual([409, "series_removed"]);

  await ok(ana("DELETE", `/api/projects/${projectId}`));
  expect([await removed("projects"), await removed("series")]).toEqual([[projectId], []]);
  const early = await ana("POST", `/api/series/${seriesId}/restore`);
  expect([early.status, early.body.error.code]).toEqual([409, "project_removed"]);
  await ok(ana("POST", `/api/projects/${projectId}/restore`));
  expect(await there()).toEqual([false, false, false]);
  await ok(ana("POST", `/api/series/${seriesId}/restore`));
  expect(await there()).toEqual([true, false, true]);
  expect(await ok(ana("GET", "/api/projects/removed"))).toContainEqual(
    expect.objectContaining({ id: b, seriesName: "Tides", season: 1, episodeNo: 2 }),
  );

  await ok(ana("DELETE", `/api/projects/${projectId}`));
  expect(await there()).toEqual([false, false, false]);
  await ok(ana("POST", `/api/projects/${projectId}/restore`));
  expect(await there()).toEqual([true, false, true]);
  await ok(ana("POST", `/api/projects/${b}/restore`));
  expect(await places(seriesId)).toEqual({ [a]: "1.1", [b]: "1.2", [c]: "1.3" });
  expect((await ed("POST", `/api/projects/${b}/restore`)).status).toBe(404);
});

const exists = async (table: typeof projectTable | typeof seriesTable, id: string) =>
  !!(await db().$count(table as typeof projectTable, eq(table.id, id)));

test("emptying the bin takes episodes, then their series, then the project, and waits for exports", async () => {
  const { projects, assets } = server.services;
  const { projectId, seriesId, episodes } = await shared();
  const [a, b, c] = episodes;
  const old = await newSeries(projectId, "Old");
  const gone = await addEpisode(old);
  const his = await makeAsset(ed, a);
  await ok(place(ed, a, his));
  const copy = (await ok(ana("POST", `/api/projects/${a}/duplicate`))).id;
  const [busy] = await db()
    .insert(jobTable)
    .values({
      ...{ id: newId("tsk"), type: "export", ownerId: ana.userId, projectId: b },
      ...{ payload: { snapshot: "exports/x.json" }, status: "failed" },
    })
    .returning();

  // Six days are not enough.
  await db()
    .update(seriesTable)
    .set({ deletedAt: daysAgo(6) })
    .where(eq(seriesTable.id, old));
  await projects.purge();
  expect([await exists(projectTable, gone), await exists(seriesTable, old)]).toEqual([true, true]);
  // A series alone, in a project that stays.
  await db()
    .update(seriesTable)
    .set({ deletedAt: daysAgo(8) })
    .where(eq(seriesTable.id, old));
  expect((await ana("POST", `/api/series/${old}/restore`)).status).toBe(404);
  await projects.purge();
  expect([await exists(projectTable, gone), await exists(seriesTable, old)]).toEqual([
    ...[false, false],
  ]);

  // The project was removed last, but says nothing about episodes removed before it.
  await db()
    .update(projectTable)
    .set({ deletedAt: daysAgo(8) })
    .where(eq(projectTable.id, c));
  await db()
    .update(projectTable)
    .set({ deletedAt: daysAgo(3) })
    .where(eq(projectTable.id, projectId));
  await projects.purge();
  const left = () =>
    Promise.all([
      ...[a, b, c, projectId].map((id) => exists(projectTable, id)),
      exists(seriesTable, seriesId),
    ]);
  expect(await left()).toEqual([true, true, false, true, true]);
  await db()
    .update(projectTable)
    .set({ deletedAt: daysAgo(8) })
    .where(eq(projectTable.id, projectId));
  await assets.rehome();
  await projects.purge();
  expect(await left()).toEqual([false, true, false, true, true]);
  await db().delete(jobTable).where(eq(jobTable.id, busy!.id));
  await projects.purge();
  expect(await left()).toEqual([false, false, false, false, false]);

  // Ed's file went back to Ed, and works on in Ana's copy.
  const [row] = await db().select().from(assetTable).where(eq(assetTable.id, his.id));
  expect(row).toMatchObject({ ownerId: ed.userId, projectId: null });
  expect(await reads(ana, his.id)).toBe(true);
  expect(await status(ana, copy)).toBe(200);
});

test("a project with many episodes does not hold up the bin of others", async () => {
  const { projects } = server.services;
  const [large, small] = [await newProject(), await newProject(eve)];
  const seriesId = await newSeries(large);
  const [one] = await db()
    .select()
    .from(projectTable)
    .where(eq(projectTable.id, await addEpisode(seriesId)));
  await db()
    .insert(projectTable)
    .values(
      Array.from({ length: 59 }, (_, i) => ({
        ...{ ...one!, id: newId("prj"), episodeNo: i + 2 },
      })),
    );
  const remove = (id: string, days: number) =>
    db()
      .update(projectTable)
      .set({ deletedAt: daysAgo(days) })
      .where(eq(projectTable.id, id));
  await remove(large, 9);
  await remove(small, 8);
  const episodes = () => db().$count(projectTable, eq(projectTable.seriesId, seriesId));
  await projects.purge();
  expect([await exists(projectTable, small), await episodes()]).toEqual([false, 11]);
  await projects.purge();
  expect([await exists(projectTable, large), await exists(seriesTable, seriesId)]).toEqual([
    ...[false, false],
  ]);
});

test("the clean-up keeps files that an episode uses, and gives back none of a member", async () => {
  const { assets } = server.services;
  const { episodes } = await shared();
  const [lent, his] = [await makeAsset(ed, null), await makeAsset(ed, episodes[0])];
  await ok(place(ed, episodes[0], lent));
  await ok(ed("DELETE", `/api/assets/${lent.id}`));
  await db()
    .update(assetTable)
    .set({ deletedAt: daysAgo(8) })
    .where(eq(assetTable.id, lent.id));
  await assets.rehome();
  await assets.purge();
  expect(await db().$count(assetTable, eq(assetTable.id, lent.id))).toBe(1);
  // Ed is in the project that the series is in, so the file is not without its person.
  const [row] = await db().select().from(assetTable).where(eq(assetTable.id, his.id));
  expect(row!.ownerId).toBe(ed.userId);
});

test("closing an account takes its series, and leaves what others were given", async () => {
  const [max, kim] = [await server.signUp("max"), await server.signUp("kim")];
  const gone = async ({ userId }: Person) => {
    await server.services.accounts.finishAll();
    return !(await db().$count(user, eq(user.id, userId)));
  };
  const close = (person: Person) =>
    ok(person("POST", "/api/account/delete", { password: "correct horse battery" }));
  const { projectId, seriesId, episodes } = await shared();
  await letIn(projectId, max, "editor");
  const [added, lent] = [await makeAsset(max, episodes[0]), await makeAsset(max, null)];
  await ok(place(max, episodes[1], lent));
  const removed = await newSeries(projectId, "Removed");
  await ok(place(max, await addEpisode(removed), await makeAsset(max, null)));
  await ok(ana("DELETE", `/api/series/${removed}`));

  // Max also has a series, in which Kim has put a file.
  const theirs = await newProject(max);
  const own = (await ok(max("POST", `/api/projects/${theirs}/series`, { name: "Mine" }))).id;
  const episode = await addEpisode(own, {}, max);
  await db().execute(
    sql`insert into project_members (project_id, user_id, role) values (${theirs}, ${kim.userId}, 'editor')`,
  );
  const kims = await makeAsset(kim, null);
  await ok(place(kim, episode, kims));
  const page = await listen(kim, episode);
  expect(await ok(max("GET", "/api/account"))).toMatchObject({
    ...{ projects: 1, episodes: 1, others: 1, staying: 3 },
  });

  await close(max);
  await until(async () => page.isOver());
  expect(await status(kim, episode)).toBe(404);
  await until(() => gone(max));
  expect([await exists(projectTable, episode), await exists(seriesTable, own)]).toEqual([
    ...[false, false],
  ]);
  expect(await reads(kim, kims.id)).toBe(true);
  for (const { id } of [added, lent]) {
    const [row] = await db().select().from(assetTable).where(eq(assetTable.id, id));
    expect(row!.ownerId).toBe(ana.userId);
    expect(await reads(vic, id)).toBe(true);
  }
  expect(await orderOf(seriesId)).toEqual(episodes);
  expect(await db().$count(projectAssets, eq(projectAssets.assetId, lent.id))).toBe(1);
}, 60_000);
