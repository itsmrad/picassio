import {
  applyOps,
  type Clip,
  captionCues,
  clipEnd,
  isSourced,
  isVisual,
  maxDurationMs,
  newId,
  Op,
  type OpInput,
  type ProjectDoc,
  phrases,
  projectDurationMs,
  type Range,
  type SourcedClip,
  sourceAfter,
  spokenWords,
  type Track,
  type Transcripts,
  type TranscriptWord,
} from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { captionsOf, type Found, speaks, staysBehind } from "./transcript.ts";

/** Words of a file that no clip plays. They go back in after `clip`, or before it with `head`. */
export interface CutWords {
  /** Stays the same while other words are cut or brought back. */
  key: string;
  text: string;
  count: number;
  clipId: string;
  head: boolean;
  /** Where they go on the timeline. */
  atMs: number;
  /** What to play again of the file. */
  source: Range;
  /** All that was cut there from the file. */
  hole: Range;
}

/** Longest silence that comes back with a word. */
const PAUSE_MS = 1000;
const sourceEnd = (clip: SourcedClip) => sourceAfter(clip, clip.durationMs);

/** What was cut from the recordings in the project, phrase by phrase, in the order of the video. */
export function cutWords(doc: ProjectDoc, transcripts: Transcripts): CutWords[] {
  const byAsset = new Map<string, SourcedClip[]>();
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      const found: Found = { clip, track };
      if (!speaks(doc, found)) continue;
      const { assetId } = found.clip;
      if (!byAsset.has(assetId)) byAsset.set(assetId, []);
      byAsset.get(assetId)!.push(found.clip);
    }
  }
  const cuts: CutWords[] = [];
  for (const [assetId, clips] of byAsset) {
    const words = transcripts.get(assetId) ?? [];
    let next = 0;
    let before: SourcedClip | null = null;
    let playedTo = 0;
    const middle = (word: TranscriptWord) => (word.startMs + word.endMs) / 2;
    const add = (missing: TranscriptWord[], hole: Range, clip: SourcedClip, head: boolean) => {
      const spoken = missing.map((w) => ({ ...w, clipId: clip.id, clipEndMs: hole[1] }));
      let at = 0;
      for (const { text, words } of phrases(spoken)) {
        const first = words[0]!;
        const last = words.at(-1)!;
        const previous = missing[at - 1];
        at += words.length;
        const following = missing[at];
        cuts.push({
          key: `${assetId} ${first.startMs}`,
          text,
          count: words.length,
          clipId: clip.id,
          head,
          atMs: head ? clip.startMs : clipEnd(clip),
          source: [
            Math.max(previous?.endMs ?? hole[0], first.startMs - PAUSE_MS),
            Math.min(following?.startMs ?? hole[1], last.endMs + PAUSE_MS),
          ],
          hole,
        });
      }
    };
    const until = (ms: number) => {
      const from = next;
      while (next < words.length && middle(words[next]!) < ms) next++;
      return words.slice(from, next);
    };
    for (const clip of clips.sort((a, b) => a.inMs - b.inMs)) {
      const missing = until(clip.inMs);
      if (missing.length) add(missing, [playedTo, clip.inMs], before ?? clip, !before);
      const end = sourceEnd(clip);
      until(end);
      if (!before || end > playedTo) {
        before = clip;
        playedTo = Math.max(playedTo, end);
      }
    }
    const rest = words.slice(next);
    if (before && rest.length)
      add(rest, [playedTo, doc.assets[assetId]?.durationMs ?? rest.at(-1)!.endMs], before, false);
  }
  return cuts.sort((a, b) => a.atMs - b.atMs || +a.head - +b.head);
}

/** The locked track that keeps cut words from coming back: their own, or one that would not move along. */
export const lockedAgainst = (doc: ProjectDoc, cut: CutWords): Track | undefined =>
  doc.tracks.find((t) => t.locked && t.clips.some((c) => c.id === cut.clipId)) ??
  staysBehind(doc, cut.atMs);

/** How far into its content a clip starts, at the speed it plays. */
const contentStart = (clip: Clip) =>
  isSourced(clip)
    ? clip.inMs / clip.speed
    : isVisual(clip) && "offsetMs" in clip
      ? clip.offsetMs
      : 0;

/**
 * Makes room for cut words and plays them again, with what was cut from the other tracks there.
 * Captions get the words of the transcript, because a corrected spelling went with the cut.
 */
