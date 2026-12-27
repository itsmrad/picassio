/** Checks that what stands on screen agrees with the script. Works on plain text, in code. */

const SMALL =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const LARGE: Record<string, number> = {
  hundred: 100,
  thousand: 1e3,
  k: 1e3,
  million: 1e6,
  m: 1e6,
  billion: 1e9,
  bn: 1e9,
  trillion: 1e12,
};
/** Counting this far is not a claim. */
const HARMLESS = 12;

function readNumber(word: string): number | null {
  if (/^\d/.test(word)) return Number(word);
  const small = SMALL.indexOf(word);
  if (small >= 0) return small;
  const tens = TENS.indexOf(word);
  return tens >= 0 ? (tens + 2) * 10 : null;
}

/** Every number in a text, in figures or in English words: "25", "twenty-five", "1.5 million". */
export function numbersIn(text: string): number[] {
  const words = text
    .toLowerCase()
    .replace(/(?<=\d),(?=\d{3})/g, "")
    .match(/\d+(?:\.\d+)?|\p{L}+/gu);
  const found: number[] = [];
  let open = false;
  for (const word of words ?? []) {
    const last = found.at(-1);
    const value = readNumber(word);
    if (value !== null) {
      const joins = open && last! >= 20 && last! < 100 && last! % 10 === 0 && value < 10;
      if (joins && !/^\d/.test(word)) found[found.length - 1] = last! + value;
      else found.push(value);
      open = !/^\d/.test(word) || value < 1000;
    } else if (open && LARGE[word]) {
      // Both are kept: a chart may show 1.5 with "million" as its unit.
      found.push(last! * LARGE[word]);
    } else open = false;
  }
  return found;
}

/** The words a viewer will read, with the name of the field each came from. */
export function textsOf(content: unknown, field = ""): { field: string; text: string }[] {
  if (typeof content === "string") {
    const hidden = /^(cue|image|icon|flow|winner)$/.test(field);
    return hidden ? [] : [{ field, text: content.replaceAll("*", "") }];
  }
  if (Array.isArray(content)) return content.flatMap((item) => textsOf(item, field));
  if (content && typeof content === "object")
    return Object.entries(content).flatMap(([name, value]) => textsOf(value, name));
  return [];
}

function figuresOf(content: unknown, field = ""): number[] {
  if (typeof content === "number") return /^(value|from|y2?)$/.test(field) ? [content] : [];
  if (Array.isArray(content)) return content.flatMap((item) => figuresOf(item, field));
  if (content && typeof content === "object")
    return Object.entries(content).flatMap(([name, value]) => figuresOf(value, name));
  return [];
}

/**
 * What makes a chart untrue even when its figures are in the script. `said` is what the narrator and the
 * brief say: the notes of the person who planned the pictures are no source for a figure.
 */
export function chartProblems(template: string, content: unknown, said: string): string[] {
  const problems: string[] = [];
  const spoken = new Set(numbersIn(said));
  const { points = [], parts = [] } = content as {
    points?: { note?: string; y2?: number }[];
    parts?: { label: string; value: number }[];
  };
  if (template !== "number") {
    // Many charts start from nothing, and nobody says so.
    const made = figuresOf(content).filter((n) => n !== 0 && !spoken.has(Math.abs(n)));
    if (made.length)
      problems.push(
        `its chart needs ${[...new Set(made)].slice(0, 4).join(", ")}, which nobody gave. A chart may hold only figures from the narration or the brief. Use a template without figures`,
      );
  }
  if (points.some((p) => p.y2 !== undefined) && points.some((p) => p.note))
    problems.push(
      "a note stands on the first line only, and this chart has two. Leave out the notes or the second line",
    );
  for (const [i, part] of parts.entries()) {
    const rest = parts.reduce((sum, p, k) => (k === i ? sum : sum + p.value), 0);
    const isSum = parts.length > 2 && Math.abs(part.value - rest) <= rest * 0.01;
    if (isSum || /\b(total|sum|altogether|overall|whole)\b/i.test(part.label))
      problems.push(
        `"${part.label}" is the whole and not one of its parts. Show only parts that add up to it`,
      );
  }
  return problems;
}

interface Sides {
  left?: { name?: string };
  right?: { name?: string };
  rows?: { left?: string; right?: string }[];
  bars?: { label?: string }[];
  parts?: { label?: string }[];
}

