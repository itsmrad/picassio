import {
  applyOps,
  type Clip,
  emptyProject,
  findClip,
  Op,
  type OpInput,
  type ProjectDoc,
} from "@picassio/core";
import { expect, test } from "vitest";
import { speedOps } from "../src/dock/clip-edits.ts";
import {
  closeGapAt,
  copyClips,
  detachAudio,
  gapAt,
  insertClips,
  moveClips,
  placeAsset,
  removeClips,
  splitClips,
  trimClip,
} from "../src/timeline/edit.ts";
import { createSnapper } from "../src/timeline/snap.ts";

const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const asset = (id: string, kind: "video" | "audio" | "image", durationMs: number | null) => ({
  id,
  kind,
  name: id,
  durationMs,
  width: 1280,
  height: 720,
  hasAudio: kind !== "image",
});
const text = (id: string, startMs: number, durationMs = 1000): OpInput => ({
  type: "clip.add",
  trackId: "trk_overlay",
  clip: { type: "text", id, text: id, startMs, durationMs },
});

/** Main: a 0-4 s, b 4-6 s, c 6-9 s. Overlay: a title over b and one over c. Music under it all. */
function project() {
  const video = (id: string, startMs: number, durationMs: number, inMs = 0): OpInput => ({
    type: "clip.add",
    trackId: "trk_main",
    clip: { type: "video", id, assetId: "film", startMs, durationMs, inMs },
  });
  return run(emptyProject(), [
    { type: "asset.add", asset: asset("film", "video", 10_000) },
    { type: "asset.add", asset: asset("song", "audio", 60_000) },
    { type: "asset.add", asset: asset("speech", "audio", 60_000) },
    video("a", 0, 4000, 2000),
    video("b", 4000, 2000),
    video("c", 6000, 3000),
    text("over-b", 4500),
    text("over-c", 6500),
    {
      type: "clip.add",
      trackId: "trk_music",
      clip: { type: "audio", id: "music", assetId: "song", startMs: 0, durationMs: 9000 },
    },
  ]);
}
const withVoice = (doc: ProjectDoc) =>
  run(doc, [
    {
      type: "clip.add",
      trackId: "trk_voice",
      clip: { type: "audio", id: "voice", assetId: "speech", startMs: 0, durationMs: 9000 },
    },
  ]);
const clip = (doc: ProjectDoc, id: string) => findClip(doc, id)?.clip as Clip;
const places = (doc: ProjectDoc, trackId: string) =>
  doc.tracks
    .find((t) => t.id === trackId)!
    .clips.map((c) => `${c.id} ${c.startMs}-${c.startMs + c.durationMs}`);
const move = (doc: ProjectDoc, id: string, shiftMs: number, trackId: string, more = {}) =>
  run(doc, moveClips(doc, { ids: [id], grabbed: id, trackId, shiftMs, closeGaps: true, ...more }));

test("carrying a main clip past others reorders them, and titles go along", () => {
  const doc = move(project(), "c", -5000, "trk_main");
  expect(places(doc, "trk_main")).toEqual(["c 0-3000", "a 3000-7000", "b 7000-9000"]);
  expect(places(doc, "trk_overlay")).toEqual(["over-c 500-1500", "over-b 7500-8500"]);
  expect(places(doc, "trk_music")).toEqual(["music 0-9000"]);
});

test("neighbours swap when the carried edge passes their middle", () => {
  expect(places(move(project(), "a", 900, "trk_main"), "trk_main")[0]).toBe("a 0-4000");
  expect(places(move(project(), "a", 1100, "trk_main"), "trk_main").slice(0, 2)).toEqual([
    "b 0-2000",
    "a 2000-6000",
  ]);
});

test("a group moves only when its first clip passes a middle, whichever one is held", () => {
  const doc = project();
  const group = (ids: string[], grabbed: string, shiftMs: number) =>
    places(
      run(doc, moveClips(doc, { ids, grabbed, trackId: "trk_main", shiftMs, closeGaps: true })),
      "trk_main",
    );
  const before = places(doc, "trk_main");
  expect(group(["a", "b"], "b", 200)).toEqual(before);
  expect(group(["a", "b"], "b", 1600)).toEqual(["c 0-3000", "a 3000-7000", "b 7000-9000"]);
  expect(group(["a", "c"], "c", 200)).toEqual(before);
  expect(group(["a", "c"], "c", 1100)).toEqual(["b 0-2000", "a 2000-6000", "c 6000-9000"]);
});

