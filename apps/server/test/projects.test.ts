import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  applyEffects,
  applyOps,
  type ClipOf,
  diffDocs,
  emptyProject,
  findClip,
  Op,
  type ProjectDoc,
} from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { projects, revisions } from "../src/db/schema.ts";
import { Recent } from "../src/projects/recent.ts";
import { Projects } from "../src/projects/service.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
});
afterAll(() => server.close());

const text = (id: string, startMs: number, value = "Hello") => ({
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { id, type: "text", startMs, durationMs: 1000, text: value },
});
const commit = (id: string, ops: unknown[], label = "Edit") =>
  ana("POST", `/api/projects/${id}/commits`, { ops, label });
const known = new Map<string, ProjectDoc>();
const open = async (id: string) => (await ana("GET", `/api/projects/${id}`)).body;
/** The project after an edit. Use it for every edit in a test. What the answer says has changed must lead to the same document. */
const after = async (id: string, answer: ReturnType<typeof ana>) => {
  const before = known.get(id) ?? emptyProject({ auto: true });
  const { status, body } = await answer;
  expect(status).toBe(200);
  expect(Object.keys(body)).not.toContain("doc");
  const { doc, revision } = await open(id);
  expect(body.revision).toBe(revision);
  expect(applyEffects(before, body.effects)).toEqual(doc);
  known.set(id, doc);
  return { doc };
};
const newProject = async () =>
  (await ana("POST", "/api/projects", { name: "Trip" })).body.id as string;
const clipIds = (body: { doc: { tracks: { clips: { id: string }[] }[] } }) =>
  body.doc.tracks.flatMap((t) => t.clips.map((c) => c.id));

test("requires sign-in, and hides projects from other people", async () => {
  expect((await server.anonymous("GET", "/api/projects")).status).toBe(401);
  const id = await newProject();
  const bob = await server.signUp("bob");
  expect((await bob("GET", `/api/projects/${id}`)).status).toBe(404);
  expect((await bob("DELETE", `/api/projects/${id}`)).status).toBe(404);
  expect((await bob("POST", `/api/projects/${id}/undo`, {})).status).toBe(404);
  const steal = await bob("POST", `/api/projects/${id}/commits`, {
    ops: [text("clp_x", 0)],
    label: "x",
  });
  expect(steal.status).toBe(404);
  expect((await bob("GET", "/api/projects")).body).toEqual([]);
});

test("refuses requests from another site", async () => {
  const response = await server.app.request("/api/projects", {
    method: "POST",
    headers: { cookie: ana.cookie, origin: "https://evil.example", "content-type": "text/plain" },
    body: '{"name":"x"}',
  });
  expect(response.status).toBe(403);
});

test("edits, undoes, and redoes", async () => {
  const id = await newProject();
  expect(clipIds(await after(id, commit(id, [text("clp_a", 0)])))).toEqual(["clp_a"]);
  expect(clipIds(await after(id, commit(id, [text("clp_b", 2000)])))).toEqual(["clp_a", "clp_b"]);
  expect(clipIds(await after(id, ana("POST", `/api/projects/${id}/undo`, {})))).toEqual(["clp_a"]);
  expect(clipIds(await after(id, ana("POST", `/api/projects/${id}/undo`, {})))).toEqual([]);
  expect((await ana("POST", `/api/projects/${id}/undo`, {})).status).toBe(409);
  expect(clipIds(await after(id, ana("POST", `/api/projects/${id}/redo`, {})))).toEqual(["clp_a"]);
  expect(clipIds(await after(id, ana("POST", `/api/projects/${id}/redo`, {})))).toEqual([
    "clp_a",
    "clp_b",
  ]);
  expect((await ana("POST", `/api/projects/${id}/redo`, {})).status).toBe(409);
  // A new edit ends the chance to redo.
  await ana("POST", `/api/projects/${id}/undo`, {});
  await commit(id, [text("clp_c", 5000)]);
  expect((await ana("POST", `/api/projects/${id}/redo`, {})).status).toBe(409);

  const saved = (await ana("GET", `/api/projects/${id}`)).body;
  expect(clipIds(saved)).toEqual(["clp_a", "clp_c"]);
  expect(saved.durationMs).toBe(6000);
});