/** What makes a picture say too little: nothing to compare, names without meaning, or the same words again. */
export function thinProblems(template: string, content: unknown): string[] {
  const { left, right, rows, bars = [], parts = [] } = content as Sides;
  const problems: string[] = [];
  if (template === "compare")
    for (const row of rows ?? [])
      for (const [cell = "", name = ""] of [
        [row.left, left?.name],
        [row.right, right?.name],
      ]) {
        const known = plain(name).split(" ");
        if (
          cell &&
          plain(cell)
            .split(" ")
            .every((word) => known.includes(word))
        )
          problems.push(
            `"${cell}" under "${name}" says nothing new. Give this row other answers, or leave it out`,
          );
      }
  // A year can be the name of a bar, and an amount cannot.
  for (const { label = "" } of [...bars, ...parts])
    if (/[\p{Sc}%,]/u.test(label) && !/\p{L}/u.test(label))
      problems.push(`nobody can tell what "${label}" is the name of. Say it in words`);
  if (template === "compare" && rows?.length === 1)
    problems.push(
      "one row is not much of a comparison. Give at least two, or use another template",
    );
  const texts = textsOf(content).map(({ text }) => plain(text));
  // Two people can both pay "$100 a month".
  const long = (text: string) => text.length >= 10 && !/\d/.test(text);
  const twice = texts.find((text, i) => long(text) && texts.indexOf(text) !== i);
  if (twice) problems.push(`"${twice}" is on screen twice. Say something else the second time`);
  return problems;
}

/** Numbers on screen that are nowhere in `known`. */
export function inventedNumbers(content: unknown, known: string): number[] {
  const allowed = new Set(numbersIn(known));
  const shown = [
    ...textsOf(content).flatMap(({ text }) => numbersIn(text)),
    ...figuresOf(content).map(Math.abs),
  ];
  const fine = (n: number) =>
    (Number.isInteger(n) && n <= HARMLESS) || allowed.has(n) || allowed.has(100 - n);
  return [...new Set(shown.filter((n) => !fine(n)))];
}

const wordsOf = (text: string) => text.match(/\p{L}[\p{L}\p{M}'’]*/gu) ?? [];

/** Names on screen spelled almost, but not quite, as in `known`. */
export function misspelledNames(
  content: unknown,
  known: string,
): { wrong: string; right: string }[] {
  const vocabulary = new Set(wordsOf(known).map((w) => w.toLowerCase()));
  const names = [...new Set(wordsOf(known).filter((w) => w.length >= 5 && /^\p{Lu}/u.test(w)))];
  const found: { wrong: string; right: string }[] = [];
  for (const word of new Set(textsOf(content).flatMap(({ text }) => wordsOf(text)))) {
    const plain = word.toLowerCase();
    if (word.length < 5 || !/^\p{Lu}/u.test(word) || vocabulary.has(plain)) continue;
    const right = names.find((name) => {
      const other = name.toLowerCase();
      const ending = plain.startsWith(other.slice(0, -1)) || other.startsWith(plain.slice(0, -1));
      return !ending && plain[0] === other[0] && oneLetterApart(plain, other);
    });
    if (right) found.push({ wrong: word, right });
  }
  return found;
}

/** One letter changed, added, or left out, or two neighbours swapped. */
function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const restA = a.slice(start, a.length - end);
  const restB = b.slice(start, b.length - end);
  if (restA.length <= 1 && restB.length <= 1) return true;
  return restA.length === 2 && restA === [...restB].reverse().join("");
}

/** Only the words, for comparing. */
export const plain = (text: string) =>
  (
    text
      .toLowerCase()
      .normalize("NFKC")
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  ).join(" ");

/**
 * True when every word of `wanted` is somewhere in the content. Of a text with figures only the
 * figures count, because "11 km/s" shows "11 kilometers per second".
 */
export function shows(content: unknown, wanted: string): boolean {
  const seen = new Set(
    `${textsOf(content)
      .map(({ text }) => plain(text))
      .join(" ")} ${figuresOf(content).join(" ")}`.split(" "),
  );
  const numbers = new Set([
    ...textsOf(content).flatMap(({ text }) => numbersIn(text)),
    ...figuresOf(content),
  ]);
  const figures = numbersIn(wanted);
  if (!figures.length)
    return plain(wanted)
      .split(" ")
      .every((word) => seen.has(word));
  // "1.5 million" is read as 1.5 and as 1500000, and one of them is enough.
  const either = (a = 0, b = 0) => Object.values(LARGE).includes(b / a);
  return figures.every(
    (n, i) =>
      numbers.has(n) ||
      (either(n, figures[i + 1]) && numbers.has(figures[i + 1]!)) ||
      (either(figures[i - 1], n) && numbers.has(figures[i - 1]!)),
  );
}

/** The on-screen text that only repeats what the narrator says, if there is one. */
export function repeatsNarration(content: unknown, narration: string): string | undefined {
  const said = plain(narration);
  return textsOf(content).find(
    ({ text }) => plain(text).split(" ").length >= 7 && said.includes(plain(text)),
  )?.text;
}