test("titles stay when a separate voice leads", () => {
  const doc = move(withVoice(project()), "c", -5000, "trk_main");
  expect(places(doc, "trk_main")[0]).toBe("c 0-3000");
  expect(places(doc, "trk_overlay")).toEqual(["over-b 4500-5500", "over-c 6500-7500"]);
});

test("a main clip taken to another track leaves no gap behind", () => {
  const doc = move(project(), "a", 10_000, "trk_overlay");
  expect(places(doc, "trk_main")).toEqual(["b 0-2000", "c 2000-5000"]);
  expect(places(doc, "trk_overlay")).toContain("a 10000-14000");
});

test("without closing gaps, a clip goes to the nearest free place", () => {
  const doc = project();
  // Wanted: on top of the title over c. It lands right before it.
  const moved = move(doc, "over-b", 1700, "trk_overlay");
  expect(places(moved, "trk_overlay")).toEqual(["over-b 5500-6500", "over-c 6500-7500"]);
  const cut = move(doc, "over-b", 1500, "trk_overlay", { overwrite: true });
  expect(places(cut, "trk_overlay")).toEqual(["over-b 6000-7000", "over-c 7000-7500"]);
});

test("a clip never goes to a track that cannot hold it, or before the start", () => {
  const doc = project();
  expect(places(move(doc, "over-b", -9000, "trk_music"), "trk_overlay")[0]).toBe("over-b 0-1000");
});

test("a locked track refuses", () => {
  const doc = run(project(), [
    { type: "track.update", trackId: "trk_overlay", patch: { locked: true } },
  ]);
  const input = { ids: ["over-b"], grabbed: "over-b", trackId: "trk_overlay", shiftMs: 500 };
  expect(moveClips(doc, { ...input, closeGaps: true })).toEqual([]);
  expect(removeClips(doc, ["over-b"], () => false)).toEqual([]);
});

test("trimming stops at the end of the source and says so", () => {
  const doc = project();
  const trim = trimClip(doc, { clipId: "a", edge: "end", toMs: 20_000, closeGaps: true })!;
  expect(trim).toMatchObject({ limit: "source", durationMs: 8000 });
  expect(places(run(doc, trim.ops), "trk_main")).toEqual([
    "a 0-8000",
    "b 8000-10000",
    "c 10000-13000",
  ]);
  const free = trimClip(doc, { clipId: "a", edge: "end", toMs: 20_000, closeGaps: false })!;
  expect(free).toMatchObject({ limit: "neighbour", durationMs: 4000 });
});

test("the start of the first clip can be trimmed off and brought back", () => {
  const doc = project();
  const cut = trimClip(doc, { clipId: "a", edge: "start", toMs: 1500, closeGaps: true })!;
  const shorter = run(doc, cut.ops);
  expect(places(shorter, "trk_main")).toEqual(["a 0-2500", "b 2500-4500", "c 4500-7500"]);
  expect(clip(shorter, "a")).toMatchObject({ inMs: 3500 });
  expect(places(shorter, "trk_overlay")[0]).toBe("over-b 3000-4000");
  const back = trimClip(shorter, { clipId: "a", edge: "start", toMs: -9000, closeGaps: true })!;
  expect(back.limit).toBe("source");
  const longer = run(shorter, back.ops);
  expect(clip(longer, "a")).toMatchObject({ startMs: 0, inMs: 0, durationMs: 6000 });
  expect(places(longer, "trk_main")[1]).toBe("b 6000-8000");
});

