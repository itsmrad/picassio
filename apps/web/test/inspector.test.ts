import {
  type AssetRef,
  applyOps,
  CaptionClip,
  type Clip,
  clipEnd,
  emptyProject,
  findClip,
  Op,
  type OpInput,
  type ProjectDoc,
  type SourcedClip,
} from "@picassio/core";
import { expect, test } from "vitest";
import {
  type AnimatedClip,
  clearKeyframes,
  rewordCue,
  setValues,
  speedOps,
  toggleKeyframe,
} from "../src/dock/clip-edits.ts";
import { placeAsset } from "../src/dock/place.ts";

const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const talk: AssetRef = {
  id: "ast_talk",
  kind: "video",
  name: "talk.mp4",
  durationMs: 10_000,
  width: 1920,
  height: 1080,
  hasAudio: true,
};
const add = (doc: ProjectDoc, asset: AssetRef, atMs: number) => {
  const { ops, clipId } = placeAsset(doc, asset, atMs);
  return { doc: run(doc, ops), clipId };
};
const spans = (doc: ProjectDoc, role: string) =>
  doc.tracks.find((t) => t.role === role)!.clips.map((c) => [c.startMs, clipEnd(c)]);
const patch = (doc: ProjectDoc, clip: Clip, change: Record<string, unknown>) =>
  run(doc, [{ type: "clip.update", clipId: clip.id, patch: change }]);
const clipOf = (doc: ProjectDoc, id: string) => findClip(doc, id)!.clip;

test("a new speed keeps the same part of the source and moves the clips after it", () => {
  const first = add(emptyProject(), talk, 0);
  const { doc } = add(first.doc, talk, 10_000);
  const clip = clipOf(doc, first.clipId) as SourcedClip;
  expect(spans(run(doc, speedOps(doc, [clip], 0.5)), "main")).toEqual([
    [0, 20_000],
    [20_000, 30_000],
  ]);
  const all = doc.tracks[0]!.clips as SourcedClip[];
  expect(spans(run(doc, speedOps(doc, all, 2)), "main")).toEqual([
    [0, 5000],
    [5000, 10_000],
  ]);
});

test("values change at the playhead once they have keyframes", () => {
  let { doc, clipId } = add(emptyProject(), talk, 0);
  const clip = () => clipOf(doc, clipId) as AnimatedClip;
  const keys = () => clip().transform.keyframes.scale?.map((k) => [k.atMs, k.value]);

  doc = patch(doc, clip(), setValues(clip(), { scale: 2 }, 1000));
  expect([clip().transform.scale, keys()]).toEqual([2, undefined]);

  doc = patch(doc, clip(), toggleKeyframe(clip(), ["scale"], { scale: 2 }, 1000));
  doc = patch(doc, clip(), setValues(clip(), { scale: 3 }, 4000));
  doc = patch(doc, clip(), setValues(clip(), { scale: 4 }, 4010));
  expect(keys()).toEqual([
    [1000, 2],
    [4000, 4],
  ]);

  // The right half of a split has already played the first part of its animation.
  doc = run(doc, [{ type: "clip.split", clipId, atMs: 2000, newClipId: "right" }]);
  const right = clipOf(doc, "right") as AnimatedClip;
  doc = patch(doc, right, setValues(right, { scale: 9 }, 4000));
  expect((clipOf(doc, "right") as AnimatedClip).transform.keyframes.scale![1]!.value).toBe(9);

  doc = patch(doc, clip(), toggleKeyframe(clip(), ["scale"], { scale: 4 }, 1000));
  doc = patch(doc, clip(), clearKeyframes(["scale"], { scale: 1.5 }));
  expect([clip().transform.scale, keys()]).toEqual([1.5, []]);
});

test("corrected captions keep the times of words that did not change", () => {
  const words = [
    { text: "Watr", startMs: 0, endMs: 500 },
    { text: "goes", startMs: 500, endMs: 900 },
    { text: "first", startMs: 900, endMs: 1900 },
  ];
  const cue = CaptionClip.parse({ type: "caption", id: "c", startMs: 0, durationMs: 2000, words });
  const times = (text: string) => rewordCue(cue, text).map((w) => [w.text, w.startMs, w.endMs]);
  expect(times("Water goes first")).toEqual([
    ["Water", 0, 500],
    ["goes", 500, 900],
    ["first", 900, 1900],
  ]);
  expect(times("Watr goes in first")).toEqual([
    ["Watr", 0, 500],
    ["goes", 500, 767],
    ["in", 767, 900],
    ["first", 900, 1900],
  ]);
  expect(times("goes first").map(([text]) => text)).toEqual(["goes", "first"]);
  expect(times("so Watr goes first")[0]).toEqual(["so", 0, 167]);
});