test("a project made without a size says that nobody chose its shape", async () => {
  const canvasOf = async (canvas?: object) =>
    (await ana("POST", "/api/projects", { name: "Trip", canvas })).body.doc.canvas;
  expect((await canvasOf()).auto).toBe(true);
  expect((await canvasOf({ fps: 60 })).auto).toBe(true);
  expect((await canvasOf({ auto: false })).auto).toBe(false);
  expect((await canvasOf({ width: 1080, height: 1920 })).auto).toBeUndefined();
});

test("a shape chosen in another window stays when a first video arrives late", async () => {
  const id = await newProject();
  const canvas = async () => (await ana("GET", `/api/projects/${id}`)).body.doc.canvas;
  const fit = {
    type: "project.update",
    canvas: { width: 1080, height: 1920, auto: true },
  } as const;
  await commit(id, [fit]);
  const fitted = await canvas();
  expect(fitted).toMatchObject({ width: 1080, height: 1920, auto: true });
  await ana("POST", `/api/projects/${id}/undo`, {});
  expect(await canvas()).toMatchObject({ width: 1920, height: 1080, auto: true });
  await ana("POST", `/api/projects/${id}/redo`, {});
  expect(await canvas()).toEqual(fitted);

  await commit(id, [{ type: "project.update", canvas: { width: 1080, height: 1080 } }]);
  await commit(id, [fit, text("clp_a", 0)]);
  expect(await canvas()).toMatchObject({ width: 1080, height: 1080, auto: false });
});

test("refuses an invalid edit and changes nothing", async () => {
  const id = await newProject();
  const result = await commit(id, [text("clp_a", 0), { type: "clip.remove", clipIds: ["clp_no"] }]);
  expect(result.status).toBe(422);
  expect((await commit(id, [{ type: "nonsense" }])).status).toBe(400);
  expect((await ana("GET", `/api/projects/${id}`)).body.revision).toBe(0);
});

test("undoes an edit that sent -0 through the API", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 5000)]);
  // JSON.stringify writes -0 as 0. Other programs do not.
  const startMs = (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON("-0");
  const moved = await commit(id, [{ type: "clip.update", clipId: "clp_a", patch: { startMs } }]);
  expect(moved.status).toBe(200);
  expect((await ana("POST", `/api/projects/${id}/undo`, {})).status).toBe(200);
  expect((await open(id)).doc.tracks.flatMap((t: { clips: unknown[] }) => t.clips)).toMatchObject([
    { id: "clp_a", startMs: 5000 },
  ]);
});

test("undoing an agent's turn keeps edits made by hand after it", async () => {
  const id = await newProject();
  const agent = (ops: unknown[], baseRevision?: number) =>
    server.services.projects.commit({
      projectId: id,
      ownerId: ana.userId,
      ops: ops as never,
      label: "Add titles",
      author: "agent",
      groupId: "run_1",
      baseRevision,
    });
  await agent([text("clp_a", 0)]);
  await agent([text("clp_b", 2000)]);
  await commit(id, [text("clp_mine", 4000)]);
  await ana("POST", `/api/projects/${id}/undo`, { groupId: "run_1" });
  expect(clipIds(await open(id))).toEqual(["clp_mine"]);
});

test("passes over an agent's turn that later edits are in the way of", async () => {
  const id = await newProject();
  await commit(id, [text("clp_old", 9000)], "Old");
  await commit(id, [text("clp_a", 0)]);
  const agent = (...ops: unknown[]) =>
    server.services.projects.commit({
      projectId: id,
      ownerId: ana.userId,
      ops: ops as never,
      label: "Tidy up",
      author: "agent",
      groupId: "run_around",
    });
  await agent({ type: "clip.remove", clipIds: ["clp_a"] });
  await commit(id, [text("clp_mine", 0)], "By hand");
  await agent(text("clp_b", 5000));

  const undo = (body = {}) => ana("POST", `/api/projects/${id}/undo`, body);
  const refused = await undo();
  expect([refused.status, refused.body.error]).toMatchObject([
    409,
    {
      code: "undo_blocked",
      message: 'Later edits are in the way of undoing "Tidy up".',
    },
  ]);
  // The edit by hand goes first, and then nothing is in the way of the agent's turn.
  await undo({ skip: true });
  expect(clipIds(await open(id))).toEqual(["clp_b", "clp_old"]);
  await undo({ skip: true });
  expect(clipIds(await open(id))).toEqual(["clp_a", "clp_old"]);
  await undo({ skip: true });
  await undo({ skip: true });
  expect(clipIds(await open(id))).toEqual([]);
  expect((await undo({ skip: true })).body.error.code).toBe("nothing_to_undo");
});

