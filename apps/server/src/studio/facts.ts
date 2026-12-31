import { type Figure, figuresIn, overlap, sameUnit } from "./numbers.ts";

/** Checks that what stands on screen agrees with the script. Works on plain text, in code. */

type Fields = Record<string, unknown>;

/** Counting this far is not a claim. */
const HARMLESS = 12;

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

/** The figures that a chart draws, each with the unit that is written next to it. */
export function drawnFigures(content: unknown): Figure[] {
  const { prefix = "", suffix = "", label } = content as Record<string, string | undefined>;
  // "1.5" above "million people" is 1.5 million.
  const after = `${suffix} ${label ?? ""}`;
  const find = (value: unknown, field = ""): Figure[] => {
    if (typeof value === "number" && /^(value|from|y2?)$/.test(field)) {
      const [one] = figuresIn(`${prefix}1${after}`);
      const size = Math.abs(value);
      return [
        {
          text: `${prefix}${value}${suffix}`,
          values: one!.values.map((scale) => scale * size),
          bare: [size],
          units: one!.units,
        },
      ];
    }
    if (Array.isArray(value)) return value.flatMap((item) => find(item, field));
    if (value && typeof value === "object")
      return Object.entries(value).flatMap(([name, item]) => find(item, name));
    return [];
  };
  return find(content);
}

const isShare = ({ units }: Figure) => units.includes("%");

/** Shows the parts of a whole next to each other. */
const PARTS = ["share", "bars"];

/** Which of the figures `shown` in a picture nobody said. */
function unsaid(template: string, shown: Figure[], said: Figure[]): Figure[] {
  const everywhere = said.flatMap((f) => f.units);
  // When 40% is said, the other 60% may stand beside it, but not alone.
  const rests = said
    .filter(isShare)
    .filter((f) => PARTS.includes(template) || shown.some((s) => overlap(s.values, f.values)))
    .flatMap((f) => f.values.map((n) => 100 - n));
  const wasSaid = (one: Figure) =>
    (overlap(one.values, rests) && !one.units.some((unit) => unit !== "%")) ||
    said.some(
      (f) =>
        (overlap(one.values, f.values) ||
          // The heading can say "in millions".
          (one.values.length === 1 && overlap(one.values, f.bare))) &&
        sameUnit(one.units, f.units, everywhere),
    );
  return shown.filter((one) => !wasSaid(one));
}

/**
 * What makes a chart untrue even when its figures are in the script. `said` is what the narrator and the
 * brief say: the notes of the person who planned the pictures are no source for a figure.
 */
export function chartProblems(
  template: string,
  content: unknown,
  said: string,
  language = "en",
): string[] {
  const problems: string[] = [];
  const spoken = figuresIn(said, language);
  const { points = [], parts = [] } = content as {
    points?: { note?: string; y2?: number }[];
    parts?: { label: string; value: number }[];
  };
  if (template !== "number") {
    // Many charts start from nothing, and nobody says so.
    const made = unsaid(template, drawnFigures(content), spoken).filter((f) => f.values[0] !== 0);
    if (made.length)
      problems.push(
        `its chart needs ${[...new Set(made.map((f) => f.text))].slice(0, 4).join(", ")}, which nobody gave. A chart may hold only figures from the narration or the brief. Use a template without figures`,
      );
  }
  if (points.some((p) => p.y2 !== undefined) && points.some((p) => p.note))
    problems.push(
      "a note stands on the first line only, and this chart has two. Leave out the notes or the second line",
    );
  const whole = theWhole(parts, spoken);
  if (whole)
    problems.push(
      `"${whole}" is the whole and not one of its parts. Show only parts that add up to it`,
    );
  return problems;
}

/**
 * The label of a part that is really the sum of the others. Half of 100% is a part like any other, and so
 * is half of a sum that the narrator names.
 */
function theWhole(parts: { label: string; value: number }[], spoken: Figure[]) {
  const sum = parts.reduce((total, p) => total + p.value, 0);
  const near = (a: number, b: number) => Math.abs(a - b) <= b * 0.01;
  if (parts.length < 3 || near(sum, 100)) return;
  if (spoken.some((f) => [...f.values, ...f.bare].some((n) => near(sum, n)))) return;
  return parts.find((p) => near(p.value, sum - p.value))?.label;
}

interface Named {
  bars?: { label?: string }[];
  parts?: { label?: string }[];
}

/** Whether two figures count different things, as far as the text says. */
const differ = (a: Figure, b: Figure) =>
  a.units.length > 0 && b.units.length > 0 && !a.units.some((unit) => b.units.includes(unit));

