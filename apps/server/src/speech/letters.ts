import type { TranscriptWord } from "@picassio/core";

/** What the listening model can write, by number. 0 is "nothing new", and "|" is between words. */
const LETTERS = "....|ETAONIHSRDLUMWCFGYPBVK'XJQZ";
const SPACE = 4;

/** Puts words together from the likeliest letter of each moment. */
export function wordsFromLetters(best: ArrayLike<number>, lengthMs: number): TranscriptWord[] {
  const step = lengthMs / best.length;
  const words: TranscriptWord[] = [];
  let open: TranscriptWord | null = null;
  let last = 0;
  for (let i = 0; i < best.length; i++) {
    const letter = best[i]!;
    if (letter === SPACE) open = null;
    else if (letter > SPACE) {
      if (!open) {
        open = { text: "", startMs: Math.round(i * step), endMs: 0 };
        words.push(open);
      }
      // The same letter for longer is still one letter.
      if (letter !== last) open.text += LETTERS[letter];
      open.endMs = Math.round((i + 1) * step);
    }
    last = letter;
  }
  return words;
}

const only = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

/**
 * How much of a text was said wrong, from 0 to 1, as far as another model can hear it. Words with a
 * number are left out: "42" is said as "forty-two".
 */
export function misheard(heard: TranscriptWord[], text: string): number {
  const words = text.split(/\s+/);
  const spelled = words.filter((word) => !/\d/.test(word));
  const wanted = only(spelled.join(""));
  const said = only(heard.map((word) => word.text).join(""));
  if (!wanted) return said || words.length > spelled.length ? 0 : 1;
  // What was said instead of the numbers is not wrong.
  const extra = spelled.length < words.length ? 0 : 1;
  let row = Array.from({ length: said.length + 1 }, (_, j) => j * extra);
  for (const [i, letter] of [...wanted].entries()) {
    const next = [i + 1];
    for (let j = 1; j <= said.length; j++) {
      const change = said[j - 1] === letter ? 0 : 1;
      next.push(Math.min(row[j - 1]! + change, row[j]! + 1, next[j - 1]! + extra));
    }
    row = next;
  }
  return Math.min(1, row.at(-1)! / wanted.length);
}