test("shortening a picture never cuts a separate voice", () => {
  const doc = withVoice(project());
  const trim = trimClip(doc, { clipId: "a", edge: "end", toMs: 1000, closeGaps: true })!;
  const after = run(doc, trim.ops);
  expect(places(after, "trk_main")).toEqual(["a 0-1000", "b 1000-3000", "c 3000-6000"]);
  expect(places(after, "trk_voice")).toEqual(["voice 0-9000"]);
  const removed = run(
    doc,
    removeClips(doc, ["b"], () => true),
  );
  expect(places(removed, "trk_voice")).toEqual(["voice 0-9000"]);
});

test("deleting leaves or closes the gap", () => {
  const doc = project();
  expect(
    places(
      run(
        doc,
        removeClips(doc, ["b"], () => true),
      ),
      "trk_main",
    ),
  ).toEqual(["a 0-4000", "c 4000-7000"]);
  expect(
    places(
      run(
        doc,
        removeClips(doc, ["b"], () => false),
      ),
      "trk_main",
    ),
  ).toEqual(["a 0-4000", "c 6000-9000"]);
});

test("split cuts the selected clip, or else the main one", () => {
  const doc = project();
  expect(splitClips(doc, [], 4700).map((op) => "clipId" in op && op.clipId)).toEqual(["b"]);
  expect(splitClips(doc, ["over-b"], 4700).map((op) => "clipId" in op && op.clipId)).toEqual([
    "over-b",
  ]);
  expect(splitClips(doc, [], 4000)).toEqual([]);
  // One millisecond before the end nothing worth keeping would be left.
  expect(splitClips(doc, ["b"], 5999)).toEqual([]);
  expect(splitClips(doc, ["b"], 5967)).toHaveLength(1);
});

test("speed keeps the same part of the source and moves what follows", () => {
  const doc = project();
  const fast = run(doc, speedOps(doc, ["a"], 2, true));
  expect(places(fast, "trk_main")).toEqual(["a 0-2000", "b 2000-4000", "c 4000-7000"]);
  const slow = run(fast, speedOps(fast, ["a"], 0.5, true));
  expect(places(slow, "trk_main")).toEqual(["a 0-8000", "b 8000-10000", "c 10000-13000"]);
  expect(clip(slow, "a")).toMatchObject({ inMs: 2000, speed: 0.5 });
  const crowded = run(doc, speedOps(doc, ["b"], 0.5, false));
  expect(places(crowded, "trk_main")).toEqual(["a 0-4000", "b 4000-8000", "c 8000-11000"]);
});

test("speed on several clips keeps the source of each", () => {
  const doc = project();
  const fast = run(doc, speedOps(doc, ["a", "b", "c"], 2, true));
  expect(places(fast, "trk_main")).toEqual(["a 0-2000", "b 2000-3000", "c 3000-4500"]);
  const slow = run(doc, speedOps(doc, ["c", "a", "b"], 0.5, true));
  expect(places(slow, "trk_main")).toEqual(["a 0-8000", "b 8000-12000", "c 12000-18000"]);
  // Shorter first, on a track where the others stay where they are.
  const free = run(doc, speedOps(doc, ["a", "b"], 2, false));
  expect(places(free, "trk_main")).toEqual(["a 0-2000", "b 4000-5000", "c 6000-9000"]);
});

test("pasting keeps distances and finds room", () => {
  const doc = project();
  const { ops, ids } = insertClips(doc, copyClips(doc, ["b", "over-b"]), 9000, true);
  const after = run(doc, ops);
  expect(ids).toHaveLength(2);
  expect(places(after, "trk_main")).toHaveLength(4);
  expect(clip(after, ids.find((id) => clip(after, id).type === "video")!).startMs).toBe(9000);
  expect(clip(after, ids.find((id) => clip(after, id).type === "text")!).startMs).toBe(9500);
});

test("media from the library goes where it fits", () => {
  const doc = project();
  const film = asset("new", "video", 5000);
  const main = run(
    doc,
    placeAsset(doc, film, { trackId: "trk_main", ms: 4300, closeGaps: true }).ops,
  );
  expect(places(main, "trk_main")[2]).toBe("b 9000-11000");
  const sound = placeAsset(doc, film, { trackId: "trk_voice", ms: 1000, closeGaps: true });
  expect(clip(run(doc, sound.ops), sound.ids[0]!)).toMatchObject({ type: "audio", startMs: 1000 });
  const picture = placeAsset(doc, asset("pic", "image", null), {
    trackId: "trk_music",
    ms: 0,
    closeGaps: true,
  });
  expect(places(run(doc, picture.ops), "trk_main")).toHaveLength(4);
});

