import { TALL_SCRIPT, type TextStyle } from "@picassio/core";
import type { Region } from "./east.ts";
import { cssFont, designFont, drawableText } from "./fonts.ts";
import type { Ctx } from "./layers.ts";
import {
  isUnspaced,
  lineWidth,
  type MeasuredWord,
  spaced,
  splitWords,
  type Word,
  wrapWords,
} from "./lines.ts";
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
  /** Which word of the text this is, or is a piece of. */
  index: number;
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

/** Scripts whose letters join, so spacing them out would tear words apart. */
const JOINED = /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}]/u;
/** Scripts with marks far above and below the line. */
const TALL =
  /[\p{Script=Devanagari}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}\p{Script=Thai}\p{Script=Arabic}]/u;
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
const FIRST_LETTER = /\p{L}/u;

const isRtl = (text: string) => RTL.test(text.match(FIRST_LETTER)?.[0] ?? "");

const layouts = textCache<Layout>(300);

/** Breaks free text into lines and places every word. */
export function layoutText(
  ctx: Ctx,
  text: string,
  style: TextStyle,
  canvas: CanvasSize,
  region?: Region,
): Layout {
  const key = `t ${region} ${canvas.width} ${canvas.height} ${JSON.stringify(style)} ${text}`;
  return layouts(key, () => place(ctx, text.split("\n").map(splitWords), style, canvas, region));
}

/** Places a caption's words, keeping one placed word per spoken word. */
export function layoutWords(
  ctx: Ctx,
  words: readonly string[],
  style: TextStyle,
  canvas: CanvasSize,
  region?: Region,
  /** Added to every space, as a multiple of the font size. */
  gap = 0,
): Layout {
  const key = `w ${region} ${gap} ${canvas.width} ${canvas.height} ${JSON.stringify(style)} ${words.join("\n")}`;
  return layouts(key, () => {
    const spoken = words.map((text, i) => ({
      text,
      index: i,
      spaceBefore: i > 0 && spaced(words[i - 1]!, text),
    }));
    return place(ctx, [spoken], style, canvas, region, gap);
  });
}

type CanvasSize = { width: number; height: number };

function place(
  ctx: Ctx,
  paragraphs: Word[][],
  style: TextStyle,
  canvas: CanvasSize,
  region?: Region,
  gap = 0,
): Layout {
  let shown = paragraphs.map((words) =>
    words.map((w) => {
      const text = drawableText(w.text);
      return { ...w, text: style.uppercase ? text.toUpperCase() : text };
    }),
  );
  const all = shown.flat().map((w) => w.text);
  const joined = all.join(" ");
  const spacingOf = (size: number) => (JOINED.test(joined) ? 0 : style.letterSpacing * size);
  const maxWidth = style.maxWidth * canvas.width;

  ctx.save();
  const setSize = (size: number) => {
    ctx.font = cssFont(joined, style.font, style.weight, size, region);
    ctx.letterSpacing = `${spacingOf(size)}px`;
    ctx.textRendering = "geometricPrecision";
  };
  const measure = (text: string) => ctx.measureText(text).width;

  let size = style.size * canvas.height;
  setSize(size);
  // A whole sentence without spaces can come as one spoken word.
  shown = shown.map((words) =>
    words.flatMap((word) =>
      isUnspaced(word.text) && measure(word.text) > maxWidth
        ? splitWords(word.text).map((part, i) => ({
            text: part.text,
            index: word.index,
            spaceBefore: i === 0 && word.spaceBefore,
          }))
        : [word],
    ),
  );
  const widest = Math.max(1, ...shown.flat().map((w) => measure(w.text)));
  if (widest > maxWidth) {
    // Shrink so the longest word fits, but keep it readable; past that, break the word.
    size *= Math.max(0.5, (maxWidth / widest) * 0.995);
    setSize(size);
  }
  const tall = TALL.test(joined);
  // Hindi in a font for code would get gaps as wide as a letter, and by hand its words would touch.
  const own = measure(" ");
  const space = (tall ? Math.min(Math.max(own, 0.25 * size), 0.32 * size) : own) + gap * size;

  const { capHeight } = designFont(style.font, style.weight);
  const lines: Array<{ tokens: MeasuredWord[]; rtl: boolean }> = [];
  for (const words of shown) {
    const rtl = isRtl(words.map((w) => w.text).join(" "));
    for (const tokens of wrapWords(words, maxWidth, measure, space)) lines.push({ tokens, rtl });
  }
  const lineHeight = size * style.lineHeight * (tall ? TALL_SCRIPT : 1);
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
    const placed = new Map<MeasuredWord, PlacedWord>();
    const visual = visualOrder(tokens, rtl);
    visual.forEach((token, i) => {
      if (i > 0 && spaceBetween(visual[i - 1]!, token, tokens)) x += space;
      const y = top + (layout.lineHeight + capHeight * size) / 2;
      placed.set(token, { text: token.text, x, y, width: token.width, top, index: token.index });
      x += token.width;
    });
    // Reading order, which is what animations and spoken words follow.
    for (const token of tokens) layout.words.push(placed.get(token)!);
  });
  ctx.restore();
  return layout;
}

export const spaceBetween = (a: MeasuredWord, b: MeasuredWord, line: MeasuredWord[]) =>
  (line.indexOf(a) < line.indexOf(b) ? b : a).spaceBefore;

/** Order from left to right. Runs of the other direction read their own way inside the line. */
export function visualOrder(tokens: MeasuredWord[], rtl: boolean): MeasuredWord[] {
  const own = tokens.map((t) => (FIRST_LETTER.test(t.text) ? isRtl(t.text) : null));
  const runs: Array<{ rtl: boolean; tokens: MeasuredWord[] }> = [];
  tokens.forEach((token, i) => {
    let direction = own[i] ?? null;
    if (direction === null) {
      // A number belongs to the words before it. A symbol does too, when they go on after it.
      const before = runs.at(-1)?.rtl ?? rtl;
      const after = own.slice(i).find((d) => d !== null) ?? rtl;
      direction = /\p{N}/u.test(token.text) || before === after ? before : rtl;
    }
    const run = runs.at(-1);
    if (run?.rtl === direction) run.tokens.push(token);
    else runs.push({ rtl: direction, tokens: [token] });
  });
  const ordered = runs.map((run) => (run.rtl ? run.tokens.reverse() : run.tokens));
  return (rtl ? ordered.reverse() : ordered).flat();
}