/**
 * Nobody hears one figure and reads another. It is wrong only when there is no doubt: the narrator gives
 * figures of the same kind in this scene, such as amounts of money, and the big one is none of them. In
 * other languages the words for figures cannot be read, so there it is never sure.
 */
export function otherFigure(
  template: string,
  content: Fields,
  { narration, mustShow }: { narration: string; mustShow: string[] },
  language = "en",
): string[] {
  if (template !== "number" || !language.startsWith("en")) return [];
  const { from: _, ...now } = content;
  const [big] = drawnFigures(now);
  if (!big?.units.length) return [];
  const numbersOf = (f: Figure) => [...f.values, ...f.bare];
  const said = figuresIn(narration, language);
  const wanted = [...said, ...mustShow.flatMap((text) => figuresIn(text, language))];
  if (wanted.some((f) => overlap(numbersOf(f), numbersOf(big)))) return [];
  const same = said.filter((f) => f.units.length && !differ(f, big));
  if (!same.length) return [];
  return [
    `it shows ${big.text} while the narrator says ${same.map((f) => f.text.trim()).join(" and ")}. Show the figure that is said in this scene`,
  ];
}

/** Whether the narrator says this value, with its unit when both have one. */
export function isSaid(
  value: number,
  { prefix, suffix }: { prefix?: string; suffix?: string },
  narration: string,
  language: string,
): boolean {
  const [shown] = drawnFigures({ value, prefix, suffix });
  return figuresIn(narration, language).some(
    (f) => overlap(f.values, shown!.values) && !differ(f, shown!),
  );
}

/**
 * A figure lands as it is said, whatever words the model chose for its cue: the big one of a "number", and
 * those of a chart after the first, which opens the picture. When the same figure is said twice, or counts
 * something else, the cue of the model is the better guess. `fits` can refuse the change of one cue.
 */
export function cueOnFigure(
  content: Fields,
  narration: string,
  language: string,
  fits: (changed: Fields) => boolean = () => true,
): Fields {
  const { prefix, suffix } = content;
  const lists = Object.entries(content).filter(([, items]) => Array.isArray(items));
  for (const [name, items] of lists)
    for (const [i, item] of (items as Fields[]).entries()) {
      if (!i || typeof item?.value !== "number") continue;
      const { cue } = cueOnFigure({ ...item, prefix, suffix }, narration, language);
      const changed = { ...content, [name]: (content[name] as Fields[]).with(i, { ...item, cue }) };
      if (cue !== item.cue && fits(changed)) content = changed;
    }
  if (typeof content.value !== "number") return content;
  const { from: _, ...now } = content;
  const [big] = drawnFigures(now);
  if (!big) return content;
  const alike = figuresIn(narration, language).filter((f) => overlap(f.values, big.values));
  const [said] = alike;
  if (!said || alike.length > 1 || differ(said, big)) return content;
  const parts = ` ${plain(narration)} `.split(` ${plain(said.text)} `);
  const changed = { ...content, cue: said.text };
  return parts.length === 2 && fits(changed) ? changed : content;
}

/** A journey shows its figures only when every stop has one. */
export function hiddenFigures(template: string, content: unknown): string[] {
  const { stops = [] } = content as { stops?: { label: string; value?: number }[] };
  const bare = stops.filter((s) => s.value === undefined);
  if (template !== "travel" || !bare.length || bare.length === stops.length) return [];
  return [
    `no figure is shown, because ${bare.map((s) => `"${s.label}"`).join(" and ")} has none. Give every stop its "value", or leave that stop out and say it in the title`,
  ];
}

/** What makes a picture say too little: names without meaning, or the same words again. */
export function thinProblems(content: unknown): string[] {
  const { bars = [], parts = [] } = content as Named;
  const problems: string[] = [];
  // A year can be the name of a bar, and an amount cannot.
  for (const { label = "" } of [...bars, ...parts])
    if (/[\p{Sc}%,]/u.test(label) && !/\p{L}/u.test(label))
      problems.push(`nobody can tell what "${label}" is the name of. Say it in words`);
  const texts = textsOf(content).map(({ text }) => plain(text));
  // Two people can both pay "$100 a month".
  const long = (text: string) => text.length >= 10 && !/\d/.test(text);
  const twice = texts.find((text, i) => long(text) && texts.indexOf(text) !== i);
  if (twice) problems.push(`"${twice}" is on screen twice. Say something else the second time`);
  return problems;
}

/**
 * Figures on screen that are nowhere in `known`. The one big figure of a "number" must be exactly what
 * was said, with its unit: small ones are claims there too.
 */
