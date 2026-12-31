import {
  AssetRef,
  type ClipOf,
  captionCues,
  clipEnd,
  newCaptionStyle,
  newId,
  type ProjectDoc,
  type Range,
  type Track,
} from "@picassio/core";
import { type Asset, Assets } from "../../assets/service.ts";
import { FPS, type Made, SIZES } from "../../films/index-page.ts";
import type { Take } from "../../films/store.ts";
import type { Draft } from "../draft.ts";

/** Quiet before a line, in seconds. */
export const BEFORE = 0.1;

type Shown = { clip: ClipOf<"video">; track: Track; take: Take };
/** Where a shot is on the timeline, in any version. It can be there twice, or cut into several clips. */
export function shownOf(doc: ProjectDoc, takes: Take[], shotId: string): Shown[] {
  const byFile = new Map(takes.filter((t) => t.shotId === shotId).map((t) => [t.assetId, t]));
  return doc.tracks
    .flatMap((track) =>
      track.clips.flatMap((clip) => {
        const take = clip.type === "video" && byFile.get(clip.assetId);
        return take ? [{ clip, track, take }] : [];
      }),
    )
    .sort((a, b) => a.clip.startMs - b.clip.startMs);
}

export interface Placing {
  takes: Take[];
  /** All shots, in their order. */
  names: string[];
  shotId: string;
  /** The new version, and what it was made from. */
  file: Asset;
  made: Made;
  voice?: Asset;
  /** What the version on the timeline was made from, if there is one. */
  before?: Made;
}

/** Puts a shot on the timeline: in the place of its last version, or between its neighbours. */
export function place(draft: Draft, placing: Placing) {
  const { takes, shotId, file, made, voice, before } = placing;
  for (const asset of [file, voice]) {
    if (asset && !draft.doc.assets[asset.id])
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
  }
  const old = shownOf(draft.doc, takes, shotId);
  if (!old.length || !before) {
    const clip = addNew(draft, placing);
    if (voice) addVoice(draft, shotId, voice, clip);
    else addCaptions(draft, made, clip);
    return;
  }
  // What a person cut out of the voice or wrote into the captions stays, as long as the same is said.
  const isOtherVoice = before.voice !== made.voice;
  const isSaidAnew = isOtherVoice || textOf(before) !== textOf(made);
  const hadCaptions =
    isSaidAnew && old.map(({ clip }) => removeCaptions(draft, clip)).some(Boolean);
  if (isOtherVoice && before.voice) removeVoice(draft, before.voice);
  if (before.shape !== made.shape && isSize(draft.doc, before.shape))
    draft.do({ type: "project.update", canvas: SIZES[made.shape] });
  for (const one of old.toReversed()) swap(draft, one, file);
  for (const { clip } of shownOf(draft.doc, takes, shotId)) {
    if (isOtherVoice && voice) addVoice(draft, shotId, voice, clip);
    if (isSaidAnew && (!voice || (before.voice && hadCaptions))) addCaptions(draft, made, clip);
  }
}

const textOf = ({ words }: Made) => words.map(({ text }) => text).join(" ");
const isSize = ({ canvas }: ProjectDoc, shape: Made["shape"]) =>
  canvas.width === SIZES[shape].width && canvas.height === SIZES[shape].height;

function addNew(draft: Draft, { takes, names, shotId, file, made }: Placing): ClipOf<"video"> {
  if (draft.doc.tracks.every(({ clips }) => !clips.length))
    draft.do({ type: "project.update", canvas: { ...SIZES[made.shape], fps: FPS } });
  const main = draft.doc.tracks.find(({ role }) => role === "main")!;
  const at = names.indexOf(shotId);
  const clipsOf = (ids: string[]) =>
    ids.flatMap((id) => shownOf(draft.doc, takes, id).map(({ clip }) => clip));
  const ends = clipsOf(names.slice(0, at)).map(clipEnd);
  const starts = clipsOf(names.slice(at + 1)).map(({ startMs }) => startMs);
  const last = main.clips.at(-1);
  const startMs = ends.length
    ? Math.max(...ends)
    : starts.length
      ? Math.min(...starts)
      : last
        ? clipEnd(last)
        : 0;
  const id = newId("clip");
  draft.do({
    ...{ type: "clip.add", trackId: main.id, ripple: "all" },
    clip: {
      ...{ type: "video", id, name: shotId, assetId: file.id, inMs: 0, startMs },
      ...{ durationMs: Math.floor(file.durationMs!), transform: { fit: "cover" } },
    },
  });
  return shownIn(draft.doc, id);
}

const shownIn = (doc: ProjectDoc, id: string) =>
  doc.tracks.flatMap(({ clips }) => clips).find((clip) => clip.id === id) as ClipOf<"video">;

/** Another video in the same clip. One that reached the end of the old video reaches the new end. */
function swap(draft: Draft, { clip, track }: Shown, file: Asset) {
  const [before, after] = [draft.doc.assets[clip.assetId]!.durationMs!, file.durationMs!];
  const end = clip.inMs + clip.durationMs * clip.speed;
  const wanted = end >= before - 100 ? after : Math.min(end, after);
  const durationMs = Math.floor((wanted - clip.inMs) / clip.speed);
  const ripple = track.role === "main" ? "all" : "none";
  if (durationMs < 1) return draft.do({ type: "clip.remove", clipIds: [clip.id], ripple });
  const trim = {
    ...({ type: "clip.trim", clipId: clip.id, edge: "end", ripple } as const),
    toMs: clip.startMs + durationMs,
  };
  const change = { type: "clip.update", clipId: clip.id, patch: { assetId: file.id } } as const;
  if (durationMs === clip.durationMs) draft.do(change);
  else if (durationMs < clip.durationMs) draft.do(trim, change);
  else draft.do(change, trim);
}

