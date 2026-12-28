import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Clip, type ProjectDoc } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { Assets } from "../src/assets/service.ts";
import { assets as assetTable } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";
import { randomProject } from "./random-project.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
type Person = Awaited<ReturnType<Server["signUp"]>>;
let server: Server;
let ana: Person;
let dir: string;
const FILES = [
  {
    name: "film.mp4",
    mime: "video/mp4",
    args: ["-i", "testsrc=s=160x90:d=8:r=30", "-f", "lavfi", "-i", "sine=300:d=8"],
  },
  {
    name: "photo.png",
    mime: "image/png",
    args: ["-i", "testsrc=s=64x64:d=1:r=1", "-frames:v", "1"],
  },
  { name: "song.wav", mime: "audio/wav", args: ["-i", "sine=200:d=9"] },
];

beforeAll(async () => {
  // More downloads are made here in a minute than a person may.
  PER_MINUTE.export = 1000;
  server = await testServer();
  ana = await server.signUp("ana");
  dir = mkdtempSync(join(server.services.config.DATA_DIR, "made-"));
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
  for (const { name, args } of FILES) {
    await server.services.ffmpeg.run(["-f", "lavfi", ...args, join(dir, name)]);
  }
});
afterAll(() => server.close());

/** Uploads through the API, as a browser does. */
async function upload(person: Person, path: string, name: string, mime: string) {
  const bytes = readFileSync(path);
  const started = await person("POST", "/api/assets", { name, mime, sizeBytes: bytes.length });
  const { id } = started.body.asset;
  await person("PUT", `/api/assets/${id}/upload?offset=0`, new Uint8Array(bytes));
  await person("POST", `/api/assets/${id}/upload/finish`);
  await until(
    async () => (await person("GET", `/api/assets/${id}`)).body.status === "ready",
    30_000,
  );
  return id as string;
}

async function save(person: Person, name: string, doc: ProjectDoc) {
  const { id } = (await person("POST", "/api/projects", { name })).body;
  const ops = [{ type: "doc.restore", doc }];
  const saved = await person("POST", `/api/projects/${id}/commits`, { label: "All", ops });
  expect(saved.status).toBe(200);
  const { doc: kept } = (await person("GET", `/api/projects/${id}`)).body;
  return { id: id as string, doc: kept as ProjectDoc };
}

/** Downloads the zip and unpacks it with the system's own tool, which checks every sum. */
async function unpack(person: Person, projectId: string) {
  const response = await server.app.request(`/api/projects/${projectId}/package`, {
    headers: { cookie: person.cookie },
  });
  expect(response.status).toBe(200);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(response.headers.get("content-length")).toBe(String(bytes.length));
  const folder = mkdtempSync(join(dir, "zip-"));
  writeFileSync(join(folder, "all.zip"), bytes);
  execFileSync("unzip", ["-q", "all.zip"], { cwd: folder });
  const read = (file: string) => readFileSync(join(folder, file));
  return { folder, read, json: JSON.parse(read("project.json").toString()) };
}

