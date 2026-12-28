import type { ProjectDoc } from "./schema.ts";
import { clipEnd, isSourced, mergeRanges } from "./timeline.ts";

/** Deterministic work on what is said in a project. Models choose; this does the measuring. */

/** A word of a transcript, timed in the source file. */
export interface TranscriptWord {
  text: string;
  startMs: number;
  endMs: number;
  /** Two-letter code of what is spoken in the file, when it is known. */
  language?: string;
}

/** Words per asset id, timed in the source file. */
export type Transcripts = Map<string, TranscriptWord[]>;

/** The words of a transcript for `Transcripts`. Each knows its language, as filler words depend on it. */
export const wordsOf = (transcript: { language: string; words: TranscriptWord[] }) =>
  transcript.words.map((word) => ({ ...word, language: transcript.language }));

export type Range = [startMs: number, endMs: number];

/** A word at its place on the timeline. */
export interface SpokenWord extends TranscriptWord {
  clipId: string;
  clipEndMs: number;
  /** Two people who are recorded apart are on two tracks. Words of a caption have none. */
  trackId?: string;
  /** A key word of a caption. */
  emphasis?: boolean;
}

/** The words of each person apart. */
export const byTrack = (words: SpokenWord[]): SpokenWord[][] => [
  ...Map.groupBy(words, (word) => word.trackId).values(),
];