test("an agent cannot overwrite a newer edit by hand, but can change other things", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0), text("clp_b", 2000)]);
  const change = (clipId: string, value: string) => ({
    type: "clip.update",
    clipId,
    patch: { text: value },
  });
  await commit(id, [change("clp_a", "By hand")]);
  const agent = (ops: unknown[]) =>
    server.services.projects.commit({
      projectId: id,
      ownerId: ana.userId,
      ops: ops as never,
      label: "Rewrite",
      author: "agent",
      baseRevision: 1,
    });
  await expect(agent([change("clp_a", "By agent")])).rejects.toMatchObject({
    code: "changed_meanwhile",
  });
  await expect(agent([change("clp_b", "By agent")])).resolves.toMatchObject({ revision: 3 });
});

test("an agent's edit is refused when clips have moved, come, or gone since it looked", async () => {
  const byHand: [string, unknown][] = [
    [
      "moved",
      { type: "clip.move", moves: [{ clipId: "clp_a", trackId: "trk_overlay", startMs: 500 }] },
    ],
    ["shortened", { type: "clip.trim", clipId: "clp_a", edge: "end", toMs: 500 }],
    ["added", text("clp_c", 4000)],
    ["removed", { type: "clip.remove", clipIds: ["clp_b"] }],
    ["cut", { type: "range.delete", startMs: 0, endMs: 500 }],
  ];
  for (const [what, op] of byHand) {
    const id = await newProject();
    await commit(id, [text("clp_a", 0), text("clp_b", 2000)]);
    expect([what, (await commit(id, [op])).status]).toEqual([what, 200]);
    const title = server.services.projects.commit({
      projectId: id,
      ownerId: ana.userId,
      ops: [text("clp_new", 8000)] as never,
      label: "Add a title",
      author: "agent",
      baseRevision: 1,
    });
    await expect(title, what).rejects.toMatchObject({ code: "changed_meanwhile" });
  }
});

test("edits sent at the same time all land, each with its own revision", async () => {
  const id = await newProject();
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) => commit(id, [text(`clp_${i}`, i * 1000)])),
  );
  expect(results.map((r) => r.body.revision).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 12 }, (_, i) => i + 1),
  );
  expect(clipIds((await ana("GET", `/api/projects/${id}`)).body)).toHaveLength(12);
});

test("an edit sent again after its answer got lost is saved once", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0), text("clp_b", 5000)]);
  const cut = () =>
    ana("POST", `/api/projects/${id}/commits`, {
      ops: [{ type: "range.delete", startMs: 1000, endMs: 2000 }],
      label: "Cut",
      commitId: "cut_1",
    });
  const answers = [await cut(), ...(await Promise.all([cut(), cut()]))];
  for (const { status, body } of answers) {
    expect([status, body.revision]).toEqual([200, 2]);
  }
  expect((await open(id)).doc.tracks[1].clips[1].startMs).toBe(4000);
});

test("an undo or redo that is sent again is done once", async () => {
  const id = await newProject();
  await after(id, commit(id, [text("clp_a", 0)]));
  await after(id, commit(id, [text("clp_b", 5000)]));
  const send = (what: "undo" | "redo", commitId: string) =>
    ana("POST", `/api/projects/${id}/${what}`, { commitId });
  for (const [what, commitId, left] of [
    ["undo", "undo_1", ["clp_a"]],
    ["undo", "undo_1", ["clp_a"]],
    ["undo", "undo_2", []],
    ["redo", "redo_1", ["clp_a"]],
    ["redo", "redo_1", ["clp_a"]],
  ] as const) {
    expect(clipIds(await after(id, send(what, commitId)))).toEqual(left);
  }
});