test("detached sound gets a new track when the others are taken", () => {
  const doc = withVoice(project());
  const after = run(doc, detachAudio(doc, "b"));
  expect(after.tracks).toHaveLength(6);
  expect(clip(after, "b")).toMatchObject({ muted: true });
});

test("snapping catches at 8 pixels, lets go at 12, and prefers clips to seconds", () => {
  const snap = createSnapper(project(), new Set(["over-b"]), 5210);
  const at = 0.1; // 100 pixels for each second
  expect(snap([5130], at, true)).toEqual({ shiftMs: 80, lineMs: 5210 });
  expect(snap([5100], at, true).lineMs).toBe(5210);
  expect(snap([5080], at, true).lineMs).toBe(null);
  expect(snap([4960], at, true).lineMs).toBe(5000);
  expect(snap([4050], at, true).lineMs).toBe(4000);
  expect(snap([4050], at, false)).toEqual({ shiftMs: 0, lineMs: null });
});

test("closing a gap brings back what follows, with the titles over it", () => {
  const doc = run(project(), [{ type: "clip.remove", clipIds: ["b"], ripple: "none" }]);
  const main = doc.tracks.find((t) => t.id === "trk_main")!;
  expect(gapAt(main, 4000)).toEqual({ startMs: 4000, endMs: 6000 });
  expect(gapAt(main, 3999)).toBeNull();
  expect(gapAt(main, 9000)).toBeNull();
  const { ops, lost } = closeGapAt(doc, "trk_main", 5000);
  const closed = run(doc, ops);
  expect(places(closed, "trk_main")).toEqual(["a 0-4000", "c 4000-7000"]);
  expect(places(closed, "trk_music")).toEqual(["music 0-7000"]);
  // "over-b" stood over the gap, exactly where "over-c" has to go.
  expect(places(closed, "trk_overlay")).toEqual(["over-c 4500-5500"]);
  expect(lost).toBe(1);
  expect(closeGapAt(doc, "trk_main", 1000).ops).toEqual([]);
});

test("closing a gap never leaves captions behind, whatever stands over it", () => {
  const caption = (id: string, startMs: number, durationMs: number) => ({
    type: "caption" as const,
    id,
    startMs,
    durationMs,
    words: [0, 1].map((i) => ({
      text: `${id}${i}`,
      startMs: (i * durationMs) / 2,
      endMs: ((i + 1) * durationMs) / 2,
    })),
  });
  const close = (...clips: ReturnType<typeof caption>[]) => {
    const doc = run(project(), [
      { type: "clip.remove", clipIds: ["b", "over-b"], ripple: "none" },
      { type: "captions.set", trackId: "trk_captions", clips },
    ]);
    const { ops, lost } = closeGapAt(doc, "trk_main", 5000);
    return { after: places(run(doc, ops), "trk_captions"), lost };
  };
  const later = [caption("two", 6500, 1000), caption("three", 7600, 1000)];
  const moved = ["two 4500-5500", "three 5600-6600"];

  // Over the gap with room, with less room, with none, and across each of its edges.
  expect(close(caption("in", 4000, 400), ...later)).toEqual({
    after: ["in 4000-4400", ...moved],
    lost: 0,
  });
  expect(close(caption("in", 4100, 700), ...later)).toEqual({
    after: ["in 4100-4500", ...moved],
    lost: 0,
  });
  expect(close(caption("in", 4600, 700), ...later)).toEqual({ after: moved, lost: 1 });
  expect(close(caption("in", 3000, 2000), ...later).after).toEqual(["in 3000-4000", ...moved]);
  expect(close(caption("in", 5600, 800), ...later).after).toEqual(["in 4000-4400", ...moved]);
});