test("random projects survive the way out and back, in this account and in another", async () => {
  const mine = [];
  for (const { name, mime } of FILES) mine.push(await upload(ana, join(dir, name), name, mime));
  const pop = (await ana("POST", "/api/sounds/pop", {})).body.id;
  const refs = (await server.services.assets.getMany([...mine, pop], ana.userId)).map(Assets.ref);
  const ben = await server.signUp("ben");

  const first = await save(ana, "Trip / one", randomProject(1, refs));
  const { folder, read, json } = await unpack(ana, first.id);
  for (const { name } of FILES) {
    expect(read(`media/${name}`).equals(readFileSync(join(dir, name)))).toBe(true);
  }
  expect(read("timeline.otio").toString()).toContain("media/film.mp4");
  expect(read("timeline.fcpxml").toString()).toContain('src="media/film.mp4"');
  expect(read("notes.txt").toString()).toContain("project.json makes this project again");

  const refused = await ben("POST", "/api/projects/import", json);
  expect([refused.status, refused.body.error.code]).toEqual([422, "missing_media"]);
  for (const { name } of FILES) expect(refused.body.error.message).toContain(name);
  expect(refused.body.error.files.sort()).toEqual(FILES.map(({ name }) => name).sort());
  expect((await ben("GET", "/api/projects")).body).toEqual([]);

  // One file alone is the same as in the zip.
  for (const file of ["project.json", "timeline.otio", "timeline.fcpxml"]) {
    const path = `/api/projects/${first.id}/package/${file}`;
    const alone = await server.app.request(path, { headers: { cookie: ana.cookie } });
    expect(await alone.text()).toBe(read(file).toString());
    expect((await ben("GET", path)).status).toBe(404);
  }
  expect((await ana("GET", `/api/projects/${first.id}/package/notes.txt`)).status).toBe(400);

  // Under other names, because only the content counts.
  const theirs = new Map<string, string>();
  for (const [i, { name, mime }] of FILES.entries()) {
    theirs.set(mine[i]!, await upload(ben, join(folder, "media", name), `renamed-${i}`, mime));
  }
  for (let seed = 1; seed <= 25; seed++) {
    const { id, doc } = seed === 1 ? first : await save(ana, "Trip", randomProject(seed, refs));
    const file = seed === 1 ? json : (await unpack(ana, id)).json;
    const back = await ana("POST", "/api/projects/import", file);
    expect([seed, back.status]).toEqual([seed, 201]);
    expect(back.body.id).not.toBe(id);
    // Sounds of the library are one asset for each project they were added in, or for none.
    expect(back.body.doc).toEqual(doc);

    const moved = await ben("POST", "/api/projects/import", file);
    expect(moved.status).toBe(201);
    const bens = await server.services.assets.addSound(ben.userId, "pop");
    let wanted = JSON.stringify(doc).replaceAll(pop, bens.id);
    for (const [from, to] of theirs) wanted = wanted.replaceAll(from, to);
    expect(moved.body.doc).toEqual(JSON.parse(wanted));
  }
});

test("finds older media that has no saved sum, and never the media of someone else", async () => {
  const cas = await server.signUp("cas");
  const { name, mime } = FILES[1]!;
  const id = await upload(cas, join(dir, name), name, mime);
  const { assets, database } = server.services;
  const asset = await assets.get(id, cas.userId);
  expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
  await database.db.update(assetTable).set({ sha256: null }).where(eq(assetTable.id, id));
  const { doc } = await save(cas, "Old", randomProject(3, [Assets.ref(asset)]));
  const other = "ast_elsewhere";
  const file = {
    name: "Old",
    doc: JSON.parse(JSON.stringify(doc).replaceAll(id, other)),
    media: { [other]: { file: "media/x.png", sha256: asset.sha256, sizeBytes: asset.sizeBytes } },
  };
  const back = await cas("POST", "/api/projects/import", file);
  expect([back.status, back.body.doc]).toEqual([201, doc]);
  expect((await assets.get(id, cas.userId)).sha256).toBe(asset.sha256);

  // A video that a style learns from is never in a project.
  await database.db.update(assetTable).set({ source: "reference" }).where(eq(assetTable.id, id));
  expect((await cas("POST", "/api/projects/import", file)).status).toBe(422);
  await database.db.update(assetTable).set({ source: "upload" }).where(eq(assetTable.id, id));

  const dan = await server.signUp("dan");
  expect((await dan("POST", "/api/projects/import", file)).status).toBe(422);
  const mine = (await cas("GET", "/api/projects")).body[0].id;
  expect((await dan("GET", `/api/projects/${mine}/package`)).status).toBe(404);
});