export function inventedFigures(
  template: string,
  content: unknown,
  known: string,
  language = "en",
): string[] {
  const said = figuresIn(known, language);
  const texts = textsOf(content).map(({ text }) => text);
  const written = texts.flatMap((text) => figuresIn(text, language));
  const harmless = ({ values, units }: Figure) =>
    values.some((n) => Number.isInteger(n) && n <= HARMLESS) && !units.includes("%");
  const shown = [...written, ...drawnFigures(content)];
  const wrong = unsaid(template, shown, said).filter((f) => !harmless(f));
  if (template === "number") {
    const { from: _, ...now } = content as { from?: number };
    const everywhere = said.flatMap((f) => f.units);
    const percent = texts.some((text) => /%|per ?cent/i.test(text));
    const exact = (big: Figure) =>
      said.some(
        (f) =>
          overlap(big.values, f.values) &&
          sameUnit(big.units, f.units, everywhere) &&
          (!isShare(f) || f.units.length > 1 || percent),
      );
    wrong.push(...drawnFigures(now).filter((big) => !exact(big)));
  }
  return [...new Set(wrong.map((f) => f.text.trim()))];
}

const wordsOf = (text: string) => text.match(/\p{L}[\p{L}\p{M}'’]*/gu) ?? [];

/** Words that a text writes with a capital in the middle of a sentence, each with the word before it. */
function namesIn(text: string) {
  const inside = text.matchAll(/(\p{L}[\p{L}\p{M}'’]*),? +(?=(\p{Lu}[\p{L}\p{M}'’]*))/gu);
  return [...inside].map(([, before, name]) => ({ name: name!, before: before!.toLowerCase() }));
}

/** They stand before any word, so they prove nothing about it. */
const COMMON = new Set(
  "the a an in of on at to by for from with and or as is was this that his her its their our my your".split(
    " ",
  ),
);

/** From this length on, a word that is one letter off is hardly ever another word. */
const LONG_NAME = 7;

/**
 * Names on screen spelled almost, but not quite, as in `known`. It is `sure` when the word before is the
 * same, or the name is long: "Nobel Price" is wrong, and "The Price" may be about money.
 */
export function misspelledNames(
  content: unknown,
  known: string,
): { wrong: string; right: string; sure: boolean }[] {
  const vocabulary = new Set(wordsOf(known).map((w) => w.toLowerCase()));
  const names = namesIn(known).filter(({ name }) => name.length >= 5);
  const found = new Map<string, { wrong: string; right: string; sure: boolean }>();
  for (const { text } of textsOf(content)) {
    const words = wordsOf(text);
    for (const [i, word] of words.entries()) {
      const plain = word.toLowerCase();
      if (word.length < 5 || !/^\p{Lu}/u.test(word) || vocabulary.has(plain)) continue;
      const near = names.filter(({ name }) => {
        const other = name.toLowerCase();
        const ending = plain.startsWith(other.slice(0, -1)) || other.startsWith(plain.slice(0, -1));
        return !ending && plain[0] === other[0] && oneLetterApart(plain, other);
      });
      const previous = words[i - 1]?.toLowerCase() ?? "";
      const beside = !COMMON.has(previous) && near.find(({ before }) => before === previous);
      const right = (beside || near[0])?.name;
      if (right)
        found.set(word, { wrong: word, right, sure: !!beside || word.length >= LONG_NAME });
    }
  }
  return [...found.values()];
}

/** One letter changed, added, or left out, or two neighbours swapped. */
export function oneLetterApart(a: string, b: string): boolean {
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
export function shows(content: unknown, wanted: string, language = "en"): boolean {
  const texts = textsOf(content).map(({ text }) => text);
  const figures = figuresIn(wanted, language);
  if (figures.length) {
    const there = [...texts.flatMap((t) => figuresIn(t, language)), ...drawnFigures(content)];
    // "1.5 million" is there when a chart shows 1.5.
    return figures.every((f) =>
      there.some((t) => overlap(t.values, f.values) || overlap(t.values, f.bare)),
    );
  }
  const seen = new Set(texts.flatMap((text) => plain(text).split(" ")));
  return plain(wanted)
    .split(" ")
    .every((word) => seen.has(word));
}

/** The on-screen text that only repeats what the narrator says, if there is one. */
export function repeatsNarration(content: unknown, narration: string): string | undefined {
  const said = plain(narration);
  return textsOf(content).find(
    ({ text }) => plain(text).split(" ").length >= 7 && said.includes(plain(text)),
  )?.text;
}
