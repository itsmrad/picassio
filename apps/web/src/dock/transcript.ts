import {
  type ClipOf,
  findClip,
  isSourced,
  mergeRanges,
  newId,
  type OpInput,
  type ProjectDoc,
  type Range,
  type SpokenWord,
  Track,
} from "@picassio/core";
import { rewordCue } from "./clip-edits.ts";

/** The text to read and edit: captions, with their corrected spelling, and what no caption shows. */
export function shownWords(spoken: SpokenWord[], captions: SpokenWord[]): SpokenWord[] {
  if (!captions.length) return spoken;
  let next = 0;
  const uncovered = spoken.filter((word) => {
    const middle = (word.startMs + word.endMs) / 2;
    while (next < captions.length && captions[next]!.endMs <= middle) next++;
    return !(next < captions.length && captions[next]!.startMs <= middle);
  });
  return [...captions, ...uncovered].sort((a, b) => a.startMs - b.startMs);
}

/** Files in the project where someone may be talking. */
export function talkingAssets(doc: ProjectDoc): string[] {
  const found = new Set<string>();
  for (const track of doc.tracks) {
    if (track.muted || track.role === "music" || track.role === "sfx") continue;
    for (const clip of track.clips)
      if (isSourced(clip) && !clip.muted && doc.assets[clip.assetId]?.hasAudio !== false)
        found.add(clip.assetId);
  }
  return [...found];
}

/** Removes time from the whole video. The last part goes first, so the others stay in place. */
export const cutOps = (ranges: Range[]): OpInput[] =>
  mergeRanges(ranges)
    .reverse()
    .map(([startMs, endMs]) => ({ type: "range.delete", startMs, endMs }));

/** The track captions go on, and the edit that adds it if there is none. */
export function captionTrack(doc: ProjectDoc): { track: Track; ops: OpInput[] } {
  const known = doc.tracks.find((t) => t.role === "captions" && !t.locked);
  if (known) return { track: known, ops: [] };
  const track = Track.parse({
    id: newId("trk"),
    kind: "visual",
    role: "captions",
    name: "Captions",
    captionStyle: {},
  });
  return { track, ops: [{ type: "track.add", track }] };
}

/** Corrects one word of a caption and keeps its time. No text takes the word out of the caption. */
export function rewordOps(doc: ProjectDoc, word: SpokenWord, text: string): OpInput[] {
  const clip = findClip(doc, word.clipId)?.clip as ClipOf<"caption">;
  const at = clip.words.findIndex((w) => clip.startMs + w.startMs === word.startMs);
  const next = clip.words.map((w, i) => (i === at ? text.trim() : w.text)).join(" ");
  if (!next.trim()) return [{ type: "clip.remove", clipIds: [clip.id], ripple: "none" }];
  return [{ type: "clip.update", clipId: clip.id, patch: { words: rewordCue(clip, next) } }];
}
