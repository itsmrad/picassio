/** Cuts what is told into phrases that each get a picture of their own. */

const SENTENCE = /[^.!?…।]+[.!?…।]*["'”’)]*/gu;
/** Up to this many words are one picture. */
const LONG = 12;
/** A part is never shorter than this. */
const SHORT = 3;
const countOf = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

export function phrasesOf(text: string, long = LONG): string[] {
  const sentences = (text.match(SENTENCE) ?? [text]).map((one) => one.trim());
  const parts = sentences.filter((one) => countOf(one)).flatMap((one) => halves(one, long));
  // A word that stands alone, such as "Three.", goes with what comes after it, or before it.
  const joined: string[] = [];
  for (const part of parts) {
    const last = joined.at(-1);
    if (last && (countOf(last) < SHORT || (countOf(part) < SHORT && part === parts.at(-1))))
      joined[joined.length - 1] = `${last} ${part}`;
    else joined.push(part);
  }
  return joined;
}

/** In two at the comma that is nearest to the middle, or else at the middle. */
function halves(text: string, long: number): string[] {
  const words = text.split(/\s+/);
  if (countOf(text) <= long) return [text];
  const middle = words.length / 2;
  const marks = words.flatMap((word, i) => (/[,;:–—]$/.test(word) ? [i + 1] : []));
  const near = marks.filter((at) => at >= SHORT && words.length - at >= SHORT);
  const at = near.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  const cut = at ?? Math.round(middle);
  return [words.slice(0, cut), words.slice(cut)].flatMap((half) => halves(half.join(" "), long));
}

/** The first words of a phrase, on which its shot begins. */
export const startsOn = (phrase: string) =>
  phrase
    .replaceAll("*", "")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, 4)
    .join(" ")
    .slice(0, 80);
