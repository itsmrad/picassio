import { newId } from "./ids.ts";
import { CaptionClip, type ClipOf, type ProjectDoc, type Track } from "./schema.ts";
import { byTrack, SENTENCE_END, type SpokenWord } from "./speech.ts";
import { clipEnd } from "./timeline.ts";

/** Languages that captions can be translated into. All of their letters are in our fonts. */
export const CAPTION_LANGUAGES = [
  ...(["hi", "ta", "te", "bn", "mr", "gu", "kn", "ml", "pa", "ur", "or"] as const),
  ...(["en", "ar", "zh-Hans", "zh-Hant", "nl", "fr", "de", "he", "id", "it", "ja", "ko"] as const),
  ...(["pl", "pt", "ru", "es", "th", "tr", "uk", "vi"] as const),
] as const;
export type CaptionLanguage = (typeof CAPTION_LANGUAGES)[number];

const languageNames = new Intl.DisplayNames("en", { type: "language" });
export const languageName = (code: string) => languageNames.of(code) ?? code;

/** The track that a translation is on when both languages are shown is found again by its name. */
export const translationName = (language: CaptionLanguage) => `${languageName(language)} captions`;
export const translationOn = (track: Track): CaptionLanguage | undefined =>
  CAPTION_LANGUAGES.find((language) => track.name === translationName(language));

const MAX_WORD = 80;
const MAX_WORDS = 60;
const segmentsOf = (text: string, granularity: "word" | "grapheme") =>
  Array.from(new Intl.Segmenter("en", { granularity }).segment(text), (s) => s.segment);

/** A sentence without spaces can come as one word. In parts it fits, each timed by its length. */
export function fittingParts(word: SpokenWord): SpokenWord[] {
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

const endOf = (words: SpokenWord[]) => Math.max(...words.map((w) => w.endMs));

/** Small words that belong to what comes after them: "the disk", never "of the". */
const LEADS_ON = new Set(
  "a an the and or but so of to in on at for from with by is are was were that which if as its my your our their".split(
    " ",
  ),
);
const leadsOn = ({ text }: SpokenWord) => LEADS_ON.has(text.toLowerCase());

/** Groups what one person says, never over a pause, a sentence end, or a cut. */
function groupsOf(words: SpokenWord[], wordsPerCue: number): SpokenWord[][] {
  const groups: SpokenWord[][] = [];
  for (const word of words.flatMap(fittingParts)) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    const goesOn =
      group && last && word.startMs - last.endMs < 400 && !SENTENCE_END.test(last.text);
    if (goesOn && group.length < wordsPerCue) group.push(word);
    else if (goesOn && group.length > 2 && leadsOn(last)) groups.push([group.pop()!, word]);
    else groups.push([word]);
  }
  return groups;
}

/** Captions for what is said. Each person's words stay together when two talk at once. */
export function captionCues(words: SpokenWord[], wordsPerCue: number): ClipOf<"caption">[] {
  const groups: SpokenWord[][] = [];
  const said = byTrack(words).flatMap((own) => groupsOf(own, wordsPerCue));
  for (const group of said.sort((a, b) => a[0]!.startMs - b[0]!.startMs)) {
    const shown = groups.at(-1);
    // Said while the last caption is up, so there is no time to show it alone.
    const isInside = shown && endOf(group) <= endOf(shown);
    if (isInside && shown.length + group.length <= MAX_WORDS) shown.push(...group);
    else groups.push(group);
  }
  let free = 0;
  return groups.flatMap((group, i) => {
    const startMs = Math.max(free, group[0]!.startMs);
    const last = group.at(-1)!;
    const spokenUntil = Math.max(startMs + 1, endOf(group));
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
