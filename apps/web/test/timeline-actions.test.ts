import { applyOps, emptyProject, Op, type OpInput } from "@picassio/core";
import { beforeEach, expect, test, vi } from "vitest";
import { playback } from "../src/editor/playback.ts";
import { createEditor } from "../src/editor/store.ts";
import { timelineActions, trackActions } from "../src/timeline/actions.ts";
import { clipMenu } from "../src/timeline/clip-menu.ts";
import { view } from "../src/timeline/view.ts";

// The side panel reads its last tab as soon as it is imported.
vi.hoisted(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} }));

const never = () => new Promise<never>(() => {});
const remote = { commit: never, undo: never, redo: never, changes: never };

/** Two titles with a gap between them, and a video without sound. */
function open() {
  const title = (id: string, startMs: number): OpInput => ({
    type: "clip.add",
    trackId: "trk_overlay",
    clip: { type: "text", id, text: id, startMs, durationMs: 1000 },
  });
  const film = { kind: "video", name: "film", durationMs: 9000, width: 640, height: 360 } as const;
  const ops: OpInput[] = [
    { type: "asset.add", asset: { ...film, id: "film", hasAudio: false } },
    title("a", 0),
    title("b", 3000),
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "video", id: "v", assetId: "film", startMs: 0, durationMs: 2000 },
    },
  ];
  const doc = applyOps(
    emptyProject(),
    ops.map((op) => Op.parse(op)),
  );
  return createEditor({ id: "p", ownerId: "u", name: "Test", doc, revision: 1 }, remote);
}
beforeEach(() => playback.getState().seek(0));

test("says why an action cannot run now, and stops saying it once it can", () => {
  const editor = open();
  const can = timelineActions(editor);
  const { select } = editor.getState();
  expect(can.remove.blocked?.()).toBe("Select a clip first.");
  expect(can.split.blocked?.()).toMatch(/^Move the playhead/);
  expect(can.previousCut.blocked?.()).toMatch(/^There is no cut before/);
  expect(can.nextCut.blocked?.()).toBeFalsy();

  playback.getState().seek(500);
  expect(can.split.blocked?.()).toBeFalsy();
  select(["v"]);
  expect(can.remove.blocked?.()).toBeFalsy();
  expect(can.mute.blocked?.()).toBe("Select a clip with sound.");
  expect(can.detach.blocked?.()).toBe("Select one video with sound.");
  expect(can.transitions.at(-1)!.blocked?.()).toBe("Choose a transition first.");
  select(["a"]);
  expect(can.speeds[0]!.blocked?.()).toBe("Select a video or a sound.");
  expect(can.moves[0]!.blocked?.()).toBe("It is already first.");
  expect(can.moves[1]!.blocked?.()).toBeFalsy();
});

test("a move by one frame never swaps main clips, and says why", () => {
  const editor = open();
  const twin = {
    type: "video",
    id: "w",
    assetId: "film",
    startMs: 2000,
    durationMs: 2000,
  } as const;
  editor.getState().commit("Add", [{ type: "clip.add", trackId: "trk_main", clip: twin }]);
  const starts = () =>
    editor
      .getState()
      .doc.tracks.find((t) => t.id === "trk_main")!
      .clips.map((c) => `${c.id} ${c.startMs}`);
  const can = timelineActions(editor);
  editor.getState().select(["v"]);
  expect(can.frameLater.blocked?.()).toMatch(/^These clips stay together/);
  editor.getState().select(["w"]);
  expect(can.frameEarlier.blocked?.()).toMatch(/^These clips stay together/);
  can.frameEarlier.run({} as KeyboardEvent);
  expect(starts(), "a key runs it without asking first").toEqual(["v 0", "w 2000"]);
  expect(editor.getState().notice?.text).toMatch(/^These clips stay together/);

  view.setState({ closeGaps: false });
  try {
    can.frameEarlier.run({} as KeyboardEvent);
    expect(starts(), "its neighbour is in the way").toEqual(["v 0", "w 2000"]);
    expect(can.frameLater.blocked?.()).toBeFalsy();
    can.frameLater.run({} as KeyboardEvent);
    expect(starts()).toEqual(["v 0", "w 2033"]);
  } finally {
    view.setState({ closeGaps: true });
  }
});

