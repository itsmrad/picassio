import {
  type AssetRef,
  applyOps,
  clipEnd,
  emptyProject,
  Op,
  type OpInput,
  type ProjectDoc,
} from "@picassio/core";
import { expect, test } from "vitest";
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
const beep: AssetRef = {
  ...talk,
  id: "ast_beep",
  kind: "audio",
  name: "beep.wav",
  durationMs: 800,
};
const add = (doc: ProjectDoc, asset: AssetRef, atMs: number) => {
  const { ops, clipId } = placeAsset(doc, asset, atMs);
  return { doc: run(doc, ops), clipId };
};
const spans = (doc: ProjectDoc, role: string) =>
  doc.tracks.find((t) => t.role === role)!.clips.map((c) => [c.startMs, clipEnd(c)]);

test("video goes into the nearest cut and makes room, sound to a free place at the playhead", () => {
  let { doc } = add(emptyProject(), talk, 0);
  ({ doc } = add(doc, talk, 9000));
  ({ doc } = add(doc, { ...talk, id: "ast_still", kind: "image", durationMs: null }, 11_000));
  expect(spans(doc, "main")).toEqual([
    [0, 10_000],
    [10_000, 14_000],
    [14_000, 24_000],
  ]);
  ({ doc } = add(doc, beep, 3000));
  ({ doc } = add(doc, beep, 3400));
  expect(spans(doc, "sfx")).toEqual([
    [3000, 3800],
    [3800, 4600],
  ]);
});

test("a locked main track is refused, and never gets a second one beside it", () => {
  const { doc } = add(emptyProject(), talk, 0);
  const locked = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, locked: true })) };
  expect(() => add(locked, talk, 0)).toThrow(/"Main" is locked/);
});
