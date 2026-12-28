import {
  type AssetRef,
  type ClipInput,
  isFree,
  newId,
  type OpInput,
  type ProjectDoc,
  snapToFrame,
  type TrackRole,
} from "@picassio/core";
import { withoutEnding } from "../lib/format.ts";
import { newTrack } from "../timeline/edit.ts";

/** A track of this kind with room at that time: one that is there, or a new one with the edit for it. */
export function trackFor(doc: ProjectDoc, role: TrackRole, from: number, durationMs: number) {
  const known = doc.tracks.find((t) => t.role === role && !t.locked && isFree(t, from, durationMs));
  return known ? { id: known.id, op: null } : newTrack(doc, role);
}

/**
 * Edits that put a recorded voice exactly at `atMs`, because it was spoken to what shows there. It
 * goes on a new track when others are taken at that time.
 */
export function placeTake(doc: ProjectDoc, asset: AssetRef, atMs: number): { ops: OpInput[] } {
  const startMs = snapToFrame(atMs, doc.canvas);
  const durationMs = Math.max(1, asset.durationMs ?? 1);
  const track = trackFor(doc, "voice", startMs, durationMs);
  const name = withoutEnding(asset.name);
  const clip = { type: "audio", id: newId("clip"), name, assetId: asset.id, startMs, durationMs };
  return {
    ops: [
      ...(doc.assets[asset.id] ? [] : [{ type: "asset.add" as const, asset }]),
      ...(track.op ? [track.op] : []),
      { type: "clip.add", trackId: track.id, clip: clip as ClipInput },
    ],
  };
}
