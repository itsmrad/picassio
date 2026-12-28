import {
  type Clip,
  type Cut,
  clipEnd,
  findClip,
  findWords,
  isSourced,
  mergeRanges,
  newId,
  type OpInput,
  type ProjectDoc,
  plain,
  type Range,
  type SourcedClip,
  type SpokenWord,
  Track,
} from "@picassio/core";
import { MOST_WORDS, rewordCue } from "./clip-edits.ts";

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

/** Where something is said. Without a match of whole words, the words that contain it. */
export function search(words: SpokenWord[], text: string): SpokenWord[][] {
  const whole = findWords(words, text);
  const part = plain(text);
  if (whole.length || !part) return whole;
  return words.filter((word) => plain(word.text).includes(part)).map((word) => [word]);
}

export interface Found<C extends Clip = Clip> {
  clip: C;
  track: Track;
}

/** Whether someone may be talking in a clip. */
export const speaks = (doc: ProjectDoc, found: Found): found is Found<SourcedClip> => {
  const { clip, track } = found;
  if (track.muted || track.role === "music" || track.role === "sfx") return false;
  return isSourced(clip) && !clip.muted && doc.assets[clip.assetId]?.hasAudio !== false;
};

/** Files in the project where someone may be talking. */
export function talkingAssets(doc: ProjectDoc): string[] {
  const found = doc.tracks.flatMap((track) => track.clips.map((clip): Found => ({ clip, track })));
  return [...new Set(found.flatMap((f) => (speaks(doc, f) ? [f.clip.assetId] : [])))];
}

/** Removes time from the whole video. The last part goes first, so the others stay in place. */
export const cutOps = (ranges: Range[]): OpInput[] =>
  mergeRanges(ranges)
    .reverse()
    .map(([startMs, endMs]) => ({ type: "range.delete", startMs, endMs }));

/** The parts of `cuts` that lie in these clips. What is left of one may be too short to matter. */
export function cutsIn(clips: Clip[], cuts: Cut[]): Cut[] {
  const chosen = mergeRanges(clips.map((clip): Range => [clip.startMs, clipEnd(clip)]));
  return cuts.flatMap((cut) =>
    chosen
      .map(([from, to]) => ({
        ...cut,
        startMs: Math.max(cut.startMs, from),
        endMs: Math.min(cut.endMs, to),
      }))
      .filter((part) => part.endMs - part.startMs >= 40),
  );
}

/** A name for a part that stays the same when its clip moves: the clip, and the time in its file. */
export function cutName(doc: ProjectDoc, cut: Cut): string {
  const { inMs, startMs, speed } = findClip(doc, cut.clipId)!.clip as SourcedClip;
  return `${cut.reason} ${cut.clipId} ${Math.round(inMs + (cut.startMs - startMs) * speed)}`;
}

/**
 * A locked track that would no longer fit the rest when that is cut from `fromMs` on. Music goes on
 * under a cut as it is.
 */
export const staysBehind = (doc: ProjectDoc, fromMs: number): Track | undefined =>
  doc.tracks.find(
    (track) =>
      track.locked && track.role !== "music" && track.clips.some((clip) => clipEnd(clip) > fromMs),
  );

/** The captions people see. A locked track counts too, or its captions would be made twice. */
export function captionsOf(doc: ProjectDoc): Track | undefined {
  const tracks = doc.tracks.filter((t) => t.role === "captions");
  const full = tracks.filter((t) => t.clips.length);
  const among = full.length ? full : tracks;
  return among.find((t) => !t.locked) ?? among[0];
}

/** The track captions go on, and the edit that adds it if there is none. */
export function captionTrack(doc: ProjectDoc): { track: Track; ops: OpInput[] } {
  const known = captionsOf(doc);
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

/**
 * Names for words that stay the same when the video is cut or something is undone, unlike their
 * numbers: the clip, the time inside it, and the word itself.
 */
export function wordNames(doc: ProjectDoc, words: SpokenWord[]): string[] {
  const starts = new Map(doc.tracks.flatMap((t) => t.clips.map((c) => [c.id, c.startMs])));
  return words.map((w) => `${w.clipId} ${w.startMs - (starts.get(w.clipId) ?? 0)} ${w.text}`);
}

interface NamedWords {
  words: SpokenWord[];
  names: string[];
}

/** Where a word is after an edit, also when its clip was split, joined, or cut. null: it is gone. */
export function follow(before: NamedWords, after: NamedWords, at: number): number | null {
  const named = after.names.indexOf(before.names[at]!);
  if (named >= 0) return named;
  // It keeps its place counted from the start or from the end, if all words on that side stayed.
  const longer = after.words.length - before.words.length;
  const stayed = (from: number, to: number, by: number) =>
    before.words.slice(from, to).every((w, i) => after.words[from + i + by]?.text === w.text);
  if (stayed(0, at + 1, 0)) return at;
  if (at + longer >= 0 && stayed(at, before.words.length, longer)) return at + longer;
  const respelled = !longer && stayed(0, at, 0) && stayed(at + 1, before.words.length, 0);
  return respelled ? at : null;
}

/** The caption a word is in, and its place there. */
function inCue(doc: ProjectDoc, word: SpokenWord) {
  const found = findClip(doc, word.clipId);
  if (found?.clip.type !== "caption") return null;
  const { clip, track } = found;
  const at = clip.words.findIndex(
    (w) => w.text === word.text && clip.startMs + w.startMs === word.startMs,
  );
  return at < 0 ? null : { clip, track, at };
}

/** Corrects one word of a caption and keeps its time. No text takes the word out of the caption. */
export function rewordOps(doc: ProjectDoc, word: SpokenWord, text: string): OpInput[] {
  const found = inCue(doc, word);
  if (!found) return [];
  const { clip, at } = found;
  const only = { ...clip, words: [clip.words[at]!] };
  const words = clip.words.toSpliced(at, 1, ...(text.trim() ? rewordCue(only, text) : []));
  if (!words.length) return [{ type: "clip.remove", clipIds: [clip.id], ripple: "none" }];
  return [{ type: "clip.update", clipId: clip.id, patch: { words } }];
}

/** Starts a new caption at this word. null when it already starts one, or is in none. */
export function splitOps(doc: ProjectDoc, word: SpokenWord): OpInput[] | null {
  const found = inCue(doc, word);
  if (!found?.at) return null;
  const { clip } = found;
  return [{ type: "clip.split", clipId: clip.id, atMs: word.startMs, newClipId: newId("clip") }];
}

/** Joins the caption that starts at this word to the one before it. null when there is none, or no room. */
export function joinOps(doc: ProjectDoc, word: SpokenWord): OpInput[] | null {
  const found = inCue(doc, word);
  if (!found || found.at) return null;
  const { clip, track } = found;
  const before = track.clips[track.clips.indexOf(clip) - 1];
  if (before?.type !== "caption") return null;
  if (before.words.length + clip.words.length > MOST_WORDS) return null;
  const later = clip.startMs - before.startMs;
  const words = [
    ...before.words,
    ...clip.words.map((w) => ({ ...w, startMs: w.startMs + later, endMs: w.endMs + later })),
  ];
  return [
    { type: "clip.remove", clipIds: [clip.id], ripple: "none" },
    {
      type: "clip.update",
      clipId: before.id,
      patch: { words, durationMs: clipEnd(clip) - before.startMs },
    },
  ];
}
