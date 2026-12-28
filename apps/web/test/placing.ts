import {
  type AssetRef,
  applyOps,
  clipEnd,
  Op,
  type OpInput,
  type ProjectDoc,
} from "@picassio/core";
import { placeAsset } from "../src/dock/place.ts";

export const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );

export const talk: AssetRef = {
  id: "ast_talk",
  kind: "video",
  name: "talk.mp4",
  durationMs: 10_000,
  width: 1920,
  height: 1080,
  hasAudio: true,
};

export const add = (doc: ProjectDoc, asset: AssetRef, atMs: number) => {
  const { ops, clipId } = placeAsset(doc, asset, atMs);
  return { doc: run(doc, ops), clipId };
};

export const spans = (doc: ProjectDoc, role: string) =>
  doc.tracks.find((t) => t.role === role)!.clips.map((c) => [c.startMs, clipEnd(c)]);
