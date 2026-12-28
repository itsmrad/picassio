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
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Scripts whose digits and punctuation have no spaces around them either. */
const EAST_ASIAN = /[\p{Script=Han}\u3000-\u30ff\u3200-\u33ff\uff00-\uffef]/u;
/** Their punctuation, which is as wide as a letter and has its space inside. */
const WIDE_SIGN =
  "[\\u3001-\\u3003\\u3008-\\u301f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]";
/** Between two words: whether the first ends, or the second starts, with a sign that takes no space. */
const NO_SPACE_AFTER = new RegExp(`${WIDE_SIGN}$|^[\\p{Ps}\\p{Pi}]+$`, "u");
const NO_SPACE_BEFORE = new RegExp(`^${WIDE_SIGN}|^[\\p{Pe}\\p{Pf},.!?;:…%℃℉]+$`, "u");
/** Text that can be several words without a space between them. */
export const isUnspaced = (text: string) => UNSPACED.test(text) || HAS_WIDE_SIGN.test(text);
const HAS_WIDE_SIGN = new RegExp(WIDE_SIGN, "u");
/** What must not start a line: closing punctuation, small kana, and marks that repeat a letter. */
const CLOSES =
  /^(?![#＃@＠])[℃℉\p{Pe}\p{Pf}\p{Po}\p{Pd}\uff5e\u301c\u3005\u309b-\u309e\u30fc-\u30fe\u3041\u3043\u3045\u3047\u3049\u3063\u3083\u3085\u3087\u308e\u3095\u3096\u30a1\u30a3\u30a5\u30a7\u30a9\u30c3\u30e3\u30e5\u30e7\u30ee\u30f5\u30f6]/u;
/** What must not end a line: opening brackets and quotes, and signs such as ¥ and #. */
const OPENS = /[\p{Ps}\p{Pi}\p{Sc}#＃@＠]$/u;

// shortcut: browsers may know different words, so a line can break elsewhere there than in the
// export. Send the breaks with the project when someone sees that.
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const wordBreaks = new Intl.Segmenter("en", { granularity: "word" });

/**
 * Ends with the sign that joins a letter to the next: क् and ष are drawn as one, क्ष. Older browsers
 * count them as two. In Tamil the sign is a dot, and joins nothing.
 */
const JOINS_NEXT = /[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0c4d\u0ccd\u0d4d]\u200d?$/u;

/** Characters as people count them: an emoji, or a group of letters drawn as one, is one. */
export function characters(text: string): string[] {
  const found: string[] = [];
  for (const { segment } of graphemes.segment(text)) {
    const before = found.at(-1);
    if (before && JOINS_NEXT.test(before) && /^\p{L}/u.test(segment))
      found[found.length - 1] += segment;
    else found.push(segment);
  }
  return found;
}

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

/** Whether two spoken words have a space between them. */
export function spaced(a: string, b: string): boolean {
  if (NO_SPACE_AFTER.test(a) || NO_SPACE_BEFORE.test(b)) return false;
  if (UNSPACED.test(a) && UNSPACED.test(b)) return false;
  const tight = (word: string) => EAST_ASIAN.test(word) || !/\p{L}/u.test(word);
  return !((EAST_ASIAN.test(a) || EAST_ASIAN.test(b)) && tight(a) && tight(b));
}

/** Spoken words as one line of text, with spaces only where their script has them. */
export const joinWords = (words: readonly string[]) =>
  words.map((word, i) => (i > 0 && spaced(words[i - 1]!, word) ? " " : "") + word).join("");

export function splitWords(line: string): Word[] {
  return line
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word, index) => {
      const parts = isUnspaced(word) ? unspacedParts(word) : [word];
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
  return balancedLines(freeSigns(measured, maxWidth, measure), maxWidth, space);
}

/** Words of an unspaced script, with punctuation kept on the word it belongs to. */
function unspacedParts(text: string): string[] {
  const parts: string[] = [];
  for (const { segment, isWordLike } of wordBreaks.segment(text)) {
    const before = parts.at(-1);
    const joins = CLOSES.test(segment) || (!isWordLike && !OPENS.test(segment));
    // C# and a@b.com are one word.
    const inWord = /^[#@]/.test(segment) && /[a-z\d]$/i.test(before ?? "");
    if (before && (joins || inWord || OPENS.test(before))) parts[parts.length - 1] += segment;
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
  // Punctuation goes along with its letter, unless there is so much of it that nothing would fit.
  const units: string[] = [];
  for (const c of characters(word.text)) {
    const joined = (units.at(-1) ?? "") + c;
    const sticks = units.length && (CLOSES.test(c) || OPENS.test(units.at(-1)!));
    if (sticks && measure(joined) <= maxWidth) units[units.length - 1] = joined;
    else units.push(c);
  }
  for (const unit of units) {
    if (piece && measure(piece + unit) > maxWidth) {
      push();
      piece = "";
    }
    piece += unit;
  }
  push();
  return pieces;
}

/** Whether no line may break between two pieces of text. */
const sticks = (a: Word, b: Word) => !b.spaceBefore && (CLOSES.test(b.text) || OPENS.test(a.text));

/**
 * A spoken word can bring the sign that ends the one before it, as in "、Photoshop". When words held
 * together like this do not fit on a line, their signs become pieces of their own and stay behind.
 */
function freeSigns(tokens: MeasuredWord[], maxWidth: number, measure: Measure): MeasuredWord[] {
  const runs: MeasuredWord[][] = [];
  tokens.forEach((token, i) => {
    if (i > 0 && sticks(tokens[i - 1]!, token)) runs.at(-1)!.push(token);
    else runs.push([token]);
  });
  return runs.flatMap((run) => {
    if (lineWidth(run, 0) <= maxWidth) return run;
    return run.flatMap((token, i) => {
      const letters = characters(token.text);
      const signs = letters.findIndex((c) => !CLOSES.test(c));
      if (i === 0 || signs < 1) return [token];
      return [letters.slice(0, signs), letters.slice(signs)].map((part) => {
        const text = part.join("");
        return { ...token, text, width: measure(text) };
      });
    });
  });
}

function wrap(tokens: MeasuredWord[], maxWidth: number, space: number): MeasuredWord[][] {
  const lines: MeasuredWord[][] = [[]];
  for (const token of tokens) {
    const line = lines.at(-1)!;
    // A sliver of slack, so a word shrunk to fit exactly does not wrap.
    if (line.length && lineWidth([...line, token], space) > maxWidth + 0.5) {
      let from = line.length;
      while (from > 0 && sticks(line[from - 1]!, line[from] ?? token)) from--;
      lines.push([...(from ? line.splice(from) : []), token]);
    } else line.push(token);
  }
  return lines;
}

/** Wraps to as few lines as possible, then evens them out so no word is left alone. */
function balancedLines(tokens: MeasuredWord[], maxWidth: number, space: number): MeasuredWord[][] {
  let best = wrap(tokens, maxWidth, space);
  if (best.length < 2 || best.length > 4) return best;
  // A word goes with the signs that must stay beside it, or narrow lines would tear them apart.
  let low = 0;
  let together = 0;
  tokens.forEach((token, i) => {
    together = token.width + (i > 0 && sticks(tokens[i - 1]!, token) ? together : 0);
    low = Math.max(low, Math.min(together, maxWidth));
  });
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
