import { FPS } from "./shapes.ts";

/** A word as it is written, and whether it is one that counts. */
export interface Written {
  text: string;
  stress: boolean;
}
/** When something begins and ends, in seconds. */
export type Span = [from: number, to: number];

/** The words of a text as they are spoken, without directions such as [whispers]. *This* is stressed. */
export function wordsIn(text: string): Written[] {
  const words: Written[] = [];
  let isOpen = false;
  for (const token of text.replace(/\[[^\]]*\]/g, " ").split(/\s+/)) {
    const stars = token.split("*").length - 1;
    const stress = isOpen || stars > 0;
    if (stars % 2) isOpen = !isOpen;
    const bare = token.replaceAll("*", "");
    if (!bare) continue;
    // A dash that stands alone is not spoken.
    if (!plainWord(bare) && words.length) words.at(-1)!.text += ` ${bare}`;
    else
      for (const text of UNSPACED.test(bare) ? partsOf(bare) : [bare]) words.push({ text, stress });
  }
  return words;
}

/** Scripts that write no spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const wordBreaks = new Intl.Segmenter("en", { granularity: "word" });
/** The words of such a text, each with the signs around it. */
function partsOf(text: string): string[] {
  const parts: string[] = [];
  let opens = "";
  for (const { segment } of wordBreaks.segment(text)) {
    if (plainWord(segment)) {
      parts.push(opens + segment);
      opens = "";
    } else if (!parts.length || opens || /^[\p{Ps}\p{Pi}]/u.test(segment)) opens += segment;
    else parts[parts.length - 1] += segment;
  }
  if (opens) parts.push((parts.pop() ?? "") + opens);
  return parts;
}

/** What a voice service is given to say. */
export const spokenText = (text: string) => text.replaceAll("*", "");

export const plainWord = (word: string) =>
  word
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** Where these words are said, one after the other, from a place on. -1 when they are not. */
export function findWords(said: { text: string }[], phrase: string, from = 0): number {
  const wanted = wordsIn(phrase).map(({ text }) => plainWord(text));
  if (!wanted.length) return -1;
  return said.findIndex(
    (_, i) => i >= from && wanted.every((word, k) => word === plainWord(said[i + k]?.text ?? "")),
  );
}

/** How long a pause in a voice is at least, in seconds. */
const PAUSE = 0.16;
/** Up to this level nothing is said. */
const QUIET = 1;
const endsSentence = (word: string) => /[.!?…।。！？]["'”’)」』]*$/.test(word);
const endsPart = (word: string) => /[,;:–—、，-]["'”’)」』]*$/.test(word);

/**
 * About when each word is said, from how long the words are and where the voice is silent. Only for a
 * voice whose words were not timed.
 */
export function guessTimes(words: { text: string }[], seconds: number, loud?: string): Span[] {
  const sizes = words.map(({ text }) => plainWord(text).length + 2);
  const rests = words.map(({ text }, i) =>
    i === words.length - 1 ? 0 : endsSentence(text) ? 4 : endsPart(text) ? 1.5 : 0,
  );
  const { start, end, pauses } = heardIn(seconds, loud);
  const breaks = matchPauses(sizes, rests, { start, end, pauses });
  const times: Span[] = [];
  let [first, from] = [0, start];
  for (const [last, pause] of [...breaks, [words.length - 1, [end, end]] as const]) {
    const all = sum(sizes, first, last + 1) + sum(rests, first, last);
    const each = (pause[0] - from) / all;
    let at = from;
    for (let i = first; i <= last; i++) {
      times.push([at, at + sizes[i]! * each]);
      at += (sizes[i]! + rests[i]!) * each;
    }
    [first, from] = [last + 1, pause[1]];
  }
  return times;
}

const sum = (list: number[], from: number, to: number) =>
  list.slice(from, to).reduce((a, b) => a + b, 0);

function heardIn(seconds: number, loud = "") {
  const isLoud = [...loud].map((level) => Number(level) > QUIET);
  const [first, last] = [isLoud.indexOf(true), isLoud.lastIndexOf(true)];
  if (first < 0) return { start: 0, end: seconds, pauses: [] };
  const pauses: Span[] = [];
  for (let i = first; i <= last; i++) {
    if (isLoud[i]) continue;
    const from = i;
    while (!isLoud[i]) i++;
    if ((i - from) / FPS >= PAUSE) pauses.push([from / FPS, i / FPS]);
  }
  return { start: first / FPS, end: Math.min(seconds, (last + 1) / FPS), pauses };
}

/** What it costs to leave a comma without a pause, as a part of the whole length. */
const NO_PAUSE = 0.06;

/** Which pause belongs after which word: the cheapest way to pair them without crossing. */
function matchPauses(
  sizes: number[],
  rests: number[],
  { start, end, pauses }: { start: number; end: number; pauses: Span[] },
): [word: number, pause: Span][] {
  const marks = rests.flatMap((rest, i) => (rest ? [i] : []));
  if (!marks.length || !pauses.length) return [];
  const spoken = sizes.reduce((a, b) => a + b, 0);
  const silent = pauses.reduce((all, [from, to]) => all + to - from, 0);
  const speaks = Math.max(0.1, end - start - silent);
  const wordAt = marks.map((i) => sum(sizes, 0, i + 1) / spoken);
  const pauseAt = pauses.map(
    ([from], k) =>
      (from - start - pauses.slice(0, k).reduce((all, [a, b]) => all + b - a, 0)) / speaks,
  );
  type Best = { cost: number; pairs: [number, Span][] };
  let row: Best[] = [{ cost: 0, pairs: [] }];
  // A long silence that no comma or full stop explains is less likely than a short one.
  const alone = (k: number) => (pauses[k]![1] - pauses[k]![0]) * 0.2;
  for (const k of pauses.keys()) row.push({ cost: row[k]!.cost + alone(k), pairs: [] });
  for (const [m, word] of marks.entries()) {
    const now: Best[] = [{ cost: row[0]!.cost + NO_PAUSE, pairs: [] }];
    for (const [k, pause] of pauses.entries()) {
      const pair = row[k]!.cost + Math.abs(wordAt[m]! - pauseAt[k]!);
      const without = row[k + 1]!.cost + NO_PAUSE;
      const skip = now[k]!.cost + alone(k);
      if (pair <= without && pair <= skip)
        now.push({ cost: pair, pairs: [...row[k]!.pairs, [word, pause]] });
      else
        now.push(without <= skip ? { ...row[k + 1]!, cost: without } : { ...now[k]!, cost: skip });
    }
    row = now;
  }
  return row.at(-1)!.pairs;
}
