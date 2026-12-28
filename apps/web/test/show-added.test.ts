import { applyOps, diffDocs, emptyProject, type OpInput } from "@picassio/core";
import { expect, test } from "vitest";
import { showAdded } from "../src/dock/show-added.ts";
import { playback } from "../src/editor/playback.ts";
import { createEditor } from "../src/editor/store.ts";
import type { Remote } from "../src/editor/sync.ts";

const title: OpInput = {
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { id: "title", type: "text", startMs: 1000, durationMs: 3000, text: "Hello" },
};

/** An editor with a title just added while the playhead was at one second. */
function added() {
  const empty = emptyProject();
  let doc = empty;
  let revision = 0;
  const save = (next: typeof doc) => {
    const effects = diffDocs(doc, next);
    doc = next;
    return { revision: ++revision, effects };
  };
  const remote: Remote = {
    commit: async ({ ops }) => save(applyOps(doc, ops)),
    undo: async () => save(empty),
    redo: async () => save(doc),
    changes: async () => [],
  };
  const start = { id: "prj", ownerId: "usr", userId: "usr", name: "Test", doc, revision };
  const editor = createEditor(start, remote);
  playback.getState().seek(1000);
  editor.getState().commit("Add title", [title]);
  showAdded(editor, "title", 3400);
  return editor;
}

test("undoing a new clip brings the playhead back to where the person was", async () => {
  const editor = added();
  expect(playback.getState().timeMs).toBe(3400);
  await editor.getState().undo();
  expect(playback.getState().timeMs).toBe(1000);
});

test("undo leaves a playhead alone that the person has moved", async () => {
  const editor = added();
  playback.getState().seek(2000);
  await editor.getState().undo();
  expect(playback.getState().timeMs).toBe(2000);
});