test("refuses an empty id for an edit, however often it is sent", async () => {
  const id = await newProject();
  for (const start of [0, 5000]) {
    const edit = { ops: [text(`clp_${start}`, start)], label: "Add", commitId: "" };
    expect((await ana("POST", `/api/projects/${id}/commits`, edit)).status).toBe(400);
  }
});

test("saves text with characters that the database cannot store", async () => {
  const id = await newProject();
  const halfEmoji = "Hi 😀".slice(0, 4);
  const { status } = await commit(id, [text("clp_a", 0, `${halfEmoji}\0 😀`)], halfEmoji);
  expect(status).toBe(200);
  expect((await open(id)).doc.tracks[1].clips[0].text).toBe("Hi \ufffd\ufffd 😀");
});

test("saves an edit whose names have characters that the database cannot store", async () => {
  const id = await newProject();
  const graphic = { template: "title", data: { "a\0b": "x\0" } };
  const clip = { id: "clp_g", type: "graphic", startMs: 0, durationMs: 1000, graphic };
  const send = () =>
    ana("POST", `/api/projects/${id}/commits`, {
      ops: [{ type: "clip.add", trackId: "trk_overlay", clip }],
      label: "Add",
      clientId: "tab\0",
      commitId: "cut\0",
    });
  const { status } = await send();
  expect(status).toBe(200);
  expect((await open(id)).doc.tracks[1].clips[0].graphic.data).toEqual({ "a\ufffdb": "x\ufffd" });
  // The same edit again is still known.
  expect((await send()).body.revision).toBe(1);
});

test("restores a saved version, and that can be undone", async () => {
  const id = await newProject();
  await after(id, commit(id, [text("clp_a", 0)]));
  const version = (await ana("POST", `/api/projects/${id}/versions`, { name: "First cut" })).body;
  await after(id, commit(id, [{ type: "clip.remove", clipIds: ["clp_a"] }, text("clp_b", 0)]));
  const restored = ana("POST", `/api/projects/${id}/versions/${version.id}/restore`, {});
  expect(clipIds(await after(id, restored))).toEqual(["clp_a"]);
  expect(clipIds(await after(id, ana("POST", `/api/projects/${id}/undo`, {})))).toEqual(["clp_b"]);
});

test("restoring a version that is the same as the project leaves nothing to undo", async () => {
  const id = await newProject();
  await after(id, commit(id, [text("clp_a", 0)]));
  const version = (await ana("POST", `/api/projects/${id}/versions`, { name: "Same" })).body;
  const { body } = await ana("POST", `/api/projects/${id}/versions/${version.id}/restore`, {});
  expect(body).toMatchObject({ revision: 1, effects: [] });
  expect((await ana("GET", `/api/projects/${id}/history`)).body).toHaveLength(1);
});

test("removes, restores, and duplicates projects", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0)]);
  const copy = (await ana("POST", `/api/projects/${id}/duplicate`)).body;
  expect(clipIds(copy)).toEqual(["clp_a"]);
  await ana("DELETE", `/api/projects/${id}`);
  expect((await ana("GET", `/api/projects/${id}`)).status).toBe(404);
  expect(
    (await ana("GET", "/api/projects/removed")).body.map((p: { id: string }) => p.id),
  ).toContain(id);
  await ana("POST", `/api/projects/${id}/restore`);
  expect((await ana("GET", `/api/projects/${id}`)).status).toBe(200);
});

test("a copy of a project with the longest name has a name that is allowed", async () => {
  const name = `${"a".repeat(194)}😀${"b".repeat(4)}`;
  const { id } = (await ana("POST", "/api/projects", { name })).body;
  const copy = (await ana("POST", `/api/projects/${id}/duplicate`)).body;
  expect(copy.name).toBe(`${"a".repeat(194)} copy`);
});

test("two servers edit one project, and neither works on what it remembers", async () => {
  const id = await newProject();
  const { projects: here, database, events } = server.services;
  const there = new Projects(database, events);
  const add = (from: Projects, n: number) =>
    from.commit({
      ...{ projectId: id, ownerId: ana.userId, author: "user", label: "Add" },
      ops: [Op.parse(text(`clp_${n}`, n * 1000))],
    });
  for (let n = 0; n < 6; n++) await add(n % 2 ? here : there, n);
  for (const server of [here, there]) {
    const { doc, revision } = await server.get(id, ana.userId);
    expect(revision).toBe(6);
    expect(doc.tracks[1]!.clips).toHaveLength(6);
  }
});

