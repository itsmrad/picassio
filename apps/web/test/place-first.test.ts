import {
  applyOps,
  clipEnd,
  emptyProject,
  Op,
  type OpInput,
  type ProjectDoc,
  type TrackRole,
} from "@picassio/core";
import { expect, test } from "vitest";
import { placeAsset, placeClip } from "../src/dock/place.ts";

const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const song = (durationMs: number) =>
  ({
    id: "ast_song",
    kind: "audio",
    name: "song.mp3",
    durationMs,
    width: null,
    height: null,
    hasAudio: true,
  }) as const;
const words = (text: string, durationMs: number) => ({ type: "text" as const, text, durationMs });
const spans = (doc: ProjectDoc, role: TrackRole) =>
  doc.tracks
    .filter((t) => t.role === role)
    .flatMap((t) => t.clips.map((c) => [c.startMs, clipEnd(c)]));

/** Ten seconds of video, with music between these times, from a file of this length. */
function video(musicMs: [from: number, to: number][], fileMs: number) {
  let doc = emptyProject();
  doc = run(doc, placeClip(doc, words("Talk", 10_000), "main", 0).ops);
  for (const [from, to] of musicMs) {
    const { ops, clipId } = placeAsset(doc, song(fileMs), from, "music");
    const cut: OpInput = { type: "clip.trim", clipId, edge: "end", toMs: to, ripple: "none" };
    doc = run(doc, to < from + fileMs ? [...ops, cut] : ops);
  }
  return doc;
}
const withHook = (doc: ProjectDoc) => run(doc, placeClip(doc, words("Hook", 3000), "main", 0).ops);

test("a new opening gets the music too, which still lasts until the video ends", () => {
  const after = withHook(video([[0, 10_000]], 60_000));
  expect(spans(after, "main")).toEqual([
    [0, 3000],
    [3000, 13_000],
  ]);
  expect(spans(after, "music")).toEqual([[0, 13_000]]);
});

test("music gets no longer than its file, or than the person made it", () => {
  expect(spans(withHook(video([[0, 10_000]], 11_000)), "music")).toEqual([[0, 11_000]]);
  expect(spans(withHook(video([[0, 5000]], 60_000)), "music")).toEqual([[0, 5000]]);
});

test("music follows a title that lasts longer than the main track", () => {
  let doc = video([[0, 12_000]], 60_000);
  doc = run(doc, placeClip(doc, words("Bye", 4000), "overlay", 8000).ops);
  expect(spans(withHook(doc), "music")).toEqual([[0, 15_000]]);
});

test("music in parts stays without a gap, and music for a later moment moves with it", () => {
  const parts: [number, number][] = [
    [0, 4000],
    [4000, 6000],
    [8000, 10_000],
  ];
  expect(spans(withHook(video(parts, 60_000)), "music")).toEqual([
    [0, 4000],
    [4000, 6000],
    [11_000, 13_000],
  ]);
});
