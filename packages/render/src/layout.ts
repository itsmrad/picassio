import type { TextStyle } from "@picassio/core";
import { fontsFor } from "./fonts.ts";
import type { Ctx } from "./layers.ts";
import { textCache } from "./text-cache.ts";

/** One word at its place. The origin is the middle of the whole block. */
export interface PlacedWord {
  text: string;
  /** Left edge and baseline. */
  x: number;
  y: number;
  width: number;
  /** Top of the word's line. */
  top: number;
}

export interface Layout {
  words: PlacedWord[];
  width: number;
  height: number;
  lineHeight: number;
  /** Font size in project pixels. Smaller than asked when a word would not fit. */
  size: number;
  font: string;
  letterSpacing: string;
  rtl: boolean;
  /** Letters reach far above and below the line. */
  tall: boolean;
}

type Token = { text: string; width: number; spaceBefore: boolean };

/** Scripts whose letters join, so spacing them out would tear words apart. */
const JOINED = /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}]/u;
/** Scripts written without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Scripts with marks far above and below the line. */
const TALL =
  /[\p{Script=Devanagari}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}\p{Script=Thai}\p{Script=Arabic}]/u;
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
const FIRST_LETTER = /\p{L}/u;

const isRtl = (text: string) => RTL.test(text.match(FIRST_LETTER)?.[0] ?? "");

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const wordBreaks = new Intl.Segmenter(undefined, { granularity: "word" });

/** Characters as people count them: an emoji or a letter with its vowel sign is one. */
export const characters = (text: string) => Array.from(graphemes.segment(text), (s) => s.segment);

const layouts = textCache<Layout>(300);

/** Breaks free text into lines and places every word. */
export function layoutText(ctx: Ctx, text: string, style: TextStyle, canvas: CanvasSize): Layout {
  return layouts(`t ${canvas.width} ${canvas.height} ${JSON.stringify(style)} ${text}`, () => {
    const paragraphs = text.split("\n").map((line) => {
      const words: Array<{ text: string; spaceBefore: boolean }> = [];
      for (const word of line.split(/\s+/).filter(Boolean)) {
        const parts = UNSPACED.test(word) ? unspacedParts(word) : [word];
        parts.forEach((part, i) => {
          words.push({ text: part, spaceBefore: i === 0 && words.length > 0 });
        });
      }
      return words;
    });
    return place(ctx, paragraphs, style, canvas);
  });
}

/** Places a caption's words, keeping one placed word per spoken word. */
export function layoutWords(
  ctx: Ctx,
  words: readonly string[],
  style: TextStyle,
  canvas: CanvasSize,
  /** Added to every space, as a multiple of the font size. */
  gap = 0,
): Layout {
  const key = `w ${gap} ${canvas.width} ${canvas.height} ${JSON.stringify(style)} ${words.join("\n")}`;
  return layouts(key, () => {
    const spaced = words.map((text, i) => ({
      text,
      spaceBefore: i > 0 && !(UNSPACED.test(text) && UNSPACED.test(words[i - 1]!)),
    }));
    return place(ctx, [spaced], style, canvas, gap);
  });
}

type CanvasSize = { width: number; height: number };

/** Words of an unspaced script, with punctuation kept on the word before it. */
function unspacedParts(text: string): string[] {
  const parts: string[] = [];
  for (const { segment, isWordLike } of wordBreaks.segment(text)) {
    if (!isWordLike && parts.length) parts[parts.length - 1] += segment;
    else parts.push(segment);
  }
  return parts;
}