test("renames media only where the project names media", async () => {
  const fay = await server.signUp("fay");
  const { name, mime } = FILES[1]!;
  const mine = await upload(fay, join(dir, name), name, mime);
  const asset = await server.services.assets.get(mine, fay.userId);
  const file = { file: "media/x.png", sha256: asset.sha256, sizeBytes: asset.sizeBytes };
  const { doc } = (await fay("POST", "/api/projects", { name: "x" })).body as { doc: ProjectDoc };
  const at = { startMs: 0, durationMs: 1000 };
  // Another program may give media any id, also one that means something else in a project.
  for (const id of ["main", "visual", "contain", "c1", "image", "photo", "1", "x"]) {
    const from = (id: string) => {
      const made = structuredClone(doc);
      made.assets = { [id]: { ...Assets.ref(asset), id } };
      made.tracks[0]!.id = "main";
      const main = [
        { type: "image", id: "c1", assetId: id, ...at },
        {
          ...{ type: "graphic", id: "c2", startMs: 1000, durationMs: 1000 },
          graphic: { template: "photo", content: { image: id, caption: "x" } },
        },
        {
          ...{ type: "graphic", id: "c3", startMs: 2000, durationMs: 1000 },
          graphic: { template: "none", content: { image: [id, { image: id, caption: "x" }] } },
        },
      ];
      made.tracks[0]!.clips = main.map((clip) => Clip.parse(clip));
      return made;
    };
    const back = await fay("POST", "/api/projects/import", {
      ...{ name: "x", doc: from(id), media: { [id]: file } },
    });
    expect([id, back.status, back.body.doc]).toEqual([id, 201, from(mine)]);
    const ops = [{ type: "clip.remove", clipIds: ["c1"] }];
    const edit = await fay("POST", `/api/projects/${back.body.id}/commits`, { label: "Cut", ops });
    expect([id, edit.status]).toEqual([id, 200]);
  }
});

test("a refused import leaves nothing, and a lost file stops only what needs it", async () => {
  const gus = await server.signUp("gus");
  const { assets, database, storage } = server.services;
  const { name, mime } = FILES[1]!;
  const lost = await upload(gus, join(dir, name), name, mime);
  const kept = await upload(gus, join(dir, name), name, mime);
  const asset = await assets.get(lost, gus.userId);
  await database.db
    .update(assetTable)
    .set({ sha256: null })
    .where(eq(assetTable.ownerId, gus.userId));
  await storage.remove([asset.files.original!]);

  const { doc } = (await gus("POST", "/api/projects", { name: "x" })).body as { doc: ProjectDoc };
  const file = { sha256: asset.sha256, sizeBytes: asset.sizeBytes, file: "media/x.png" };
  const ref = { ...Assets.ref(asset), id: "a" };
  const send = (doc: ProjectDoc, media: object) =>
    gus("POST", "/api/projects/import", { name: "x", doc, media });
  const found = await send({ ...doc, assets: { a: ref } }, { a: file });
  expect([found.status, Object.keys(found.body.doc.assets)]).toEqual([201, [kept]]);

  const before = (await gus("GET", "/api/projects")).body.length;
  const pop = { file: "media/pop.webm", sha256: "0".repeat(64), sizeBytes: 1, sound: "pop" };
  const sound = { ...ref, id: "s", kind: "audio" as const, durationMs: 100, hasAudio: true };
  const twice = structuredClone({ ...doc, assets: { s: sound } });
  twice.tracks[1]!.id = twice.tracks[0]!.id;
  expect((await send(twice, { s: pop })).status).toBe(422);
  const long = "a".repeat(65);
  const unnamed = await send({ ...doc, assets: { s: sound, [long]: ref } }, { s: pop });
  expect([unnamed.status, unnamed.body.error.code]).toEqual([400, "invalid"]);
  const many = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`m${i}`, file]));
  const manyRefs = Object.fromEntries(Object.keys(many).map((id) => [id, { ...ref, id }]));
  for (const tooMany of [await send(doc, many), await send({ ...doc, assets: manyRefs }, {})]) {
    expect([tooMany.status, tooMany.body.error.message]).toEqual([
      400,
      expect.stringContaining("up to 10000 media files"),
    ]);
  }
  expect((await gus("GET", "/api/projects")).body.length).toBe(before);
  const left = await database.db
    .select()
    .from(assetTable)
    .where(eq(assetTable.ownerId, gus.userId));
  expect(left.map(({ id }) => id).sort()).toEqual([lost, kept].sort());
});

