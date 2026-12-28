import { applyOps, emptyProject, Op } from "@picassio/core";
import { beforeEach, expect, test, vi } from "vitest";
import { cutVideo } from "../src/dock/clean-up.tsx";
import { afterCuts } from "../src/dock/cut-time.ts";
import { cutOps } from "../src/dock/transcript.ts";
import { playback } from "../src/editor/playback.ts";
import { createEditor } from "../src/editor/store.ts";

vi.hoisted(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} }));

/** An editor with one title. */
function open(startMs: number, locked = false) {
  const clip = { id: "end", type: "text", startMs, durationMs: 1000, text: "The end" };
  const ops = [
    { type: "clip.add", trackId: "trk_overlay", clip },
    { type: "track.update", trackId: "trk_overlay", patch: { locked } },
  ];
  const doc = applyOps(
    emptyProject(),
    ops.map((op) => Op.parse(op)),
  );
  const start = { id: "prj", ownerId: "usr", name: "Test", doc, revision: 0 };
  const saved = async () => ({ revision: 0, effects: [] });
  const editor = createEditor(start, {
    ...{ commit: saved, undo: saved, redo: saved },
    changes: async () => [],
  });
  const endAt = () => {
    const { tracks } = editor.getState().doc;
    return tracks.find((t) => t.id === "trk_overlay")!.clips[0]!.startMs;
  };
  return { editor, endAt };
}

beforeEach(() => playback.setState({ timeMs: 0, playing: false }));

test("a moment keeps its place in what is left", () => {
  const cuts = cutOps([
    [1000, 2000],
    [5000, 5500],
  ]);
  expect([500, 1000, 1400, 2000, 4000, 5200, 9000].map((ms) => afterCuts(ms, cuts))).toEqual([
    500, 1000, 1000, 1000, 3000, 4000, 7500,
  ]);
});

test("a cut leaves the playhead at the same words, and a refused one leaves it alone", () => {
  const { editor, endAt } = open(10_000);
  playback.getState().seek(8000);
  expect(cutVideo(editor, "Cut 1 part", cutOps([[1000, 4000]]))).toBe(true);
  expect(endAt()).toBe(7000);
  expect(playback.getState().timeMs).toBe(5000);

  const locked = open(10_000, true);
  expect(cutVideo(locked.editor, "Cut 1 part", cutOps([[1000, 4000]]))).toBe(false);
  expect(playback.getState().timeMs).toBe(5000);
});
