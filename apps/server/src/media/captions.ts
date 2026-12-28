import { type CaptionLanguage, type ClipOf, type ProjectDoc, translationOn } from "@picassio/core";
import { joinWords } from "@picassio/render";

/** About two lines, the most that players show well. */
const MOST_WORDS = 10;

/** A clip can hold a whole talk. It is split into even groups of words. */
function cues({ words, startMs, durationMs }: ClipOf<"caption">) {
  const count = Math.max(1, Math.ceil(words.length / MOST_WORDS));
  const first = (group: number) => Math.round((group * words.length) / count);
  const start = (group: number) => {
    if (group === 0) return startMs;
    return startMs + (group === count ? durationMs : words[first(group)]!.startMs);
  };
  return Array.from({ length: count }, (_, group) => ({
    from: start(group),
    to: start(group + 1),
    words: words.slice(first(group), first(group + 1)),
  }));
}

/** The captions that are shown, in one language: the translation asked for, or else the original. */
function tracksIn(doc: ProjectDoc, language?: CaptionLanguage) {
  const shown = doc.tracks.filter((t) => !t.hidden && t.clips.some((c) => c.type === "caption"));
  if (language) return shown.filter((t) => translationOn(t) === language);
  const original = shown.filter((t) => !translationOn(t));
  return original.length ? original : shown.slice(0, 1);
}

/** The project's captions as a subtitle file, in one language. Times start at `startMs`. */
export function captionFile(
  doc: ProjectDoc,
  format: "srt" | "vtt",
  range: { startMs?: number; endMs?: number; language?: CaptionLanguage } = {},
): string {
  const { startMs = 0, endMs = Number.POSITIVE_INFINITY } = range;
  const shown = tracksIn(doc, range.language)
    .flatMap((track) => track.clips)
    .filter((clip) => clip.type === "caption")
    .flatMap(cues)
    .map(({ from, to, words }) => ({
      from: Math.max(from, startMs),
      to: Math.min(to, endMs),
      // A blank line would end the subtitle.
      text: joinWords(words.map((w) => w.text))
        .replace(/\s+/g, " ")
        .trim(),
    }))
    .filter((cue) => cue.to > cue.from && cue.text)
    .sort((a, b) => a.from - b.from);
  const mark = format === "srt" ? "," : ".";
  const time = (ms: number) => new Date(ms).toISOString().slice(11, 23).replace(".", mark);
  const blocks = shown.map(({ from, to, text }, i) => {
    const times = `${time(from - startMs)} --> ${time(to - startMs)}`;
    return format === "srt" ? `${i + 1}\n${times}\n${text}\n` : `${times}\n${escapeVtt(text)}\n`;
  });
  return (format === "vtt" ? "WEBVTT\n\n" : "") + blocks.join("\n");
}

const escapeVtt = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
