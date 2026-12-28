import {
  type AssetRef,
  type ClipInput,
  clipEnd,
  freeOnTop,
  maxDurationMs,
  newId,
  nextFreeStart,
  type OpInput,
  type ProjectDoc,
  STICKER_SCALE,
  snapToFrame,
  Track,
  type TrackRole,
} from "@picassio/core";
import { withoutEnding } from "../lib/format.ts";
import { reach } from "./clip-edits.ts";
import { picturesEnd } from "./fit.ts";

const PICTURE_MS = 4000;
/** A picture put on top at the end of the video starts this long before it. */
const LEAST_MS = 1000;
/** Sounds up to this long are usually effects; longer ones are music. */
const EFFECT_MS = 10_000;

const TRACK_NAMES: Record<TrackRole, string> = {
  main: "Main",
  overlay: "Overlay",
  captions: "Captions",
  voice: "Voice",
  music: "Music",
  sfx: "Effects",
};

type Unplaced<C> = C extends unknown ? Omit<C, "id" | "startMs"> : never;

/**
 * Edits that put a clip on the timeline. In the main track it goes to the cut nearest to `atMs`, and
 * what follows makes room. An overlay starts exactly at `atMs`, on a new track if there is no room or
 * another picture would cover it. Sound goes to the first free place from `atMs`.
 */
export function placeClip(
  doc: ProjectDoc,
  unplaced: Unplaced<ClipInput>,
  role: TrackRole,
  atMs: number,
): { ops: OpInput[]; clipId: string } {
  const ops: OpInput[] = [];
  const { durationMs } = unplaced;
  const from = snapToFrame(atMs, doc.canvas);
  const visual = role === "main" || role === "overlay";

  // A locked main track is refused with a message. There is never a second one.
  let track =
    role === "overlay"
      ? freeOnTop(doc, from, durationMs)
      : doc.tracks.find((t) => t.role === role && (role === "main" || !t.locked));
  if (!track) {
    track = Track.parse({
      id: newId("trk"),
      kind: visual ? "visual" : "audio",
      role,
      name: TRACK_NAMES[role],
    });
    // Over other pictures, under captions.
    const top = doc.tracks.findLastIndex((t) => t.kind === "visual" && t.role !== "captions");
    ops.push({ type: "track.add", track, ...(role === "overlay" && { index: top + 1 }) });
  }

  const clipId = newId("clip");
  const add = (startMs: number, ripple: "none" | "track" | "all") => {
    const clip = { ...unplaced, id: clipId, startMs } as ClipInput;
    ops.push({ type: "clip.add", trackId: track.id, clip, ripple });
  };
  if (role === "main") {
    const end = track.clips.length ? clipEnd(track.clips.at(-1)!) : 0;
    const cuts = [...track.clips.map((c) => c.startMs), end];
    const cut = cuts.reduce((a, b) => (Math.abs(b - atMs) < Math.abs(a - atMs) ? b : a));
    const ripple = cut === end ? "none" : reach(doc, track);
    add(cut, ripple);
    if (cut === 0 && ripple === "all") ops.push(...musicFromStart(doc, durationMs));
  } else {
    add(nextFreeStart(track, from, durationMs), "none");
  }
  return { ops, clipId };
}

/**
 * Something new before everything else also moves the music. These edits let music that played from the
 * very start do so again, and until the video ends if it did, as far as its file goes.
 */
function musicFromStart(doc: ProjectDoc, addedMs: number): OpInput[] {
  const videoEndMs = picturesEnd(doc);
  return doc.tracks.flatMap((track): OpInput[] => {
    if (track.role !== "music" || track.locked) return [];
    let endMs = 0;
    const opening = track.clips.filter((clip) => {
      if (clip.startMs !== endMs) return false;
      endMs = clipEnd(clip);
      return true;
    });
    const last = opening.at(-1);
    if (!last) return [];
    const moves = opening.map(({ id, startMs }) => ({ clipId: id, trackId: track.id, startMs }));
    const back: OpInput = { type: "clip.move", moves };
    const file = "assetId" in last ? doc.assets[last.assetId] : undefined;
    const toMs = Math.min(videoEndMs + addedMs, last.startMs + maxDurationMs(last, file));
    if (endMs < videoEndMs || toMs <= endMs) return [back];
    return [back, { type: "clip.trim", clipId: last.id, edge: "end", toMs, ripple: "none" }];
  });
}

export const roleOf = ({ kind, durationMs }: Pick<AssetRef, "kind" | "durationMs">): TrackRole =>
  kind !== "audio" ? "main" : (durationMs ?? 0) <= EFFECT_MS ? "sfx" : "music";

/** Edits that put an asset on the timeline. */
export function placeAsset(
  doc: ProjectDoc,
  asset: AssetRef,
  atMs: number,
  role: TrackRole = roleOf(asset),
): { ops: OpInput[]; clipId: string } {
  const durationMs = Math.max(1, asset.durationMs ?? PICTURE_MS);
  // A file can have a longer name than a clip.
  const name = withoutEnding(asset.name).slice(0, 200);
  const clip = { type: asset.kind, name, assetId: asset.id, durationMs };
  const { ops, clipId } = placeClip(doc, clip, role, atMs);
  if (!doc.assets[asset.id]) ops.unshift({ type: "asset.add", asset });
  return { ops, clipId };
}

/** Edits that show a picture or video over the others from `atMs`, and never after the video. */
export function placeOnTop(doc: ProjectDoc, asset: AssetRef, atMs: number, isSticker: boolean) {
  const end = picturesEnd(doc) || Number.POSITIVE_INFINITY;
  const from = Math.min(atMs, snapToFrame(end - LEAST_MS, doc.canvas));
  const { ops, clipId } = placeAsset(doc, asset, from, "overlay");
  for (const op of ops) {
    if (op.type !== "clip.add" || op.clip.type === "audio" || op.clip.type === "caption") continue;
    op.clip.durationMs = Math.min(op.clip.durationMs, end - op.clip.startMs);
    if (isSticker) op.clip.transform = { scale: STICKER_SCALE };
  }
  return { ops, clipId };
}
