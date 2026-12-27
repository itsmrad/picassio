/** Line breaking for any script. Everything that wraps text uses this file. */

export type Word = {
  text: string;
  spaceBefore: boolean;
  /** Which word of the text this is, or is a piece of. */
  index: number;
};
export type MeasuredWord = Word & { width: number };
type Measure = (text: string) => number;

/** Scripts written without spaces between words. */
export const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const wordBreaks = new Intl.Segmenter(undefined, { granularity: "word" });

/** Characters as people count them: an emoji or a letter with its vowel sign is one. */
export const characters = (text: string) => Array.from(graphemes.segment(text), (s) => s.segment);

/**
 * Breaks text into lines no wider than `maxWidth`, evened out so no word is left alone. `measure`
 * gives the width of a piece of text, usually `ctx.measureText(text).width`.
 */
export function breakLines(text: string, maxWidth: number, measure: Measure): string[] {
  return text
    .split("\n")
    .flatMap((paragraph) =>
      wrapWords(splitWords(paragraph), maxWidth, measure).map((line) =>
        line.map((word, i) => (i > 0 && word.spaceBefore ? " " : "") + word.text).join(""),
      ),
    );
}

export function splitWords(line: string): Word[] {
  return line
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word, index) => {
      const parts = UNSPACED.test(word) ? unspacedParts(word) : [word];
      return parts.map((text, i) => ({ text, spaceBefore: i === 0 && index > 0, index }));
    });
}

export function wrapWords(
  words: Word[],
  maxWidth: number,
  measure: Measure,
  space = measure(" "),
): MeasuredWord[][] {
  const measured = words.flatMap((word) => {
    const width = measure(word.text);
    return width <= maxWidth ? [{ ...word, width }] : breakWord(word, maxWidth, measure);
  });
  return balancedLines(measured, maxWidth, space);
}

/** Words of an unspaced script, with punctuation kept on the word before it. */
function unspacedParts(text: string): string[] {
  const parts: string[] = [];
  for (const { segment, isWordLike } of wordBreaks.segment(text)) {
    if (!isWordLike && parts.length) parts[parts.length - 1] += segment;
    else parts.push(segment);
  }
  return parts;
}

export const lineWidth = (line: MeasuredWord[], space: number) =>
  line.reduce((sum, t, i) => sum + t.width + (i > 0 && t.spaceBefore ? space : 0), 0);

function breakWord(word: Word, maxWidth: number, measure: Measure): MeasuredWord[] {
  const pieces: MeasuredWord[] = [];
  let piece = "";
  const push = () =>
    pieces.push({
      text: piece,
      width: measure(piece),
      spaceBefore: pieces.length === 0 && word.spaceBefore,
      index: word.index,
    });
  for (const c of characters(word.text)) {
    if (piece && measure(piece + c) > maxWidth) {
      push();
      piece = "";
    }
    piece += c;
  }
  push();
  return pieces;
}

function wrap(tokens: MeasuredWord[], maxWidth: number, space: number): MeasuredWord[][] {
  const lines: MeasuredWord[][] = [[]];
  for (const token of tokens) {
    const line = lines.at(-1)!;
    // A sliver of slack, so a word shrunk to fit exactly does not wrap.
    if (line.length && lineWidth([...line, token], space) > maxWidth + 0.5) lines.push([token]);
    else line.push(token);
  }
  return lines;
}

/** Wraps to as few lines as possible, then evens them out so no word is left alone. */
function balancedLines(tokens: MeasuredWord[], maxWidth: number, space: number): MeasuredWord[][] {
  let best = wrap(tokens, maxWidth, space);
  if (best.length < 2 || best.length > 4) return best;
  let low = Math.max(...tokens.map((t) => t.width));
  let high = maxWidth;
  for (let i = 0; i < 8; i++) {
    const middle = (low + high) / 2;
    const lines = wrap(tokens, middle, space);
    if (lines.length > best.length) {
      low = middle;
    } else {
      high = middle;
      best = lines;
    }
  }
  return best;
}
