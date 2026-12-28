/** Accents, the dot under Hindi letters, and joiners make no difference. Hindi vowel signs do. */
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u093c\u200b-\u200d]/g, "")
    .toLowerCase()
    .replaceAll("×", "x");
const wordsOf = (text: string) =>
  plain(text)
    .split(/[\s\p{P}\p{S}]+/u)
    .filter(Boolean);

/** The fewest typing mistakes between `typed` and any beginning of `word`. */
export function mistakes(typed: string, word: string): number {
  let before: number[] = [];
  let row = Array.from({ length: word.length + 1 }, (_, i) => i);
  for (let i = 1; i <= typed.length; i++) {
    const next = [i];
    for (let j = 1; j <= word.length; j++) {
      const wrong = typed[i - 1] === word[j - 1] ? 0 : 1;
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + wrong);
      const swapped =
        i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1];
      if (swapped) next[j] = Math.min(next[j]!, before[j - 2]! + 1);
    }
    before = row;
    row = next;
  }
  return Math.min(...row);
}

const allowed = (typed: string) => (typed.length < 3 ? 0 : typed.length < 7 ? 1 : 2);

/** Lower is better. */
function distance(typed: string, words: string[]): number {
  let best = words.join("").includes(typed) ? 2 : Number.POSITIVE_INFINITY;
  for (const [i, word] of words.entries()) {
    const later = Math.min(i, 9) / 100;
    if (word === typed) best = Math.min(best, later);
    else if (word.startsWith(typed)) best = Math.min(best, 1 + later);
    else if (best > 3) {
      const wrong = mistakes(typed, word.slice(0, typed.length + 2));
      if (wrong <= allowed(typed)) best = Math.min(best, 2 + wrong + later);
    }
  }
  return best;
}

/** Finds items by name, best first. Every typed word must be in the name, in any order. */
export function createSearch<T extends { label: string; also?: string }>(
  items: T[],
): (typed: string) => T[] {
  // Made at the first search, so that opening the menu does not wait for it.
  let known: { item: T; words: string[] }[] | undefined;
  return (typed) => {
    const wanted = wordsOf(typed);
    if (!wanted.length) return typed.trim() ? [] : items;
    known ??= items.map((item) => ({ item, words: wordsOf(`${item.label} ${item.also ?? ""}`) }));
    return known
      .map(({ item, words }) => ({
        item,
        far: wanted.reduce((sum, word) => sum + distance(word, words), 0),
      }))
      .filter(({ far }) => far < Number.POSITIVE_INFINITY)
      .sort((a, b) => a.far - b.far || a.item.label.length - b.item.label.length)
      .map(({ item }) => item);
  };
}