function place(
  ctx: Ctx,
  paragraphs: Array<Array<{ text: string; spaceBefore: boolean }>>,
  style: TextStyle,
  canvas: CanvasSize,
  gap = 0,
): Layout {
  const shown = paragraphs.map((words) =>
    words.map((w) => (style.uppercase ? { ...w, text: w.text.toUpperCase() } : w)),
  );
  const all = shown.flat().map((w) => w.text);
  const joined = all.join(" ");
  const families = fontsFor(joined, style.font, style.weight).map((f) => `"${f.family}"`);
  const spacingOf = (size: number) => (JOINED.test(joined) ? 0 : style.letterSpacing * size);
  const maxWidth = style.maxWidth * canvas.width;

  ctx.save();
  const setSize = (size: number) => {
    ctx.font = `${style.weight} ${size}px ${families.join(", ")}, sans-serif`;
    ctx.letterSpacing = `${spacingOf(size)}px`;
    ctx.textRendering = "geometricPrecision";
  };
  const measure = (text: string) => ctx.measureText(text).width;

  let size = style.size * canvas.height;
  setSize(size);
  const widest = Math.max(1, ...all.map(measure));
  if (widest > maxWidth) {
    // Shrink so the longest word fits, but keep it readable; past that, break the word.
    size *= Math.max(0.5, (maxWidth / widest) * 0.995);
    setSize(size);
  }
  const space = measure(" ") + gap * size;
  const capHeight = ctx.measureText("H").actualBoundingBoxAscent;

  const lines: Array<{ tokens: Token[]; rtl: boolean }> = [];
  for (const words of shown) {
    const rtl = isRtl(words.map((w) => w.text).join(" "));
    const tokens = words.flatMap((w): Token[] => {
      const width = measure(w.text);
      return width <= maxWidth ? [{ ...w, width }] : breakWord(w, maxWidth, measure);
    });
    for (const line of balancedLines(tokens, maxWidth, space)) lines.push({ tokens: line, rtl });
  }
  const tall = TALL.test(joined);
  const lineHeight = size * style.lineHeight * (tall ? 1.25 : 1);
  const layout: Layout = {
    words: [],
    width: Math.max(0, ...lines.map((l) => lineWidth(l.tokens, space))),
    height: lines.length * lineHeight,
    lineHeight,
    size,
    font: ctx.font,
    letterSpacing: ctx.letterSpacing,
    rtl: isRtl(joined),
    tall,
  };
  lines.forEach(({ tokens, rtl }, row) => {
    const top = row * layout.lineHeight - layout.height / 2;
    const free = layout.width - lineWidth(tokens, space);
    const indent = style.align === "left" ? 0 : style.align === "right" ? free : free / 2;
    let x = indent - layout.width / 2;
    const placed = new Map<Token, PlacedWord>();
    const visual = visualOrder(tokens, rtl);
    visual.forEach((token, i) => {
      if (i > 0 && spaceBetween(visual[i - 1]!, token, tokens)) x += space;
      const y = top + (layout.lineHeight + capHeight) / 2;
      placed.set(token, { text: token.text, x, y, width: token.width, top });
      x += token.width;
    });
    // Reading order, which is what animations and spoken words follow.
    for (const token of tokens) layout.words.push(placed.get(token)!);
  });
  ctx.restore();
  return layout;
}

const spaceBetween = (a: Token, b: Token, line: Token[]) =>
  (line.indexOf(a) < line.indexOf(b) ? b : a).spaceBefore;

const lineWidth = (line: Token[], space: number) =>
  line.reduce((sum, t, i) => sum + t.width + (i > 0 && t.spaceBefore ? space : 0), 0);

function breakWord(
  word: { text: string; spaceBefore: boolean },
  maxWidth: number,
  measure: (text: string) => number,
): Token[] {
  const pieces: Token[] = [];
  let piece = "";
  const push = () =>
    pieces.push({
      text: piece,
      width: measure(piece),
      spaceBefore: pieces.length === 0 && word.spaceBefore,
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

function wrap(tokens: Token[], maxWidth: number, space: number): Token[][] {
  const lines: Token[][] = [[]];
  for (const token of tokens) {
    const line = lines.at(-1)!;
    // A sliver of slack, so a word shrunk to fit exactly does not wrap.
    if (line.length && lineWidth([...line, token], space) > maxWidth + 0.5) lines.push([token]);
    else line.push(token);
  }
  return lines;
}

/** Wraps to as few lines as possible, then evens them out so no word is left alone. */
function balancedLines(tokens: Token[], maxWidth: number, space: number): Token[][] {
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

/** Order from left to right. Runs of the other direction read their own way inside the line. */
function visualOrder(tokens: Token[], rtl: boolean): Token[] {
  const runs: Array<{ rtl: boolean; tokens: Token[] }> = [];
  for (const token of tokens) {
    // Numbers and symbols follow the line.
    const direction = FIRST_LETTER.test(token.text) ? isRtl(token.text) : rtl;
    const run = runs.at(-1);
    if (run?.rtl === direction) run.tokens.push(token);
    else runs.push({ rtl: direction, tokens: [token] });
  }
  const ordered = runs.map((run) => (run.rtl ? run.tokens.reverse() : run.tokens));
  return (rtl ? ordered.reverse() : ordered).flat();
}