test("a project that lacks its newest edits reads and edits like one that is saved whole", async () => {
  const { projects: service, database } = server.services;
  const { db } = database;
  const [whole, behind] = [await newProject(), await newProject()];
  const rowOf = async (id: string) =>
    (await db.select().from(projects).where(eq(projects.id, id)))[0]!;
  /** What was in the database after each revision. */
  const saved = [(await rowOf(behind)).doc];
  /** Saves it the way a later version will: an older document, and which revision that is. */
  const leaveBehind = async () => {
    const docRevision = Math.max(saved.length - 5, 0);
    const doc = saved[docRevision]!;
    const updatedAt = new Date(Date.now() + saved.length);
    await db.update(projects).set({ doc, docRevision, updatedAt }).where(eq(projects.id, behind));
  };
  const add = (id: string, clip: string, at: number, groupId?: string) =>
    service.commit({
      ...{ projectId: id, ownerId: ana.userId, author: "agent", label: `Add ${clip}`, groupId },
      ops: [Op.parse(text(clip, at))],
    });
  const post = (path: string, body: unknown = {}) => {
    return async (id: string) => {
      const answer = await ana("POST", `/api/projects/${id}/${path}`, body);
      expect(answer.status).toBe(200);
      return answer.body;
    };
  };
  const edit = (...ops: unknown[]) => post("commits", { ops, label: "Edit" });
  const update = (clipId: string, patch: object) => edit({ type: "clip.update", clipId, patch });
  const restore = async (id: string) => {
    const [version] = (await ana("GET", `/api/projects/${id}/versions`)).body;
    return post(`versions/${version.id}/restore`)(id);
  };
  const steps: ((id: string) => Promise<unknown>)[] = [
    edit(text("clp_a", 0), text("clp_b", 2000)),
    update("clp_a", { text: "New" }),
    edit({ type: "clip.remove", clipIds: ["clp_b"] }),
    post("undo"),
    post("redo"),
    (id) => ana("POST", `/api/projects/${id}/versions`, { name: "Cut" }).then((r) => r.status),
    (id) => add(id, "clp_c", 4000, "turn"),
    (id) => add(id, "clp_d", 6000, "turn"),
    update("clp_c", { startMs: 4500 }),
    post("undo"),
    (id) => service.undo(id, ana.userId, { groupId: "turn" }),
    post("redo"),
    (id) => service.takeBack(id, ana.userId, "turn"),
    edit({ type: "project.update", canvas: { width: 1080, height: 1080 } }),
    restore,
    post("undo"),
  ];
  const read = async (id: string) => {
    const { doc, revision, durationMs } = await open(id);
    const history = (await ana("GET", `/api/projects/${id}/history`)).body;
    const copy = await ana("POST", `/api/projects/${id}/duplicate`);
    expect(copy.status).toBe(201);
    const versions = await db.query.versions.findMany({ where: (v) => eq(v.projectId, id) });
    return {
      ...{ doc, revision, durationMs, copy: copy.body.doc },
      history: history.map((h: { createdAt: string }) => ({ ...h, createdAt: "" })),
      versions: versions.map((v) => v.doc),
    };
  };
  for (const step of steps) {
    await leaveBehind();
    expect(await step(behind)).toEqual(await step(whole));
    const { revision, doc, docRevision } = await rowOf(behind);
    if (revision === saved.length) {
      // Whoever saves it now saves it whole, so that nothing is applied twice.
      expect(docRevision).toBeNull();
      expect(doc).toEqual((await rowOf(whole)).doc);
      saved.push(doc);
    }
    await leaveBehind();
    expect(await read(behind)).toEqual(await read(whole));
  }
  const file = (id: string) => ana("GET", `/api/projects/${id}/package/timeline.otio`);
  const [taken, expected] = [await file(behind), await file(whole)];
  expect(taken.status).toBe(200);
  expect(taken.body).toEqual(expected.body);
});

