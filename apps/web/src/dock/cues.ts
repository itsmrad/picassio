import { type CaptionWord, type ClipOf, captionCues, type SpokenWord } from "@picassio/core";

/** What one track can hold. */
const MOST_CUES = 5000;
const MOST_AT_ONCE = 12;

/**
 * Captions that show this many words at once. In a long video that can be more captions than a track
 * holds: then each shows as few words more as will do, and `notice` says so. null: nothing fits.
 */
export function cuesThatFit(words: SpokenWord[], asked: number) {
  for (let wordsPerCue = asked; wordsPerCue <= MOST_AT_ONCE; wordsPerCue++) {
    const clips = captionCues(words, wordsPerCue);
    if (clips.length > MOST_CUES) continue;
    const notice =
      wordsPerCue > asked &&
      `This video is too long to show so few words at once. It shows ${wordsPerCue}.`;
    return { clips, wordsPerCue, notice };
  }
  return null;
}
export const TOO_MANY_CUES = "This video is too long for captions. Split it into shorter projects.";

export const MOST_WORDS = 60;
const MOST_LETTERS = 80;

/** What to say when these words do not fit in one caption. */
export function cueProblem(text: string): string | null {
  const words = text.trim().split(/\s+/);
  if (words.length > MOST_WORDS) {
    return `One caption can hold ${MOST_WORDS} words. This has ${words.length}, so shorten it.`;
  }
  const long = words.find((word) => word.length > MOST_LETTERS);
  return long
    ? `"${long.slice(0, 20)}..." is too long for one word. Add a space, or use at most ${MOST_LETTERS} letters.`
    : null;
}

/**
 * New words for a caption. Words that did not change keep their times; new ones share the time of
 * the words they replace, longer words getting more of it.
 */
export function rewordCue(clip: ClipOf<"caption">, text: string): CaptionWord[] {
  const old = clip.words;
  const next = text.trim().split(/\s+/);
  let head = 0;
  while (head < old.length && head < next.length && old[head]!.text === next[head]) head++;
  let tail = 0;
  while (
    tail < Math.min(old.length, next.length) - head &&
    old[old.length - 1 - tail]!.text === next[next.length - 1 - tail]
  )
    tail++;
  const replaced = old.slice(head, old.length - tail);
  const fresh = next.slice(head, next.length - tail);
  const before = old.slice(0, head);
  const after = old.slice(old.length - tail);
  if (fresh.length === replaced.length)
    return [...before, ...replaced.map((w, i) => ({ ...w, text: fresh[i]! })), ...after];

  // Words added between two others take the time of the word before them, or of the one after.
  if (!replaced.length && fresh.length) {
    const neighbour = before.pop() ?? after.shift();
    if (neighbour) {
      replaced.push(neighbour);
      if (neighbour === old[head - 1]) fresh.unshift(neighbour.text);
      else fresh.push(neighbour.text);
    }
  }
  const startMs = replaced[0]?.startMs ?? 0;
  const span = (replaced.at(-1)?.endMs ?? clip.durationMs) - startMs;
  const letters = fresh.reduce((sum, word) => sum + word.length, 0);
  let passed = 0;
  const spread = fresh.map((word) => {
    const from = startMs + Math.round((span * passed) / letters);
    passed += word.length;
    return { text: word, startMs: from, endMs: startMs + Math.round((span * passed) / letters) };
  });
  return [...before, ...spread, ...after];
}