test("closing a gap says what was cut out and what stayed behind", () => {
  const editor = open();
  const film = (id: string, startMs: number, durationMs: number) =>
    ({ type: "video", id, assetId: "film", startMs, durationMs }) as const;
  editor.getState().commit("Add", [
    { type: "clip.add", trackId: "trk_main", clip: film("w", 4000, 2000) },
    { type: "clip.remove", clipIds: ["b"], ripple: "none" },
    { type: "clip.add", trackId: "trk_overlay", clip: film("over", 1000, 5000) },
    {
      type: "captions.set",
      trackId: "trk_captions",
      clips: [
        {
          type: "caption",
          id: "said",
          startMs: 4500,
          durationMs: 500,
          words: [{ text: "said", startMs: 0, endMs: 500 }],
        },
      ],
    },
    { type: "track.update", trackId: "trk_captions", patch: { locked: true } },
  ]);
  playback.getState().seek(3000);
  timelineActions(editor).remove.run({} as KeyboardEvent);
  const { doc, notice } = editor.getState();
  expect(doc.tracks.find((t) => t.role === "main")!.clips[1]!.startMs).toBe(2000);
  expect(notice?.text).toBe(
    "Gap closed. The middle of 1 clip over it was cut out. Locked tracks stayed behind: Captions. To move them too, undo, unlock them, and close the gap again.",
  );
});

test("a clip that touches the next one says why it cannot move by a frame", () => {
  const editor = open();
  editor
    .getState()
    .commit("Move", [
      { type: "clip.move", moves: [{ clipId: "b", trackId: "trk_overlay", startMs: 1000 }] },
    ]);
  const can = timelineActions(editor);
  editor.getState().select(["a"]);
  can.frameLater.run({} as KeyboardEvent);
  expect(editor.getState().notice?.text).toBe(
    "It touches the clip after it. Move or trim that one first.",
  );
  editor.getState().select(["b"]);
  expect(can.frameEarlier.blocked?.()).toMatch(/^It touches the clip before it/);
  expect(can.frameLater.blocked?.()).toBeFalsy();
});

test("a right-click never splits or trims another clip than the one clicked on", () => {
  const editor = open();
  const off = () =>
    clipMenu(editor).flatMap((i) =>
      i && i !== "separator" && "label" in i && i.disabled ? i.label : [],
    );
  const three = ["Split at playhead", "Trim start to playhead", "Trim end to playhead"];
  editor.getState().select(["b"]);
  playback.getState().seek(1000);
  expect(off()).toEqual(expect.arrayContaining(three));
  playback.getState().seek(3500);
  for (const label of three) expect(off()).not.toContain(label);
});

test("a locked track blocks its clips and its own removal", () => {
  const editor = open();
  const track = () => editor.getState().doc.tracks.find((t) => t.id === "trk_overlay")!;
  const press = {} as KeyboardEvent;
  trackActions(editor, track()).lock.run(press);
  editor.getState().select(["a"]);
  const reason = `${track().name} is locked. Unlock it to change its clips.`;
  expect(timelineActions(editor).remove.blocked?.()).toBe(reason);
  expect(timelineActions(editor).duplicate.blocked?.(), "the copy goes elsewhere").toBeFalsy();
  expect(clipMenu(editor)).toContainEqual({ heading: reason });
  expect(trackActions(editor, track()).remove.blocked?.()).toMatch(/is locked/);
  expect(trackActions(editor, track()).lock.label).toBe(`Unlock ${track().name}`);
});

test("every timeline action has its own name and keys", () => {
  const all = Object.values(timelineActions(open())).flat();
  const twice = (list: string[]) => list.filter((one, i) => list.indexOf(one) !== i);
  expect(twice(all.map((a) => a.label))).toEqual([]);
  // T trims the clip that has the focus. The first one runs when none has.
  expect(twice(all.flatMap((a) => a.keys ?? []))).toEqual(["t"]);
  expect(all.find((a) => a.keys?.includes("t"))?.label).toBe("Add text at playhead");
});
