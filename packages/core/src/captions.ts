import { newId } from "./ids.ts";
import { CaptionClip, type ClipOf, type ProjectDoc } from "./schema.ts";
import type { SpokenWord } from "./speech.ts";
import { clipEnd } from "./timeline.ts";

const MAX_WORD = 80;
const segmentsOf = (text: string, granularity: "word" | "grapheme") =>
  Array.from(new Intl.Segmenter("en", { granularity }).segment(text), (s) => s.segment);

/** A sentence without spaces can come as one word. In parts it fits, each timed by its length. */
function fittingParts(word: SpokenWord): SpokenWord[] {
  if (word.text.length <= MAX_WORD) return [word];
  const parts = [""];
  const pieces = segmentsOf(word.text, "word").flatMap((piece) =>
    piece.length > MAX_WORD ? segmentsOf(piece, "grapheme") : [piece],
  );
  for (const piece of pieces) {
    const part = parts.at(-1)!;
    if (part && part.length + piece.length > MAX_WORD) parts.push("");
    parts[parts.length - 1] += piece;
  }
  let read = 0;
  const now = () =>
    Math.round(word.startMs + ((word.endMs - word.startMs) * read) / word.text.length);
  return parts.map((text) => {
    const startMs = now();
    read += text.length;
    return { ...word, text, startMs, endMs: now() };
  });
}

/** What the last word of a sentence ends with. */
export const SENTENCE_END = /[.?!।。！？]$/;

/** Groups words into cues that never run over a pause, a sentence end, or a cut. */
export function captionCues(words: SpokenWord[], wordsPerCue: number): ClipOf<"caption">[] {
  const groups: SpokenWord[][] = [];
  for (const word of words.flatMap(fittingParts)) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    const joins =
      group &&
      last &&
      group.length < wordsPerCue &&
      word.startMs - last.endMs < 400 &&
      !SENTENCE_END.test(last.text);
    if (joins) group.push(word);
    else groups.push([word]);
  }
  let free = 0;
  return groups.flatMap((group, i) => {
    const startMs = Math.max(free, group[0]!.startMs);
    const last = group.at(-1)!;
    const spokenUntil = Math.max(startMs + 1, last.endMs);
    const nextStart = groups[i + 1]?.[0]?.startMs ?? Number.POSITIVE_INFINITY;
    // Stay up a moment after the last word, so short words can be read, but not past the picture.
    const until = Math.min(nextStart, last.clipEndMs, spokenUntil + 250);
    const endMs = Math.max(spokenUntil, until);
    free = endMs;
    return CaptionClip.parse({
      type: "caption",
      id: newId("clip"),
      startMs,
      durationMs: endMs - startMs,
      words: group.map((w) => ({
        text: w.text.slice(0, MAX_WORD),
        startMs: Math.max(0, w.startMs - startMs),
        endMs: Math.max(1, w.endMs - startMs),
        ...(w.emphasis && { emphasis: true }),
      })),
    });
  });
}

/** Caption clips back to timed words, for regrouping without losing corrected spelling or key words. */
export const captionWords = (doc: ProjectDoc, trackId: string): SpokenWord[] =>
  (doc.tracks.find((t) => t.id === trackId)?.clips ?? []).flatMap((clip) =>
    clip.type === "caption"
      ? clip.words.map((w) => ({
          text: w.text,
          startMs: clip.startMs + w.startMs,
          endMs: clip.startMs + w.endMs,
          clipId: clip.id,
          clipEndMs: clipEnd(clip),
          ...(w.emphasis && { emphasis: true }),
        }))
      : [],
  );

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

/**
 * Moves the middle of a line of text so that all of it is in the picture.
 * shortcut: guesses letters as 0.55 of their height, until the server measures with real fonts
 */
export function insideX(canvas: ProjectDoc["canvas"], x: number, words: string, size: number) {
  const longest = Math.max(...words.split("\n").map((line) => [...line].length));
  const half = Math.min(0.45, (longest * 0.55 * size * canvas.height) / canvas.width / 2);
  return Math.round(Math.min(0.96 - half, Math.max(0.04 + half, x)) * 1000) / 1000;
}
