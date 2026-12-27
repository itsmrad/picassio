import { type ClipOf, findClip, type ProjectDoc } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { projects } from "../src/db/schema.ts";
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
  expect(clipIds((await commit(id, [text("clp_a", 0)])).body)).toEqual(["clp_a"]);
  expect(clipIds((await commit(id, [text("clp_b", 2000)])).body)).toEqual(["clp_a", "clp_b"]);
  expect(clipIds((await ana("POST", `/api/projects/${id}/undo`, {})).body)).toEqual(["clp_a"]);
  expect(clipIds((await ana("POST", `/api/projects/${id}/undo`, {})).body)).toEqual([]);
  expect((await ana("POST", `/api/projects/${id}/undo`, {})).status).toBe(409);
  expect(clipIds((await ana("POST", `/api/projects/${id}/redo`, {})).body)).toEqual(["clp_a"]);
  expect(clipIds((await ana("POST", `/api/projects/${id}/redo`, {})).body)).toEqual([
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

test("refuses an invalid edit and changes nothing", async () => {
  const id = await newProject();
  const result = await commit(id, [text("clp_a", 0), { type: "clip.remove", clipIds: ["clp_no"] }]);
  expect(result.status).toBe(422);
  expect((await commit(id, [{ type: "nonsense" }])).status).toBe(400);
  expect((await ana("GET", `/api/projects/${id}`)).body.revision).toBe(0);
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
  const undone = await ana("POST", `/api/projects/${id}/undo`, { groupId: "run_1" });
  expect(clipIds(undone.body)).toEqual(["clp_mine"]);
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
  expect(clipIds((await undo({ skip: true })).body)).toEqual(["clp_b", "clp_old"]);
  expect(clipIds((await undo({ skip: true })).body)).toEqual(["clp_a", "clp_old"]);
  await undo({ skip: true });
  expect(clipIds((await undo({ skip: true })).body)).toEqual([]);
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
    expect(body.doc.tracks[1].clips[1].startMs).toBe(4000);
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
  const { status, body } = await commit(id, [text("clp_a", 0, `${halfEmoji}\0 😀`)], halfEmoji);
  expect(status).toBe(200);
  expect(body.doc.tracks[1].clips[0].text).toBe("Hi \ufffd\ufffd 😀");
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
  const { status, body } = await send();
  expect(status).toBe(200);
  expect(body.doc.tracks[1].clips[0].graphic.data).toEqual({ "a\ufffdb": "x\ufffd" });
  // The same edit again is still known.
  expect((await send()).body.revision).toBe(1);
});

test("restores a saved version, and that can be undone", async () => {
  const id = await newProject();
  await commit(id, [text("clp_a", 0)]);
  const version = (await ana("POST", `/api/projects/${id}/versions`, { name: "First cut" })).body;
  await commit(id, [{ type: "clip.remove", clipIds: ["clp_a"] }, text("clp_b", 0)]);
  const restored = await ana("POST", `/api/projects/${id}/versions/${version.id}/restore`, {});
  expect(clipIds(restored.body)).toEqual(["clp_a"]);
  expect(clipIds((await ana("POST", `/api/projects/${id}/undo`, {})).body)).toEqual(["clp_b"]);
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
  await commit(id, [text("clp_title", 0)]);
  expect(await cover()).toBeNull();
  await commit(id, picture("ast_late", 5000));
  await commit(id, picture("ast_early", 2000));
  expect(await cover()).toBe("ast_early");
  await commit(id, [{ type: "clip.remove", clipIds: ["clp_ast_early"] }]);
  expect(await cover()).toBe("ast_late");
});

test("says what the server offers before signing in", async () => {
  expect((await server.anonymous("GET", "/api/setup")).body).toEqual({ google: false });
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
  expect(transform(edited.body)).toMatchObject({ flipX: true, backdrop: "none" });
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
