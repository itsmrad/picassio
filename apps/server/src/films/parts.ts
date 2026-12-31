import { z } from "zod";

/**
 * What a person can change in the page of a shot without a model: the words that stand in the picture, and
 * its colours. Both are found in the page itself, so it works for every page, and nothing has to be declared.
 */
const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
export const PartsChange = z.object({
  words: z.array(z.object({ at: z.int().min(0), text: z.string().trim().min(1).max(300) })).max(50),
  colours: z.array(z.object({ from: Hex, to: Hex })).max(50),
});
export type PartsChange = z.infer<typeof PartsChange>;

/** Most colours that are offered. A painted shot has dozens, and the first ones cover the most. */
const MOST_COLOURS = 18;

const NOT_WORDS = /<(style|script)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<[^>]*>/gi;
const NUMBER = String.raw`\s*(\d*\.?\d+|\d+\.)\s*`;
const COLOURS = new RegExp(
  [
    String.raw`(?<![&\w])#(?<hex>[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])`,
    String.raw`\b0x(?<number>[0-9a-f]{6})\b`,
    String.raw`\brgba?\((?<rgb>\s*\d{1,3}\s*[, ]\s*\d{1,3}\s*[, ]\s*\d{1,3})(?=\s*[,)/])`,
    // A colour in a shader. The same three numbers can also be a place or a direction.
    String.raw`(?<!(?:normalize|cross|dot|length|distance)\([^;)]*)\bvec3\((?<shader>${NUMBER},${NUMBER},${NUMBER})\)`,
  ].join("|"),
  "gi",
);

interface Span {
  from: number;
  to: number;
}
type ColourSpan = Span & { value: string; isOfWords: boolean; write(hex: string): string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
const decoded = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name: string) => ENTITIES[name]!);
const encoded = (text: string) =>
  text
    .replace(/&(?!#?\w+;)/g, "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

function wordsIn(page: string): (Span & { text: string })[] {
  const found: (Span & { text: string })[] = [];
  let from = 0;
  const add = (to: number) => {
    const raw = page.slice(from, to);
    const text = raw.trim();
    if (!text) return;
    const start = from + raw.indexOf(text);
    found.push({ from: start, to: start + text.length, text: decoded(text) });
  };
  for (const { index, 0: tag } of page.matchAll(NOT_WORDS)) {
    add(index);
    from = index + tag.length;
  }
  add(page.length);
  return found;
}

const hexOf = (parts: number[]) =>
  `#${parts.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const partsOfHex = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

function coloursIn(page: string): ColourSpan[] {
  const words = wordsIn(page);
  return [...page.matchAll(COLOURS)].flatMap((match): ColourSpan[] => {
    const { 0: all, index, groups } = match;
    const { hex, number, rgb, shader } = groups!;
    const span = {
      from: index,
      to: index + all.length,
      isOfWords: /(?<![-\w])color\s*:\s*$/i.test(page.slice(Math.max(0, index - 20), index)),
    };
    // "Room #404" is no colour.
    if (words.some(({ from, to }) => from <= index && index < to)) return [];
    if (hex) {
      const before = page.slice(Math.max(0, index - 12), index);
      if (/url\(["']?$|href=["']?$/i.test(before) || isName(page, hex)) return [];
      const full = hex.length < 6 ? hex.replace(/./g, "$&$&") : hex;
      const value = `#${full.slice(0, 6)}`.toLowerCase();
      return [{ ...span, value, write: (next) => next + full.slice(6) }];
    }
    if (number)
      return [
        { ...span, value: `#${number.toLowerCase()}`, write: (next) => `0x${next.slice(1)}` },
      ];
    if (rgb) {
      const parts = rgb.match(/\d+/g)!.map(Number);
      if (parts.some((part) => part > 255)) return [];
      const start = all.slice(0, all.indexOf("(") + 1);
      return [
        { ...span, value: hexOf(parts), write: (next) => start + partsOfHex(next).join(",") },
      ];
    }
    const parts = shader!.split(",").map(Number);
    if (parts.some((part) => part > 1 || part === 0) || parts.every((part) => part === 1))
      return [];
    // A shader has no whole numbers here, so each keeps its point.
    const write = (next: string) =>
      `vec3(${partsOfHex(next).map((part) => (part / 255).toFixed(3))})`;
    return [{ ...span, value: hexOf(parts.map((part) => Math.round(part * 255))), write }];
  });
}
/** `#fade` and `#bed` are also names of elements. */
const isName = (page: string, name: string) =>
  new RegExp(`\\bid\\s*=\\s*["']?${name}\\b`).test(page);

/** Darkness behind everything, which mostly cannot be seen to change. */
const isNearlyBlack = (hex: string) => partsOfHex(hex).every((part) => part < 40);

/** The colours of words first, then those that are there most often, and what is nearly black last. */
export function partsOf(page: string) {
  const colours = new Map<string, { value: string; isOfWords: boolean; count: number }>();
  for (const { value, isOfWords } of coloursIn(page)) {
    const known = colours.get(value) ?? { value, isOfWords: false, count: 0 };
    colours.set(value, {
      ...{ value, count: known.count + 1 },
      isOfWords: known.isOfWords || isOfWords,
    });
  }
  return {
    words: wordsIn(page).map(({ text }, at) => ({ at, text })),
    colours: [...colours.values()]
      .sort(
        (a, b) =>
          Number(b.isOfWords) - Number(a.isOfWords) ||
          Number(isNearlyBlack(a.value)) - Number(isNearlyBlack(b.value)) ||
          b.count - a.count,
      )
      .slice(0, MOST_COLOURS)
      .map(({ value, isOfWords }) => ({ value, isOfWords })),
  };
}

/** The page with other words and colours. Nothing that is given can become a tag or a script. */
export function changedPage(page: string, { words, colours }: PartsChange): string {
  const texts = new Map(words.map(({ at, text }) => [at, text]));
  const wanted = new Map(colours.map(({ from, to }) => [from, to]));
  const edits = [
    ...wordsIn(page).flatMap(({ from, to, text }, at) => {
      const next = texts.get(at);
      return next === undefined || next === text ? [] : [{ from, to, text: encoded(next) }];
    }),
    ...coloursIn(page).flatMap(({ from, to, value, write }) => {
      const next = wanted.get(value);
      return next === undefined || next === value ? [] : [{ from, to, text: write(next) }];
    }),
  ].sort((a, b) => b.from - a.from);
  return edits.reduce(
    (text, edit) => text.slice(0, edit.from) + edit.text + text.slice(edit.to),
    page,
  );
}