test("a locked clip that plays across a gap counts as left behind, music does not", () => {
  const lock = (trackId: string): OpInput => ({
    type: "track.update",
    trackId,
    patch: { locked: true },
  });
  const doc = run(project(), [
    { type: "clip.remove", clipIds: ["b", "over-b", "over-c"], ripple: "none" },
    text("long", 3000, 4000),
    lock("trk_overlay"),
    lock("trk_music"),
  ]);
  const { behind } = closeGapAt(doc, "trk_main", 5000);
  expect(behind.map((t) => t.id)).toEqual(["trk_overlay"]);
});

test("captions in a gap keep their order, and the one that would come after a later one goes", () => {
  const caption = (id: string, startMs: number, durationMs: number) => ({
    type: "caption" as const,
    id,
    startMs,
    durationMs,
    words: [{ text: id, startMs: 0, endMs: durationMs }],
  });
  const doc = run(project(), [
    { type: "clip.remove", clipIds: ["b", "over-b"], ripple: "none" },
    {
      type: "captions.set",
      trackId: "trk_captions",
      clips: [
        caption("one", 4000, 150),
        caption("two", 4150, 150),
        caption("three", 5000, 500),
        caption("four", 6300, 400),
        caption("five", 8000, 500),
      ],
    },
  ]);
  const { ops, lost } = closeGapAt(doc, "trk_main", 5000);
  // There is room for "three" at 5000, but "four" is said after it.
  expect(places(run(doc, ops), "trk_captions")).toEqual([
    "one 4000-4150",
    "two 4150-4300",
    "four 4300-4700",
    "five 6000-6500",
  ]);
  expect(lost).toBe(1);
});

test("with a voice of its own, closing a gap moves the pictures only", () => {
  const doc = run(withVoice(project()), [{ type: "clip.remove", clipIds: ["b"], ripple: "none" }]);
  const closed = run(doc, closeGapAt(doc, "trk_main", 5000).ops);
  expect(places(closed, "trk_main")).toEqual(["a 0-4000", "c 4000-7000"]);
  expect(places(closed, "trk_overlay")).toEqual(places(doc, "trk_overlay"));
  expect(places(closed, "trk_voice")).toEqual(["voice 0-9000"]);
});

test("only a caption sticks to captions", () => {
  const doc = run(project(), [
    {
      type: "captions.set",
      trackId: "trk_captions",
      clips: ["one", "two"].map((id, i) => ({
        type: "caption" as const,
        id,
        startMs: 2500 + i * 700,
        durationMs: 600,
        words: [{ text: id, startMs: 0, endMs: 600 }],
      })),
    },
  ]);
  const at = (dragged: string) => createSnapper(doc, new Set([dragged]), null)([2520], 0.02, true);
  expect(at("over-b").lineMs).toBeNull();
  expect(at("two").lineMs).toBe(2500);
});

test("a song dropped on a row for pictures goes to the music track", () => {
  const doc = emptyProject();
  const song = asset("song", "audio", 60_000);
  const { ops } = placeAsset(doc, song, { trackId: "trk_main", ms: 0, closeGaps: true });
  expect(ops.find((op) => op.type === "clip.add")).toMatchObject({ trackId: "trk_music" });
});

test("a short sound gets a row for effects when there is none, and the next one shares it", () => {
  const at = { trackId: "trk_main", ms: 0, closeGaps: true };
  const drop = (doc: ProjectDoc, id: string) =>
    run(doc, placeAsset(doc, asset(id, "audio", 900), at).ops);
  const both = drop(drop(emptyProject(), "door"), "bell");
  const effects = both.tracks.filter((t) => t.role === "sfx");
  expect(effects.map((t) => [t.name, t.clips.length])).toEqual([["Effects", 2]]);
  expect(places(both, "trk_voice")).toEqual([]);
});

test("a picture meant for a locked main track goes above it, never to a second main track", () => {
  const doc = run(emptyProject(), [
    { type: "track.update", trackId: "trk_main", patch: { locked: true } },
  ]);
  const at = { trackId: "trk_main", ms: 0, closeGaps: true };
  const after = run(doc, placeAsset(doc, asset("pic", "image", null), at).ops);
  expect(after.tracks).toHaveLength(doc.tracks.length);
  expect(places(after, "trk_overlay")).toHaveLength(1);
});