test("an older server that saves over a project lacking its newest edits loses none", async () => {
  const id = await newProject();
  const { db } = server.services.database;
  const mine = eq(projects.id, id);
  await commit(id, [text("clp_0", 0)]);
  const [old] = await db.select().from(projects).where(mine);
  for (const n of [1, 2, 3]) await commit(id, [text(`clp_${n}`, n * 2000)]);
  await commit(id, [{ type: "clip.update", clipId: "clp_0", patch: { text: "Newer" } }]);
  let { doc } = old!;
  // It knows nothing of `doc_revision`: it takes `doc` for the newest, and leaves the column alone.
  for (const revision of [6, 7]) {
    const ops = [Op.parse(text(`clp_${revision}`, revision * 2000))];
    const next = applyOps(doc, ops);
    const effects = diffDocs(doc, next);
    doc = next;
    await db.insert(revisions).values({
      projectId: id,
      revision,
      ops,
      effects,
      kind: "edit",
      author: "user",
      label: "Old",
    });
    const updatedAt = new Date(Date.now() + revision);
    await db.update(projects).set({ doc, docRevision: 1, revision, updatedAt }).where(mine);
  }
  const all = [0, 1, 2, 3, 6, 7].map((n) => `clp_${n}`);
  const opened = await open(id);
  expect(clipIds(opened)).toEqual(all);
  expect(findClip(opened.doc, "clp_0")!.clip).toMatchObject({ text: "Newer" });
  expect((await commit(id, [text("clp_8", 16_000)])).status).toBe(200);
  const [row] = await db.select().from(projects).where(mine);
  expect(row!.docRevision).toBeNull();
  expect(clipIds(row!)).toEqual([...all, "clp_8"]);
});

test("a project whose newest edits are gone is refused, not opened without them", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0)]);
  const { db } = server.services.database;
  await db
    .update(projects)
    .set({ docRevision: 0, updatedAt: new Date(Date.now() + 1000) })
    .where(eq(projects.id, id));
  await db.delete(revisions).where(eq(revisions.projectId, id));
  expect((await ana("GET", `/api/projects/${id}`)).status).toBe(500);
  expect((await commit(id, [text("clp_b", 2000)])).status).toBe(500);
});

test("a database that went back to a backup is believed", async () => {
  const id = await newProject();
  const { db } = server.services.database;
  const [backup] = await db.select().from(projects).where(eq(projects.id, id));
  await commit(id, [text("clp_lost", 0)]);
  await db.delete(revisions).where(eq(revisions.projectId, id));
  // Another server saved the first edit after the backup, so the number is the same again.
  await db
    .update(projects)
    .set({ ...backup, revision: 1, updatedAt: new Date(Date.now() + 1000) })
    .where(eq(projects.id, id));
  expect((await open(id)).doc.tracks[1].clips).toEqual([]);
  expect((await commit(id, [text("clp_new", 0)])).body.revision).toBe(2);
});

test("an edit that could not be saved is not remembered", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0)]);
  vi.spyOn(server.services.events, "publish").mockRejectedValueOnce(new Error("Away"));
  expect((await commit(id, [text("clp_b", 2000)])).status).toBe(500);
  expect((await open(id)).doc.tracks[1].clips).toHaveLength(1);
  expect((await commit(id, [text("clp_c", 2000)])).status).toBe(200);
});

test("remembers projects up to a total size, and drops the one used longest ago", () => {
  const recent = new Recent(3500);
  const known = { revision: 1, updatedAt: new Date(), doc: emptyProject() };
  const kept = () => ["a", "b", "c", "d", "long"].filter(recent.get);
  for (const id of ["a", "b", "c"]) recent.keep(id, known);
  recent.keep("a", known);
  recent.keep("d", known);
  expect(kept()).toEqual(["a", "c", "d"]);
  // One clip, but as much text as two whole projects.
  const long = applyOps(emptyProject(), [text("clp_long", 0, "x".repeat(1900)) as Op]);
  recent.keep("long", { ...known, doc: long });
  expect(kept()).toEqual(["long"]);
});