function removeVoice(draft: Draft, assetId: string) {
  const clipIds = draft.doc.tracks
    .filter(({ role, locked }) => role !== "main" && !locked)
    .flatMap(({ clips }) => clips.filter((c) => c.type === "audio" && c.assetId === assetId))
    .map(({ id }) => id);
  if (clipIds.length) draft.do({ type: "clip.remove", clipIds });
}

/** The part of the voice that belongs to what this clip shows of its shot. */
function addVoice(draft: Draft, name: string, voice: Asset, clip: ClipOf<"video">) {
  const { inMs, speed } = clip;
  const quiet = BEFORE * 1000;
  const from = Math.max(0, inMs - quiet);
  const to = Math.min(voice.durationMs!, inMs + clip.durationMs * speed - quiet);
  const durationMs = Math.floor((to - from) / speed);
  if (durationMs < 1) return;
  const startMs = clip.startMs + Math.round((from + quiet - inMs) / speed);
  const track = draft.trackFor("voice", startMs, durationMs);
  draft.do({
    ...{ type: "clip.add", trackId: track.id },
    clip: {
      ...{ type: "audio", id: newId("clip"), name, assetId: voice.id },
      ...{ startMs, durationMs, inMs: from, speed },
    },
  });
}

/** Where nobody speaks, the words are read. */
function addCaptions(draft: Draft, { words }: Made, clip: ClipOf<"video">) {
  const end = clipEnd(clip);
  const at = (seconds: number) =>
    clip.startMs + Math.round((seconds * 1000 - clip.inMs) / clip.speed);
  const seen = words
    .map(({ text, from, to }) => ({ text, startMs: at(from), endMs: at(to) }))
    .filter(({ startMs, endMs }) => (startMs + endMs) / 2 > clip.startMs && startMs < end - 1)
    .map((word) => ({
      ...{ ...word, clipId: clip.id, clipEndMs: end },
      ...{ startMs: Math.max(clip.startMs, word.startMs), endMs: Math.min(end, word.endMs) },
    }));
  if (!seen.length) return;
  const track = draft.trackFor("captions", clip.startMs, clip.durationMs);
  const cues = captionCues(seen, newCaptionStyle(draft.doc, track).wordsPerCue);
  draft.do(...cues.map((cue) => ({ type: "clip.add" as const, trackId: track.id, clip: cue })));
}

/** Only those that begin over this one clip. Others may lie between two clips of the same shot. */
function removeCaptions(draft: Draft, clip: ClipOf<"video">) {
  const clipIds = draft.doc.tracks
    .filter(({ role, locked }) => role === "captions" && !locked)
    .flatMap(({ clips }) => clips)
    .filter(({ startMs }) => startMs >= clip.startMs && startMs < clipEnd(clip))
    .map(({ id }) => id);
  if (clipIds.length) draft.do({ type: "clip.remove", clipIds });
  return clipIds.length > 0;
}

/** Takes a shot off the timeline with all that lies over it, and closes the gap. */
export function removeShot(draft: Draft, takes: Take[], shotId: string) {
  for (const { clip, track } of shownOf(draft.doc, takes, shotId).toReversed()) {
    const ripple = track.role === "main" ? "all" : "none";
    draft.do({ type: "clip.remove", clipIds: [clip.id], ripple });
  }
}

/**
 * Plays the shots in this order. Each takes along what lies over it. Other clips, and a second copy
 * of a shot, are the work of the person and stay in their places between them.
 */
export function reorder(draft: Draft, takes: Take[], names: string[]) {
  const shotOf = new Map(takes.map(({ assetId, shotId }) => [assetId, shotId]));
  const { clips } = draft.doc.tracks.find(({ role }) => role === "main")!;
  const blocks: { shot?: string; ranges: Range[] }[] = [];
  const met = new Set<string>();
  for (const [i, clip] of clips.entries()) {
    const range: Range = [clip.startMs, clips[i + 1]?.startMs ?? clipEnd(clip)];
    const shot = clip.type === "video" ? shotOf.get(clip.assetId) : undefined;
    const last = blocks.at(-1);
    if (shot && last?.shot === shot) last.ranges.push(range);
    else blocks.push({ shot: shot && !met.has(shot) ? shot : undefined, ranges: [range] });
    if (shot) met.add(shot);
  }
  const place = ({ shot }: { shot?: string }) => names.indexOf(shot!);
  const inOrder = blocks.filter(({ shot }) => shot).sort((a, b) => place(a) - place(b));
  const wanted = blocks.map((block) => (block.shot ? inOrder.shift()! : block));
  if (wanted.every((block, i) => block === blocks[i])) return;
  const start = clips[0]!.startMs;
  const sections = wanted.flatMap(({ ranges }) => ranges);
  draft.rearrange(start > 0 ? [[0, start], ...sections] : sections);
}
