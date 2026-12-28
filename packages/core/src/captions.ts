import { z } from "zod";
import { newId } from "./ids.ts";
import { same } from "./same.ts";
import { CaptionClip, CaptionStyle, type ClipOf, type ProjectDoc, type Track } from "./schema.ts";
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

/** Groups what one person says, never over a pause, a sentence end, or a cut. */
function groupsOf(words: SpokenWord[], wordsPerCue: number): SpokenWord[][] {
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

export const CaptionLook = z.enum(["classic", "bold", "box", "karaoke", "pop", "clean"]);
export type CaptionLook = z.infer<typeof CaptionLook>;

const LOOKS: Record<CaptionLook, z.input<typeof CaptionStyle>> = {
  classic: {},
  bold: {
    text: { size: 0.055, weight: 900, uppercase: true, stroke: { color: "#000000", width: 0.12 } },
    highlight: "color",
    wordsPerCue: 3,
  },
  box: {
    text: {
      size: 0.042,
      weight: 700,
      background: { color: "#000000cc", padding: 0.35, radius: 0.25 },
    },
    highlight: "none",
    wordsPerCue: 6,
  },
  karaoke: {
    text: { size: 0.05, weight: 800, stroke: { color: "#000000", width: 0.08 } },
    highlight: "karaoke",
    wordsPerCue: 5,
  },
  pop: {
    text: { size: 0.06, weight: 900, uppercase: true, stroke: { color: "#000000", width: 0.12 } },
    highlight: "pop",
    wordsPerCue: 2,
  },
  clean: { text: { size: 0.04, weight: 600, shadow: true }, highlight: "none", wordsPerCue: 6 },
};

/** A look at the size and place that suit the shape of the picture. */
export function captionLook(
  doc: { canvas: { width: number; height: number } },
  look: CaptionLook,
): CaptionStyle {
  const style = CaptionStyle.parse(LOOKS[look]);
  if (!isTall(doc.canvas)) return style;
  return { ...style, ...tallCaptions(style) };
}

export const isTall = (canvas: { width: number; height: number }) =>
  canvas.height > canvas.width * 1.3;

/** On a phone, buttons and descriptions cover the bottom third and the right edge. */
export const SAFE = { top: 0.15, bottom: 0.65, left: 0.08, right: 0.82 };

/** Lines of Hindi, Tamil, and other tall scripts are this much higher. */
export const TALL_SCRIPT = 1.25;

/** The nearest height at which two lines of captions stay clear of what phone apps show. */
export function safeCaptionY({ y, text }: Pick<CaptionStyle, "y" | "text">): number {
  const room = text.size * (text.lineHeight * TALL_SCRIPT + 0.6 * (text.background?.padding ?? 0));
  // Text too large for the free area starts from its top.
  const inside = Math.max(SAFE.top, Math.min(SAFE.bottom - room, Math.max(SAFE.top + room, y)));
  return Math.round(inside * 1000) / 1000;
}

export function tallCaptions(style: CaptionStyle): Partial<CaptionStyle> {
  const size = Math.max(0.03, Math.round(style.text.size * 0.75 * 1000) / 1000);
  // The box around the words has to stay in the free area too. Phones are 9:16.
  const box = (style.text.background?.padding ?? 0) * size * (16 / 9);
  const free = Math.floor(2 * (SAFE.right - 0.5 - box) * 1000) / 1000;
  const text = { ...style.text, size, maxWidth: Math.min(style.text.maxWidth, free) };
  return {
    y: safeCaptionY({ y: style.y, text }),
    wordsPerCue: Math.min(style.wordsPerCue, 4),
    text,
  };
}

const NOT_CHOSEN = [
  { width: 16, height: 9 },
  { width: 9, height: 16 },
].map((canvas) => captionLook({ canvas }, "classic"));

/** Whether someone chose this, or captions got it by themselves on a wide or a tall picture. */
export const isChosenStyle = (style: CaptionStyle) => !NOT_CHOSEN.some((one) => same(style, one));

/** The style for the first captions of a track: the chosen one, or one that suits the picture. */
export function newCaptionStyle(doc: ProjectDoc, { captionStyle }: Track): CaptionStyle {
  return captionStyle && isChosenStyle(captionStyle) ? captionStyle : captionLook(doc, "classic");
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
