import {
  type AssetRef,
  clipEnd,
  isFree,
  newId,
  type OpInput,
  type ProjectDoc,
  type Sound,
  snapToFrame,
  soundClips,
} from "@picassio/core";
import { newTrack } from "../timeline/edit.ts";

const FADE_MS = 1500;
/** With less video than this left to play under, a sound plays once to its own end. */
const LEAST_MS = 1000;

/** Where the pictures and voices end. Music and effects follow the video, and do not make it longer. */
const videoEnd = (doc: ProjectDoc) =>
  Math.max(
    0,
    ...doc.tracks
      .filter((t) => t.role !== "music" && t.role !== "sfx")
      .flatMap((t) => t.clips.map(clipEnd)),
  );

/**
 * Edits that start a sound at `atMs`. One that can loop plays until the video ends and fades out
 * there. It goes on a new track when others are taken at that time.
 */
export function placeSound(doc: ProjectDoc, sound: Sound, asset: AssetRef, atMs: number) {
  const from = snapToFrame(atMs, doc.canvas);
  const left = videoEnd(doc) - from;
  const lengthMs = sound.loop && left >= LEAST_MS ? left : sound.durationMs;
  const clips = soundClips(sound, lengthMs);
  const total = clips.reduce((sum, clip) => sum + clip.durationMs, 0);

  const role = sound.kind === "music" ? "music" : "sfx";
  const known = doc.tracks.find((t) => t.role === role && !t.locked && isFree(t, from, total));
  const track = known ? { id: known.id, op: null } : newTrack(doc, role);
  const ids = clips.map(() => newId("clip"));
  const ops: OpInput[] = [
    ...(doc.assets[asset.id] ? [] : [{ type: "asset.add" as const, asset }]),
    ...(track.op ? [track.op] : []),
    ...clips.map((clip, i): OpInput => {
      const cutShort = i === clips.length - 1 && clip.inMs + clip.durationMs < sound.durationMs;
      return {
        type: "clip.add",
        trackId: track.id,
        clip: {
          type: "audio",
          id: ids[i]!,
          name: sound.name,
          assetId: asset.id,
          ...clip,
          startMs: from + clip.startMs,
          fadeOutMs: cutShort ? Math.min(FADE_MS, clip.durationMs) : 0,
        },
      };
    }),
  ];
  return { ops, ids };
}
