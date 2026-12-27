import { applyOps, diffDocs, emptyProject, type OpInput, type ProjectDoc } from "@picassio/core";
import { expect, test, vi } from "vitest";
import { createEditor } from "../src/editor/store.ts";
import type { Change, Remote } from "../src/editor/sync.ts";

/** A server in memory, whose answers can be held back, lost, or refused. */
function fakeServer() {
  let doc = emptyProject();
  let revision = 0;
  const changes: Change[] = [];
  const save = (next: ProjectDoc, clientId: string | null) => {
    changes.push({ revision: ++revision, clientId, effects: diffDocs(doc, next) });
    doc = next;
    return { revision, doc };
  };
  const failures: unknown[] = [];
  const remote: Remote = {
    commit: async ({ ops, clientId }) => {
      await Promise.resolve();
      if (failures.length) throw failures.shift();
      return save(applyOps(doc, ops), clientId);
    },
    undo: async () => ({ revision, doc }),
    redo: async () => ({ revision, doc }),
    changes: async (after) => changes.filter((c) => c.revision > after),
  };
  return {
    remote,
    failures,
    start: { id: "prj", ownerId: "usr", name: "Test", doc, revision },
    agent: (ops: OpInput[]) => save(applyOps(doc, ops as never), null).revision,
    doc: () => doc,
  };
}
const text = (id: string, startMs: number): OpInput => ({
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { id, type: "text", startMs, durationMs: 1000, text: id },
});
const ids = (doc: ProjectDoc) => doc.tracks.flatMap((t) => t.clips.map((c) => c.id));
const saved = (editor: ReturnType<typeof createEditor>) =>
  vi.waitFor(() => expect(editor.getState().status).toBe("saved"), { timeout: 3000 });

test("edits show at once and are saved in order", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  expect(ids(editor.getState().doc)).toEqual(["a", "b"]);
  expect(editor.getState().status).toBe("saving");
  await saved(editor);
  expect(server.doc()).toEqual(editor.getState().doc);
  expect(editor.getState().revision).toBe(2);
});

test("a refused edit goes away and says why, later ones stay", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Track is locked."), { status: 422 }));
  editor.getState().commit("Add title", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  await saved(editor);
  expect(ids(editor.getState().doc)).toEqual(["b"]);
  expect(editor.getState().notice?.text).toContain("Track is locked.");
});

test("keeps edits while offline and saves them later", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Offline"), { status: 0 }));
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("offline"));
  expect(ids(editor.getState().doc)).toEqual(["a"]);
  await saved(editor);
  expect(ids(server.doc())).toEqual(["a"]);
});

test("keeps edits when the session ends, and saves them after signing in again", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Please sign in."), { status: 401 }));
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("signed-out"));
  expect(ids(editor.getState().doc)).toEqual(["a"]);
  await saved(editor);
  expect(ids(server.doc())).toEqual(["a"]);
});

test("saves at once when told that the reason for waiting is gone", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const signedOut = () => Object.assign(new Error("Please sign in."), { status: 401 });
  // Four refusals in a row put the next try four seconds away.
  server.failures.push(signedOut(), signedOut(), signedOut(), signedOut());
  editor.getState().commit("Add", [text("a", 0)]);
  await vi.waitFor(() => {
    editor.getState().retry();
    expect(editor.getState().status).toBe("saved");
  }, 1000);
  expect(ids(server.doc())).toEqual(["a"]);
});

test("discarded edits are not sent after all", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  server.failures.push(Object.assign(new Error("Please sign in."), { status: 401 }));
  editor.getState().commit("Add", [text("a", 0)]);
  editor.getState().commit("Add", [text("b", 2000)]);
  await vi.waitFor(() => expect(editor.getState().status).toBe("signed-out"));
  editor.getState().close();
  editor.getState().retry();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(ids(server.doc())).toEqual([]);
});

test("does not speak of unsaved edits when there are none", async () => {
  const server = fakeServer();
  const { changes } = server.remote;
  let answers = 0;
  server.remote.changes = async (after) => {
    if (!answers++) throw Object.assign(new Error("Offline"), { status: 0 });
    return changes(after);
  };
  const editor = createEditor(server.start, server.remote);
  const seen: string[] = [];
  editor.subscribe((s) => seen.push(s.status));
  await editor.getState().catchUp(server.agent([text("agent", 0)]));
  expect(ids(editor.getState().doc)).toEqual(["agent"]);
  expect(new Set(seen)).toEqual(new Set(["saved"]));
});

test("an agent's edit merges with edits on their way", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  const revision = server.agent([text("agent", 5000)]);
  editor.getState().commit("Add", [text("mine", 0)]);
  await editor.getState().catchUp(revision);
  await saved(editor);
  expect(ids(editor.getState().doc).sort()).toEqual(["agent", "mine"]);
  expect(server.doc()).toEqual(editor.getState().doc);
});

test("a drag shows each step from where it began, and leaves nothing behind", async () => {
  const server = fakeServer();
  const editor = createEditor(server.start, server.remote);
  editor.getState().commit("Add", [text("a", 0), text("b", 5000)]);
  await saved(editor);
  const { preview } = editor.getState();
  const move = (startMs: number): OpInput[] => [
    { type: "clip.move", moves: [{ clipId: "a", trackId: "trk_overlay", startMs }] },
  ];
  const start = () =>
    editor
      .getState()
      .doc.tracks.flatMap((t) => t.clips)
      .find((c) => c.id === "a")!.startMs;
  expect(preview(move(1000))).toBe(true);
  expect(preview(move(2000))).toBe(true);
  expect(start()).toBe(2000);
  preview(null);
  expect(start()).toBe(0);
  expect(server.doc()).toEqual(editor.getState().doc);
});
