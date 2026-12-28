import {
  applyOps,
  CaptionLook,
  type Clip,
  captionCues,
  captionLook,
  clipEnd,
  findCleanUp,
  isChosenStyle,
  Op,
  type OpInput,
  type ProjectDoc,
  type Range,
  spokenWords,
  type Transcripts,
  totalMs,
} from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { captionTrack, cutOps, cutsIn } from "./transcript.ts";

const LOOK = "picassio.captions.look";
/** For the first captions of the next project. */
export const rememberLook = (look: CaptionLook) => {
  try {
    localStorage.setItem(LOOK, look);
  } catch {}
};
export const lastLook = (): CaptionLook => {
  try {
    return CaptionLook.catch("classic").parse(localStorage.getItem(LOOK));
  } catch {
    return "classic";
  }
};

/**
 * Cuts the pauses and filler words of these clips, and captions those that have no captions yet.
 * Captions that are there keep their corrected words and their look.
 */
export function tidyOps(
  doc: ProjectDoc,
  clips: Clip[],
  transcripts: Transcripts,
  look: CaptionLook,
) {
  // What "Cut pauses and filler words" starts with.
  const usual = { pausesOverMs: 600, leaveMs: 300, fillers: true };
  const found = cutsIn(clips, findCleanUp(doc, spokenWords(doc, transcripts), usual));
  const cuts = cutOps(found.map((cut): Range => [cut.startMs, cut.endMs]));
  const ranges = cuts.flatMap((op): Range[] =>
    op.type === "range.delete" ? [[op.startMs, op.endMs]] : [],
  );
  /** Where a moment is after the cuts. */
  const later = (ms: number) =>
    ms - totalMs(ranges.map(([from, to]) => [Math.min(from, ms), Math.min(to, ms)]));

  const { track, ops } = captionTrack(doc);
  const bare = clips.filter(
    (clip) => !track.clips.some((c) => c.startMs < clipEnd(clip) && clipEnd(c) > clip.startMs),
  );
  const after = applyOps(
    doc,
    cuts.map((op) => Op.parse(op)),
  );
  const words = spokenWords(after, transcripts).filter((word) => {
    const middle = (word.startMs + word.endMs) / 2;
    return bare.some((clip) => middle >= later(clip.startMs) && middle < later(clipEnd(clip)));
  });
  const chosen = track.captionStyle && isChosenStyle(track.captionStyle);
  const captionStyle =
    track.clips.length || chosen ? captionStyleOf(track) : captionLook(doc, look);
  const cues = captionCues(words, captionStyle.wordsPerCue);
  const there = after.tracks.find((t) => t.id === track.id)?.clips ?? [];
  const captions: OpInput[] = [
    ...ops,
    { type: "track.update", trackId: track.id, patch: { captionStyle, hidden: false } },
    {
      type: "captions.set",
      trackId: track.id,
      clips: [...there.filter((c) => c.type === "caption"), ...cues].sort(
        (a, b) => a.startMs - b.startMs,
      ),
    },
  ];
  return {
    ops: [...cuts, ...(cues.length ? captions : [])],
    parts: cuts.length,
    savedMs: totalMs(ranges),
    captioned: cues.length > 0,
  };
}