test("the list shows the first picture of each project", async () => {
  const id = await newProject();
  const cover = async () =>
    (await ana("GET", "/api/projects")).body.find((p: { id: string }) => p.id === id).coverAssetId;
  const picture = (name: string, startMs: number) => [
    {
      type: "asset.add",
      asset: {
        id: name,
        kind: "image",
        name,
        durationMs: null,
        width: 10,
        height: 10,
        hasAudio: false,
      },
    },
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: { id: `clp_${name}`, type: "image", assetId: name, startMs, durationMs: 1000 },
    },
  ];
  for (const name of ["ast_late", "ast_early"]) {
    await server.services.assets.create({
      ...{ id: name, ownerId: ana.userId, kind: "image", name, status: "ready" },
      ...{ source: "upload", mime: "image/png" },
    });
  }
  await commit(id, [text("clp_title", 0)]);
  expect(await cover()).toBeNull();
  await commit(id, picture("ast_late", 5000));
  await commit(id, picture("ast_early", 2000));
  expect(await cover()).toBe("ast_early");
  await commit(id, [{ type: "clip.remove", clipIds: ["clp_ast_early"] }]);
  expect(await cover()).toBe("ast_late");
});

test("says what the server offers before signing in", async () => {
  expect((await server.anonymous("GET", "/api/setup")).body).toEqual({
    google: false,
    confirmFirst: false,
  });
});

test("a project saved before a setting existed opens with its default, and can change it", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0)]);
  const { db } = server.services.database;
  const [row] = await db.select().from(projects).where(eq(projects.id, id));
  const old = JSON.parse(JSON.stringify(row!.doc), (key, value) =>
    key === "flipX" || key === "backdrop" ? undefined : value,
  );
  await db.update(projects).set({ doc: old }).where(eq(projects.id, id));

  const transform = (body: { doc: ProjectDoc }) =>
    (findClip(body.doc, "clp_a")!.clip as ClipOf<"text">).transform;
  const opened = (await ana("GET", `/api/projects/${id}`)).body;
  expect(transform(opened)).toMatchObject({ flipX: false, backdrop: "none" });
  const patch = { transform: { flipX: true } };
  const edited = await commit(id, [{ type: "clip.update", clipId: "clp_a", patch }]);
  expect(edited.status).toBe(200);
  expect(transform(await open(id))).toMatchObject({ flipX: true, backdrop: "none" });
});

test("answers are compressed for whoever asks, except events and media", async () => {
  const id = await newProject();
  await commit(
    id,
    Array.from({ length: 50 }, (_, i) => text(`clp_${i}`, i * 2000)),
  );
  const get = (path: string, encoding = "gzip, deflate, br") =>
    server.app.request(path, { headers: { cookie: ana.cookie, "accept-encoding": encoding } });
  const small = await get(`/api/projects/${id}`);
  expect(small.headers.get("content-encoding")).toBe("gzip");
  expect(small.headers.get("vary")).toContain("Accept-Encoding");
  const packed = await small.arrayBuffer();
  const plain = await (await get(`/api/projects/${id}`, "identity")).text();
  expect(packed.byteLength).toBeLessThan(plain.length / 10);
  expect(gunzipSync(packed).toString()).toBe(plain);

  const events = await get(`/api/events?projectId=${id}`);
  expect(events.headers.get("content-encoding")).toBeNull();
  await events.body!.cancel();
  const { asset } = (
    await ana("POST", "/api/assets", { name: "a.mp4", mime: "video/mp4", sizeBytes: 3000 })
  ).body;
  const { storage, assets } = server.services;
  const path = join(server.services.config.DATA_DIR, "a.mp4");
  writeFileSync(path, "a".repeat(3000));
  await storage.putFile("a.mp4", path, "video/mp4");
  await assets.update(asset.id, { status: "ready", files: { original: "a.mp4" } });
  const file = await get(`/api/assets/${asset.id}/files/original`);
  expect([file.status, file.headers.get("content-encoding")]).toEqual([200, null]);
});

test("a page that saw no event yet still gets the first one after a reconnect", async () => {
  const eva = await server.signUp("eva");
  const { id } = (await eva("POST", "/api/projects", { name: "Lost" })).body;
  await eva("PATCH", `/api/projects/${id}`, { name: "Found" });
  const stream = await server.app.request(`/api/events?projectId=${id}`, {
    headers: { cookie: eva.cookie, "last-event-id": "0" },
  });
  const reader = stream.body!.getReader();
  const { value } = await reader.read();
  await reader.cancel();
  expect(new TextDecoder().decode(value)).toContain("event: project.renamed");
});