test("downloads count as exports", async () => {
  const hal = await server.signUp("hal");
  const { id } = (await hal("POST", "/api/projects", { name: "x" })).body;
  const usual = PER_MINUTE.export;
  PER_MINUTE.export = 2;
  try {
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const headers = { cookie: hal.cookie };
      const answer = await server.app.request(`/api/projects/${id}/package`, { headers });
      await answer.arrayBuffer();
      statuses.push(answer.status);
    }
    expect(statuses).toEqual([200, 200, 429]);
    expect((await hal("GET", `/api/projects/${id}`)).status).toBe(200);
  } finally {
    PER_MINUTE.export = usual;
  }
});

test("refuses a file that is not a project, or breaks the rules of one", async () => {
  const { doc } = (await ana("POST", "/api/projects", { name: "x" })).body;
  const send = async (change: (doc: ProjectDoc) => void) => {
    const changed = structuredClone(doc);
    change(changed);
    const { status, body } = await ana("POST", "/api/projects/import", {
      ...{ name: "x", media: {}, doc: changed },
    });
    return [status, body.error?.code];
  };
  const text = (id: string) =>
    ({ type: "text", id, text: "a", startMs: 0, durationMs: 9 }) as never;
  expect(await send(() => {})).toEqual([201, undefined]);
  expect(await send((d) => Object.assign(d.canvas, { fps: 31 }))).toEqual([400, "invalid"]);
  expect(await send((d) => d.tracks[0]!.clips.push(text("a"), text("b")))).toEqual([
    422,
    "overlap",
  ]);
  expect(
    await send((d) => {
      for (const i of [0, 1]) d.tracks[i]!.clips.push(text("a"));
    }),
  ).toEqual([422, "duplicate_id"]);
  expect(await send((d) => d.tracks[3]!.clips.push(text("a")))).toEqual([422, "wrong_track"]);
  expect((await ana("POST", "/api/projects/import", { hello: 1 })).status).toBe(400);
});

test("sends a large file as it is read, and stops reading when the person leaves", async () => {
  const eve = await server.signUp("eve");
  const { name, mime } = FILES[1]!;
  const id = await upload(eve, join(dir, name), name, mime);
  const { storage, assets } = server.services;
  const doc = randomProject(5, [Assets.ref(await assets.get(id, eve.userId))]);
  const { id: projectId } = await save(eve, "Large", doc);
  const MB = 1024 * 1024;
  let made = 0;
  const source = Readable.from(
    (async function* () {
      for (; made < 5000; made++) yield Buffer.alloc(MB);
    })(),
    { objectMode: false, highWaterMark: MB },
  );
  const size = vi.spyOn(storage, "size").mockResolvedValue(5000 * MB);
  const read = vi.spyOn(storage, "read").mockReturnValue(source);
  try {
    const response = await server.app.request(`/api/projects/${projectId}/package`, {
      headers: { cookie: eve.cookie },
    });
    expect(Number(response.headers.get("content-length"))).toBeGreaterThan(5000 * MB);
    const reader = response.body!.getReader();
    let received = 0;
    while (received < 50 * MB) received += (await reader.read()).value!.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(made).toBeLessThan(60);
    await reader.cancel();
    expect(source.destroyed).toBe(true);
  } finally {
    size.mockRestore();
    read.mockRestore();
  }
});
