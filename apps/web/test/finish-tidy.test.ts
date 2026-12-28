import {
  AudioClip,
  applyOps,
  emptyProject,
  Op,
  type OpInput,
  type ProjectDoc,
} from "@picassio/core";
import { expect, test, vi } from "vitest";
import { finishTidy } from "../src/dock/finish-tidy.tsx";
import { createEditor } from "../src/editor/store.ts";

// The side panel reads its last tab as soon as it is imported.
vi.hoisted(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} }));

const never = () => new Promise<never>(() => {});
const remote = { commit: never, undo: never, redo: never, changes: never };
/** Two sentences with two seconds of quiet between them. */
const WORDS = [
  { text: "Hello.", startMs: 0, endMs: 500 },
  { text: "Goodbye.", startMs: 2500, endMs: 3000 },
];

/** Two recordings at the same time, on two tracks. */
function open() {
  const sound = { kind: "audio" as const, durationMs: 3000, width: null, height: null };
  const file = (id: string) => ({ ...sound, id, name: id, hasAudio: true });
  const clip = (id: string, assetId: string) =>
    AudioClip.parse({ type: "audio", id, assetId, startMs: 0, durationMs: 3000 });
  const ops: OpInput[] = [
    { type: "asset.add", asset: file("ast_ana") },
    { type: "asset.add", asset: file("ast_ben") },
    { type: "clip.add", trackId: "trk_voice", clip: clip("ana", "ast_ana") },
  ];
  const doc = applyOps(
    emptyProject(),
    ops.map((op) => Op.parse(op)),
  );
  return createEditor({ id: "p", ownerId: "u", name: "Test", doc, revision: 1 }, remote);
}
const second: OpInput[] = [
  { type: "track.add", track: { id: "trk_ben", kind: "audio", role: "voice", name: "Ben" } },
  {
    type: "clip.add",
    trackId: "trk_ben",
    clip: { type: "audio", id: "ben", assetId: "ast_ben", startMs: 0, durationMs: 3000 },
  },
];
const lengthOf = (doc: ProjectDoc, assetId: string) =>
  doc.tracks
    .flatMap((t) => t.clips)
    .filter((c) => c.type === "audio" && c.assetId === assetId)
    .reduce((sum, c) => sum + c.durationMs, 0);
const captions = (doc: ProjectDoc) =>
  doc.tracks.find((t) => t.role === "captions")!.clips.map((c) => c.startMs);

test("a clip that is being dragged when its words arrive is cut where it really is", () => {
  const still = open();
  finishTidy(still, ["ana"], new Map([["ast_ana", WORDS]]));
  const expected = still.getState().settled;
  expect(lengthOf(expected, "ast_ana")).toBe(1300);

  const editor = open();
  const moves = [{ clipId: "ana", trackId: "trk_voice", startMs: 5000 }];
  expect(editor.getState().preview([{ type: "clip.move", moves }])).toBe(true);
  finishTidy(editor, ["ana"], new Map([["ast_ana", WORDS]]));
  const { settled } = editor.getState();
  expect(lengthOf(settled, "ast_ana")).toBe(1300);
  expect(captions(settled)).toEqual(captions(expected));
});

test("a pause stays when another clip, which nobody has written down, may be talking", () => {
  const editor = open();
  editor.getState().commit("Add Ben", second);
  finishTidy(editor, ["ana"], new Map([["ast_ana", WORDS]]));
  const { settled, notice } = editor.getState();
  expect(lengthOf(settled, "ast_ben")).toBe(3000);
  expect(captions(settled)).toHaveLength(2);
  expect(notice?.text).toContain("select both");

  // With both written down, only the time in which nobody talks goes.
  const both = open();
  both.getState().commit("Add Ben", second);
  const ben = [{ text: "Yes.", startMs: 1000, endMs: 2000 }];
  finishTidy(
    both,
    ["ana", "ben"],
    new Map([
      ["ast_ana", WORDS],
      ["ast_ben", ben],
    ]),
  );
  expect(lengthOf(both.getState().settled, "ast_ben")).toBe(3000);
});
