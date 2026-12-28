import { afterAll, beforeAll, expect, test } from "vitest";
import { Assets } from "../src/assets/service.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
}, 60_000);
afterAll(() => server.close());

const newProject = async () => (await ana("POST", "/api/projects", { name: "p" })).body.id;
const louder = { type: "project.update", masterGainDb: 3 };
const revisionOf = async (id: string) => (await ana("GET", `/api/projects/${id}`)).body.revision;

test("a misspelled field is refused by name, and nothing happens", async () => {
  const id = await newProject();
  const commits = `/api/projects/${id}/commits`;
  const edit = { label: "x", ops: [louder] };
  const wrong: [string, object, string][] = [
    ["/api/api-keys", { name: "k", scopes: ["read"], monthlyLimit: 5 }, "monthlyLimit"],
    ["/api/projects", { name: "p", canvas: { widht: 100 } }, "widht"],
    [commits, { ...edit, baseRevison: 0 }, "baseRevison"],
    [commits, { ...edit, ops: [{ ...louder, masterGain: 1 }] }, "masterGain"],
    [
      commits,
      { ...edit, ops: [{ type: "track.update", trackId: "trk_main", patch: { mute: true } }] },
      "mute",
    ],
    [`/api/projects/${id}/undo`, { group: "g" }, "group"],
    [`/api/projects/${id}/redo`, { group: "g" }, "group"],
    [`/api/projects/${id}/exports`, { format: "mp4", height: 720 }, "height"],
    ["/api/smart/reframe", { projectId: id, inputs: {} }, "inputs"],
    ["/api/smart/reframe", { projectId: id, input: { shape: "1:1" } }, "shape"],
    ["/api/runs/run_x/resume", { budget: 5 }, "budget"],
    ["/api/generate/ast_x/transcript", { lang: "en" }, "lang"],
  ];
  for (const [path, body, field] of wrong) {
    const answer = await ana("POST", path, body);
    expect([path, answer.status]).toEqual([path, 400]);
    expect(answer.body.error.message).toContain(`"${field}"`);
  }
  expect((await ana("GET", "/api/api-keys")).body).toEqual([]);
  expect(await revisionOf(id)).toBe(0);
});

test("an edit cannot be based on a revision that does not exist yet", async () => {
  const id = await newProject();
  const save = (baseRevision: number) =>
    ana("POST", `/api/projects/${id}/commits`, { label: "x", ops: [louder], baseRevision });
  const early = await save(1);
  expect([early.status, early.body.error.code]).toEqual([400, "invalid"]);
  expect(early.body.error.message).toContain("revision 0");
  expect((await save(0)).status).toBe(200);
  expect((await save(1)).status).toBe(200);
});

test("a file is added as it is stored, or not at all", async () => {
  const id = await newProject();
  const film = {
    kind: "video",
    name: "Film",
    status: "ready",
    source: "upload",
    mime: "video/mp4",
    durationMs: 5000,
    width: 640,
    height: 360,
    hasAudio: true,
  } as const;
  const { assets } = server.services;
  const bob = await server.signUp("bob");
  const asset = Assets.ref(await assets.create({ ...film, ownerId: ana.userId }));
  const theirs = Assets.ref(await assets.create({ ...film, ownerId: bob.userId }));
  const lesson = await assets.create({ ...film, source: "reference", ownerId: ana.userId });
  const save = (op: object) =>
    ana("POST", `/api/projects/${id}/commits`, { label: "Add", ops: [op] });
  const { doc } = (await ana("GET", `/api/projects/${id}`)).body;
  for (const wrong of [
    { ...asset, id: "ast_made_up" },
    { ...asset, durationMs: 60_000 },
    { ...asset, kind: "audio" },
    theirs,
    Assets.ref(lesson),
  ]) {
    const restored = { ...doc, assets: { [wrong.id]: wrong } };
    for (const op of [
      { type: "asset.add", asset: wrong },
      { type: "doc.restore", doc: restored },
    ]) {
      const answer = await save(op);
      expect([answer.status, answer.body.error?.code]).toEqual([422, "wrong_file"]);
    }
  }
  expect(await revisionOf(id)).toBe(0);
  expect((await save({ type: "asset.add", asset })).status).toBe(200);
  // What the project already has stays usable, whatever became of the file.
  await assets.update(asset.id, { durationMs: 4000 });
  const same = (await ana("GET", `/api/projects/${id}`)).body.doc;
  expect((await save({ type: "doc.restore", doc: same })).status).toBe(200);
  // So does a clip that is copied from it into another project. Nobody else can say the old length.
  const other = await newProject();
  const paste = (who: typeof ana, project: string) =>
    who("POST", `/api/projects/${project}/commits`, {
      ...{ label: "Paste", ops: [{ type: "asset.add", asset }] },
    });
  expect((await paste(ana, other)).status).toBe(200);
  const bobs = (await bob("POST", "/api/projects", { name: "p" })).body.id;
  expect((await paste(bob, bobs)).status).toBe(422);
  // A file under another name would leave clips without one.
  const renamed = await save({ type: "doc.restore", doc: { ...same, assets: { ast_x: asset } } });
  expect([renamed.status, renamed.body.error?.code]).toEqual([422, "wrong_file"]);
});

test("JSON sent as something else says which header is missing", async () => {
  const send = (path: string, type?: string) =>
    server.app.request(path, {
      method: "POST",
      headers: {
        ...{ cookie: ana.cookie, origin: "http://localhost:5173", "content-length": "12" },
        ...(type && { "content-type": type }),
      },
      body: new TextEncoder().encode('{"name":"p"}'),
    });
  // An undo needs no field, so without this check it would drop what was sent.
  for (const path of ["/api/projects", `/api/projects/${await newProject()}/undo`]) {
    for (const type of [undefined, "text/plain", "application/x-www-form-urlencoded"]) {
      const answer = await send(path, type);
      const { error } = (await answer.json()) as { error: { message: string } };
      expect([answer.status, error.message]).toEqual([
        400,
        "Send the header Content-Type: application/json.",
      ]);
    }
  }
  expect((await send("/api/projects", "application/json; charset=utf-8")).status).toBe(201);
});