const LONGEST_WORD_MS = 60_000;
/** The place of the first word that starts at `ms` or later. A transcript is in order. */
function firstFrom(words: TranscriptWord[], ms: number): number {
  let [low, high] = [0, words.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (words[middle]!.startMs < ms) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** What is heard, in order. Clips that are muted, and music, say nothing. */
export function spokenWords(doc: ProjectDoc, transcripts: Transcripts): SpokenWord[] {
  const words: SpokenWord[] = [];
  for (const track of doc.tracks) {
    if (track.muted || track.role === "music" || track.role === "sfx") continue;
    for (const clip of track.clips) {
      if (!isSourced(clip) || clip.muted) continue;
      const onTimeline = (ms: number) => clip.startMs + (ms - clip.inMs) / clip.speed;
      const said = transcripts.get(clip.assetId) ?? [];
      const until = clip.inMs + clip.durationMs * clip.speed;
      // A long talk can be in thousands of clips, so each looks only at its own part.
      for (let i = firstFrom(said, clip.inMs - LONGEST_WORD_MS); i < said.length; i++) {
        const word = said[i]!;
        if (word.startMs > until) break;
        const startMs = Math.round(onTimeline(word.startMs));
        const endMs = Math.round(onTimeline(word.endMs));
        const middle = (startMs + endMs) / 2;
        if (middle < clip.startMs || middle >= clipEnd(clip)) continue;
        words.push({
          text: word.text,
          language: word.language,
          startMs: Math.max(clip.startMs, startMs),
          endMs: Math.min(clipEnd(clip), endMs),
          clipId: clip.id,
          clipEndMs: clipEnd(clip),
          trackId: track.id,
        });
      }
    }
  }
  return words.sort((a, b) => a.startMs - b.startMs);
}

/** Parts of the timeline covered by clips that have words. Only there does quiet mean a pause. */
export function speechRanges(doc: ProjectDoc, words: SpokenWord[]): Range[] {
  const talking = new Set(words.map((w) => w.clipId));
  return mergeRanges(
    doc.tracks.flatMap((t) =>
      t.clips.filter((c) => talking.has(c.id)).map((c): Range => [c.startMs, clipEnd(c)]),
    ),
  );
}

export const totalMs = (ranges: Range[]) => ranges.reduce((sum, [a, b]) => sum + b - a, 0);

export interface Phrase {
  startMs: number;
  endMs: number;
  text: string;
  words: SpokenWord[];
}

/** What the last word of a sentence ends with. */
export const SENTENCE_END = /[.?!।。！？۔؟]$/;

/** Splits at sentence ends and at pauses, so a line can be read, timed, and pointed at. */
export function phrases(words: SpokenWord[], pauseMs = 500): Phrase[] {
  const lines: SpokenWord[][] = [];
  for (const word of words) {
    const line = lines.at(-1);
    const before = line?.at(-1);
    if (!before || SENTENCE_END.test(before.text) || word.startMs - before.endMs > pauseMs) {
      lines.push([word]);
    } else line!.push(word);
  }
  return lines.map((line) => ({
    startMs: line[0]!.startMs,
    endMs: line.at(-1)!.endMs,
    text: line.map((w) => w.text).join(" "),
    words: line,
  }));
}

export const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}' ]/gu, "")
    .replace(/^'+|'+$/g, "")
    .trim();

/** Scripts that put no spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Every place where one person says these words one after another. */
export function findWords(words: SpokenWord[], quote: string): SpokenWord[][] {
  const wanted = quote.split(/\s+/).map(plain).filter(Boolean);
  if (!wanted.length) return [];
  const people = byTrack(words);
  let found = people.flatMap((said) => findWhole(said, wanted));
  if (!found.length && UNSPACED.test(quote)) {
    found = people.flatMap((said) => findLetters(said, wanted.join("")));
  }
  return found.sort((a, b) => a[0]!.startMs - b[0]!.startMs);
}

/** The words that these letters lie in, wherever the transcript splits them. */
function findLetters(words: SpokenWord[], letters: string): SpokenWord[][] {
  const wordAt = words.flatMap((w, i) => Array<number>(plain(w.text).length).fill(i));
  const text = words.map((w) => plain(w.text)).join("");
  const found: SpokenWord[][] = [];
  for (let at = text.indexOf(letters); at >= 0; ) {
    const last = wordAt[at + letters.length - 1]!;
    found.push(words.slice(wordAt[at], last + 1));
    at = text.indexOf(letters, wordAt.lastIndexOf(last) + 1);
  }
  return found;
}

function findWhole(words: SpokenWord[], wanted: string[]): SpokenWord[][] {
  const said = words.map((w) => plain(w.text));
  const found: SpokenWord[][] = [];
  for (let i = 0; i + wanted.length <= said.length; i++) {
    if (wanted.every((w, n) => said[i + n] === w)) {
      found.push(words.slice(i, i + wanted.length));
      i += wanted.length - 1;
    }
  }
  return found;
}

/**
 * The time to remove so that these words are gone and their neighbours keep their edges. What someone
 * else says at the same moment loses that moment too, and no more.
 */
export function rangeOfWords(words: SpokenWord[], chosen: SpokenWord[]): Range {
  const first = words.indexOf(chosen[0]!);
  const last = words.indexOf(chosen.at(-1)!);
  const latest = (some: SpokenWord[]) => some.reduce((ms, w) => Math.max(ms, w.endMs), 0);
  const heardUntil = latest(words.slice(0, first));
  const after = words[last + 1];
  const start = chosen[0]!.startMs;
  const end = latest(chosen);
  // Take the pause after the words too, but leave the next word a breath.
  const isPause = after && heardUntil <= end && after.startMs - end < 1000;
  const next = isPause ? Math.max(end, after.startMs - 80) : end;
  return [first && heardUntil <= start ? Math.max(heardUntil, start - 40) : start, next];
}

const FILLERS = new Set("uh uhh uhhh uhm ah ahh hm hmm hmmm mm mmm mhm".split(" "));
/** Elsewhere these are words: "er" is "he" in German, and "um" is "a" in Portuguese. */
const ENGLISH_FILLERS = new Set("um umm ummm er err erm".split(" "));
const isFiller = ({ text, language }: SpokenWord) =>
  FILLERS.has(plain(text)) || (language === "en" && ENGLISH_FILLERS.has(plain(text)));

/** Said twice in a row by accident far more often than on purpose. */
const STUTTERS = new Set("i the a an to and we so it he she they my in of is but you".split(" "));

export interface Cut {
  reason: "pause" | "filler" | "repeat";
  startMs: number;
  endMs: number;
  /** What is removed, or the words around a pause. */
  text: string;
  /** Where the removed words are said, or the word beside the pause. */
  clipId: string;
  /** For a pause: its whole length. A part of it may stay. */
  pauseMs?: number;
}

export interface CleanUp {
  /** Shorten pauses longer than this. */
  pausesOverMs?: number;
  /** How much of a shortened pause stays. */
  leaveMs?: number;
  fillers?: boolean;
  /** `stutters` takes out only small words said twice, and no sentence that is said again on purpose. */
  repeats?: boolean | "stutters";
}

/** Finds pauses, filler words, and repeated takes. The same project always gives the same list. */
export function findCleanUp(doc: ProjectDoc, words: SpokenWord[], options: CleanUp): Cut[] {
  const leave = options.leaveMs ?? 300;
  let parts: { reason: "filler" | "repeat"; words: SpokenWord[] }[] = [];
  if (options.repeats) {
    // What someone else says in between is not part of the repeat.
    for (const track of doc.tracks) {
      const clipIds = new Set(track.clips.map((clip) => clip.id));
      const own = words.filter((w) => clipIds.has(w.clipId));
      for (const said of repeatedWords(own, options.repeats === "stutters"))
        parts.push({ reason: "repeat", words: said });
    }
  }
  if (options.fillers)
    for (const w of words) if (isFiller(w)) parts.push({ reason: "filler", words: [w] });
  // A cut goes through every track, so it would take a piece of what someone else says meanwhile.
  // Then the whole take stays, not half a sentence. It may be said over another part: look again.
  const reasons = new Map<SpokenWord, "filler" | "repeat">();
  for (let before = -1; before !== parts.length; ) {
    before = parts.length;
    reasons.clear();
    for (const { reason, words } of parts) for (const w of words) reasons.set(w, reason);
    const staying = words.filter((w) => !reasons.has(w));
    const talkedOver = new Set(
      [...reasons.keys()].filter((w) =>
        staying.some(
          (other) =>
            other.startMs < w.endMs && other.endMs > w.startMs && other.clipId !== w.clipId,
        ),
      ),
    );
    parts = parts.filter((part) => !part.words.some((w) => talkedOver.has(w)));
  }

  const cuts: Cut[] = [];
  for (const [from, to] of speechRanges(doc, words)) {
    const inside = words.filter((w) => w.startMs >= from && w.startMs < to);
    let previous: SpokenWord | undefined;
    let removed: SpokenWord[] = [];
    // The last round, without a word, handles the end of the range.
    for (const word of [...inside, undefined]) {
      if (word && reasons.has(word)) {
        removed.push(word);
        continue;
      }
      const start = previous?.endMs ?? from;
      const end = word?.startMs ?? to;
      const isPause = options.pausesOverMs !== undefined && end - start > options.pausesOverMs;
      if (removed.length || isPause) {
        const keep = isPause || !removed.length ? leave : Math.min(leave, 150);
        const cut = trimmed([start, end], keep, !!previous, !!word);
        if (removed.length) {
          // The pause that stays must not hold a piece of a removed word.
          cut[0] = Math.min(cut[0], removed[0]!.startMs);
          cut[1] = Math.max(cut[1], removed.at(-1)!.endMs);
        }
        if (cut[1] - cut[0] >= 40) {
          const [first] = removed;
          // A range has at least one word.
          const beside = (first ?? previous ?? word)!;
          cuts.push({
            reason: first ? reasons.get(first)! : "pause",
            startMs: cut[0],
            endMs: cut[1],
            text: removed.length
              ? removed.map((w) => w.text).join(" ")
              : `${previous ? `after "${previous.text}"` : "before the first word"}`,
            clipId: beside.clipId,
            pauseMs: first ? undefined : Math.round(end - start),
          });
        }
      }
      removed = [];
      // Of two people talking at once, the one who goes on longer ends the sound.
      if (word && word.endMs >= (previous?.endMs ?? 0)) previous = word;
    }
  }
  return cuts;
}

/** Leaves `keep` of a gap, shared by the words that are still on either side of it. */
function trimmed([start, end]: Range, keep: number, before: boolean, after: boolean): Range {
  const left = before ? (after ? keep / 2 : keep) : 0;
  const right = after ? (before ? keep / 2 : keep) : 0;
  return [Math.round(start + left), Math.round(end - right)];
}

/**
 * Earlier attempts at something said again right away: the same words twice in a row, or a phrase
 * whose next phrase starts the same way. A word may be in more than one.
 */
function repeatedWords(words: SpokenWord[], onlyStutters: boolean): SpokenWord[][] {
  const said = words.map((w) => plain(w.text));
  const found: SpokenWord[][] = [];
  for (let size = onlyStutters ? 1 : 8; size >= 1; size--) {
    for (let i = 0; i + size * 2 <= said.length; i++) {
      const same = said.slice(i, i + size).every((w, n) => w && w === said[i + size + n]);
      // "That is what it is. Is it true?" is not a stutter.
      const isStutter = STUTTERS.has(said[i]!) && !SENTENCE_END.test(words[i]!.text);
      if (same && (size > 1 || isStutter)) {
        found.push(words.slice(i, i + size));
        i += size - 1;
      }
    }
  }
  if (onlyStutters) return found;
  const lines = phrases(words, 350);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.words.filter((w) => !isFiller(w)).map((w) => plain(w.text));
    if (line.length < 3) continue;
    for (const later of lines.slice(i + 1, i + 3)) {
      if (later.startMs - lines[i]!.endMs > 8000) break;
      const next = later.words.filter((w) => !isFiller(w)).map((w) => plain(w.text));
      let shared = 0;
      while (shared < line.length && line[shared] === next[shared]) shared++;
      // A broken-off start is all shared. A whole retake may end differently.
      if (shared === line.length || (shared >= 3 && shared / line.length >= 0.6)) {
        const until = words.indexOf(later.words[0]!);
        found.push(words.slice(words.indexOf(lines[i]!.words[0]!), until));
        break;
      }
    }
  }
  return found;
}
