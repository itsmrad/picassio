import {
  type AssetRef,
  type ClipInput,
  clipEnd,
  newId,
  nextFreeStart,
  type OpInput,
  type ProjectDoc,
  snapToFrame,
  Track,
  type TrackRole,
} from "@picassio/core";
import { reach } from "./clip-edits.ts";

const PICTURE_MS = 4000;
/** Sounds up to this long are usually effects; longer ones are music. */
const EFFECT_MS = 10_000;

export const withoutEnding = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, "") || name;

/**
 * Edits that put an asset on the timeline. Video and pictures go into the main track at the cut
 * nearest to `atMs`, and what follows makes room. Sound goes to the first free place from `atMs`.
 */
export function placeAsset(
  doc: ProjectDoc,
  asset: AssetRef,
  atMs: number,
  role: TrackRole = asset.kind !== "audio"
    ? "main"
    : (asset.durationMs ?? 0) <= EFFECT_MS
      ? "sfx"
      : "music",
): { ops: OpInput[]; clipId: string } {
  const ops: OpInput[] = [];
  if (!doc.assets[asset.id]) ops.push({ type: "asset.add", asset });

  // A locked main track is refused with a message. There is never a second one.
  let track = doc.tracks.find((t) => t.role === role && (role === "main" || !t.locked));
  if (!track) {
    const names = { main: "Main", voice: "Voice", music: "Music", sfx: "Effects" };
    track = Track.parse({
      id: newId("trk"),
      kind: asset.kind === "audio" ? "audio" : "visual",
      role,
      name: names[role as keyof typeof names] ?? "Overlay",
    });
    ops.push({ type: "track.add", track });
  }

  const clipId = newId("clip");
  const durationMs = Math.max(1, asset.durationMs ?? PICTURE_MS);
  const base = { id: clipId, name: withoutEnding(asset.name), assetId: asset.id, durationMs };
  const add = (startMs: number, ripple: "none" | "track" | "all") => {
    const clip = { ...base, type: asset.kind, startMs } as ClipInput;
    ops.push({ type: "clip.add", trackId: track.id, clip, ripple });
  };

  if (asset.kind === "audio") {
    add(nextFreeStart(track, snapToFrame(atMs, doc.canvas), durationMs), "none");
  } else {
    const end = track.clips.length ? clipEnd(track.clips.at(-1)!) : 0;
    const cuts = [...track.clips.map((c) => c.startMs), end];
    const cut = cuts.reduce((a, b) => (Math.abs(b - atMs) < Math.abs(a - atMs) ? b : a));
    add(cut, cut === end ? "none" : reach(doc, track));
  }
  return { ops, clipId };
}
