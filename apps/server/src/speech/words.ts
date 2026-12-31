import type { TranscriptWord } from "@picassio/core";

/** Builds words from the time of each character. Leaves out directions such as [whispers]. */
export function wordsFromCharacters(
  characters: string[],
  starts: number[],
  ends: number[],
): TranscriptWord[] {
  const words: TranscriptWord[] = [];
  let open: TranscriptWord | null = null;
  let direction = false;
  for (const [i, character] of characters.entries()) {
    if (character === "[") direction = true;
    if (direction || /\s/.test(character)) {
      open = null;
      if (character === "]") direction = false;
      continue;
    }
    if (!open) {
      open = { text: "", startMs: Math.round(starts[i]! * 1000), endMs: 0 };
      words.push(open);
    }
    open.text += character;
    open.endMs = Math.round(ends[i]! * 1000);
  }
  return words;
}

const letters = (word: string) => [
  ...word
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, ""),
];

/** "42", "&", "Dr.", "km": what is said has other letters than what is written. */
export const isSaidOtherwise = (word: string) =>
  /[\p{N}&+=%@°#]/u.test(word) || /^[b-df-hj-np-tv-xz]+$/.test(letters(word).join(""));

/**
 * Gives a script's own words the times at which they were heard. Compares letter by letter, so
 * a name that was misheard, or two words heard as one, still end up in the right place. A word that is
 * said otherwise than written gets all that was heard between its neighbours.
 */
export function alignScript(heard: TranscriptWord[], script: string): TranscriptWord[] {
  const words = script
    .replace(/\[[^\]]*\]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const wanted: { letter?: string; index: number; others: number[] }[] = [];
  for (const [index, word] of words.entries()) {
    const before = wanted.at(-1);
    if (!isSaidOtherwise(word)) {
      wanted.push(...letters(word).map((letter) => ({ letter, index, others: [] })));
    } else if (before && !before.letter) before.others.push(index);
    else wanted.push({ index, others: [] });
  }
  const said = heard.flatMap(({ text, startMs, endMs }) => {
    const all = letters(text);
    const step = (endMs - startMs) / all.length;
    return all.map((letter, i) => ({
      letter,
      startMs: startMs + i * step,
      endMs: startMs + (i + 1) * step,
    }));
  });

  // shortcut: memory grows with the square of the length, so callers align a minute at a time.
  const width = said.length + 1;
  const cost = new Uint32Array((wanted.length + 1) * width);
  for (let j = 0; j < width; j++) cost[j] = j;
  for (let i = 1; i <= wanted.length; i++) {
    const isAnything = !wanted[i - 1]!.letter;
    if (isAnything) cost[i * width] = cost[(i - 1) * width]!;
    else cost[i * width] = cost[(i - 1) * width]! + 1;
    for (let j = 1; j < width; j++) {
      if (isAnything) {
        cost[i * width + j] = Math.min(cost[(i - 1) * width + j]!, cost[i * width + j - 1]!);
        continue;
      }
      const change = wanted[i - 1]!.letter === said[j - 1]!.letter ? 0 : 1;
      cost[i * width + j] = Math.min(
        cost[(i - 1) * width + j - 1]! + change,
        cost[(i - 1) * width + j]! + 1,
        cost[i * width + j - 1]! + 1,
      );
    }
  }

  const times: ({ startMs: number; endMs: number } | undefined)[] = words.map(() => undefined);
  let i = wanted.length;
  let j = said.length;
  while (i > 0 && j > 0) {
    const { letter, index, others } = wanted[i - 1]!;
    if (!letter) {
      const end = j;
      while (j > 0 && cost[i * width + j - 1] === cost[i * width + j]) j--;
      const shares = splitAtGaps(said.slice(j, end), 1 + others.length);
      for (const [at, share] of shares.entries()) times[[index, ...others][at]!] = share;
      i--;
      continue;
    }
    const same = letter === said[j - 1]!.letter;
    const here = cost[i * width + j]!;
    if (here === cost[(i - 1) * width + j - 1]! + (same ? 0 : 1)) {
      if (same) {
        const { startMs, endMs } = said[j - 1]!;
        times[index] = { startMs, endMs: times[index]?.endMs ?? endMs };
      }
      i--;
      j--;
    } else if (here === cost[(i - 1) * width + j]! + 1) i--;
    else j--;
  }
  fillGaps(times, heard.at(-1)?.endMs ?? 0);
  return words.map((text, index) => ({
    text,
    startMs: Math.round(times[index]!.startMs),
    endMs: Math.round(times[index]!.endMs),
  }));
}

/** Shares what was heard out over so many words, at the longest gaps in it. */
function splitAtGaps(heard: { startMs: number; endMs: number }[], count: number) {
  if (!heard.length) return [];
  const gaps = heard.slice(1).map((next, i) => ({ at: i + 1, ms: next.startMs - heard[i]!.endMs }));
  const cuts = gaps
    .filter(({ ms }) => ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, count - 1)
    .map(({ at }) => at)
    .sort((a, b) => a - b);
  return [0, ...cuts].map((from, i) => ({
    startMs: heard[from]!.startMs,
    endMs: heard[(cuts[i] ?? heard.length) - 1]!.endMs,
  }));
}

/** Words that were not heard share the time between their neighbours. */
function fillGaps(times: ({ startMs: number; endMs: number } | undefined)[], end: number) {
  for (let first = 0; first < times.length; first++) {
    if (times[first]) continue;
    let next = first;
    while (next < times.length && !times[next]) next++;
    const from = first ? times[first - 1]!.endMs : 0;
    const step = (Math.max(from, times[next]?.startMs ?? end) - from) / (next - first);
    for (let i = first; i < next; i++) {
      times[i] = { startMs: from + (i - first) * step, endMs: from + (i - first + 1) * step };
    }
  }
}

/** Splits a text into parts of up to `max` characters, between sentences where it can. */
export function splitText(text: string, max: number): string[] {
  const parts: string[] = [];
  let part = "";
  const push = () => {
    if (part) parts.push(part);
    part = "";
  };
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(
    text,
  )) {
    let rest = segment.trim();
    if (part.length + 1 + rest.length > max) push();
    while (rest.length > max) {
      const space = rest.lastIndexOf(" ", max);
      const at = space > 0 ? space : max;
      parts.push(rest.slice(0, at));
      rest = rest.slice(at).trim();
    }
    part = part && rest ? `${part} ${rest}` : part || rest;
  }
  push();
  return parts;
}