export function bringBackOps(doc: ProjectDoc, cut: CutWords, transcripts: Transcripts): OpInput[] {
  const { atMs } = cut;
  const ops: OpInput[] = [];
  let now = doc;
  const add = (op: OpInput) => {
    ops.push(op);
    now = applyOps(now, [Op.parse(op)]);
  };
  const track = doc.tracks.find((t) => t.clips.some((c) => c.id === cut.clipId))!;
  const clip = track.clips.find((c) => c.id === cut.clipId) as SourcedClip;
  const [from, to] = cut.source;
  const lengthMs = Math.max(1, Math.round((to - from) / clip.speed));
  /** Where it starts in what was cut, and how long all of that was, on the timeline. */
  const skipped = (from - cut.hole[0]) / clip.speed;
  const holeMs = (cut.hole[1] - cut.hole[0]) / clip.speed;

  const captions = captionsOf(doc);
  if (captions && !captions.locked) {
    // Words that came together after the cut were put in one caption. It opens here again.
    const across = captions.clips.find((c) => c.startMs < atMs && clipEnd(c) > atMs);
    if (across?.type === "caption") {
      const early = across.words.filter(
        (w) => across.startMs + (w.startMs + w.endMs) / 2 < atMs,
      ).length;
      if (early && early < across.words.length)
        add({ type: "clip.split", clipId: across.id, atMs, newClipId: newId("clip") });
      else
        add({
          type: "clip.trim",
          clipId: across.id,
          edge: early ? "end" : "start",
          toMs: atMs,
        });
    }
  }

  if (!cut.head && skipped < 1)
    add({
      type: "clip.trim",
      clipId: clip.id,
      edge: "end",
      toMs: atMs + lengthMs,
      ripple: "all",
    });
  else add(piece(track, clip, atMs, from, lengthMs, "all"));

  const isEnd = projectDurationMs(doc) <= atMs;
  for (const other of doc.tracks) {
    if (other === track || other.locked || other.role === "captions") continue;
    for (const op of refill(doc, other, { atMs, lengthMs, skipped, holeMs, isEnd })) add(op);
  }

  if (captions?.clips.length && !captions.locked) {
    // Someone else may have been talking at the same time, and is heard again too.
    const words = spokenWords(now, transcripts).flatMap((word) => {
      const middle = (word.startMs + word.endMs) / 2;
      if (middle < atMs || middle >= atMs + lengthMs) return [];
      const startMs = Math.max(atMs, word.startMs);
      const endMs = Math.min(atMs + lengthMs, word.endMs);
      return [{ ...word, startMs, endMs, clipEndMs: atMs + lengthMs }];
    });
    for (const cue of captionCues(words, captionStyleOf(captions).wordsPerCue))
      add({ type: "clip.add", trackId: captions.id, clip: cue });
  }
  return ops;
}

/** A part of the same file with the same settings, but without the openings of the clip. */
function piece(
  track: Track,
  clip: SourcedClip,
  startMs: number,
  inMs: number,
  durationMs: number,
  ripple: "all" | "none",
): OpInput {
  const part = { ...clip, id: newId("clip"), startMs, inMs, durationMs, fadeInMs: 0, fadeOutMs: 0 };
  if (part.type === "video") {
    part.transitionIn = null;
    part.offsetMs = Math.max(0, Math.round(part.offsetMs + (inMs - clip.inMs) / clip.speed));
  }
  return { type: "clip.add", trackId: track.id, clip: part, ripple };
}

/** Fills the room that was made on another track with what was cut from it, or with what is there. */
function refill(
  doc: ProjectDoc,
  track: Track,
  room: { atMs: number; lengthMs: number; skipped: number; holeMs: number; isEnd: boolean },
): OpInput[] {
  const { atMs, lengthMs, skipped, holeMs, isEnd } = room;
  const endMs = atMs + lengthMs;
  const before = track.clips.find((c) => clipEnd(c) === atMs);
  const after = track.clips.find((c) => c.startMs === atMs);
  const across = track.clips.find((c) => c.startMs < atMs && clipEnd(c) > atMs);
  const lengthen = (clip: Clip): OpInput[] => {
    const asset = "assetId" in clip ? doc.assets[clip.assetId] : undefined;
    const toMs = Math.min(
      clipEnd(clip) + lengthMs,
      clip.startMs + Math.min(maxDurationMs(clip, asset), Number.MAX_SAFE_INTEGER),
    );
    if (toMs <= clipEnd(clip)) return [];
    return [{ type: "clip.trim", clipId: clip.id, edge: "end", toMs }];
  };
  const isPicture = track.kind === "visual";
  // It was not cut here, so it only lasts longer. Music gets back what a cut took from its end.
  if (across) return isPicture || track.role === "music" ? lengthen(across) : [];

  // Cut at the same time as the words: the same part of it is missing.
  const playedTo = before ? contentStart(before) + before.durationMs : 0;
  const sameFile =
    !before ||
    (after?.type === before.type &&
      (!("assetId" in before) || ("assetId" in after && after.assetId === before.assetId)));
  const isTwin =
    after && isSourced(after) && sameFile && Math.abs(contentStart(after) - playedTo - holeMs) < 3;
  if (isTwin) {
    if (before && skipped < 1) return lengthen(before);
    const { speed } = after;
    return [
      piece(
        track,
        before && isSourced(before) ? before : after,
        atMs,
        (playedTo + skipped) * speed,
        lengthMs,
        "none",
      ),
    ];
  }
  // A cut up to the end of the video took the end of the music too.
  if (track.role === "music") return before && isEnd ? lengthen(before) : [];
  // Something else was cut there. A picture must not turn black, so its neighbour shows longer.
  if (!isPicture) return [];
  if (before && (after || isEnd)) return lengthen(before);
  if (before || !after) return [];
  const toMs = isSourced(after) ? Math.max(atMs, Math.ceil(endMs - contentStart(after))) : atMs;
  return toMs < endMs ? [{ type: "clip.trim", clipId: after.id, edge: "start", toMs }] : [];
}
