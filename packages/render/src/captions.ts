import { CaptionStyle, type CaptionWord, type ClipOf, type Track } from "@picassio/core";
import { clamp01, ease, mix } from "./animate.ts";
import { contrast, textOn } from "./color.ts";
import type { Region } from "./east.ts";
import type { Ctx } from "./layers.ts";
import { type Layout, layoutWords } from "./layout.ts";
import { drawBlock, type WordLook } from "./text.ts";

let plainStyle: CaptionStyle | undefined;

export function captionStyleOf(track: Track): CaptionStyle {
  if (track.captionStyle) return track.captionStyle;
  plainStyle ??= CaptionStyle.parse({});
  return plainStyle;
}

type CanvasSize = { width: number; height: number };

/** The words on screen at a moment, where they go, and the middle of the block. */
export function captionLayout(
  ctx: Ctx,
  clip: ClipOf<"caption">,
  style: CaptionStyle,
  canvas: CanvasSize,
  localMs: number,
  region?: Region,
) {
  const words = pageAt(clip.words, style.wordsPerCue, localMs);
  const layout = layoutWords(
    ctx,
    words.map((w) => w.text),
    style.text,
    canvas,
    region,
    // Leave room for the box, or for the word growing.
    style.highlight === "box" || style.highlight === "pop" ? 0.18 : 0,
  );
  const margin = canvas.height * 0.03 + layout.height / 2;
  const y = Math.min(canvas.height - margin, Math.max(margin, (clip.y ?? style.y) * canvas.height));
  return { words, layout, y };
}

export function drawCaption(
  ctx: Ctx,
  clip: ClipOf<"caption">,
  style: CaptionStyle,
  canvas: CanvasSize,
  scale: number,
  localMs: number,
  region?: Region,
) {
  const { words, layout, y } = captionLayout(ctx, clip, style, canvas, localMs, region);
  ctx.save();
  ctx.translate(canvas.width / 2, y);
  drawBlock(ctx, layout, style.text, scale, (i) => {
    const look = lookOf(words, layout.words[i]!.index, style, localMs);
    if (look.sweep) look.sweep.progress = sweepOf(layout, i, look.sweep.progress);
    return look;
  });
  ctx.restore();
}

/**
 * The group of words on screen. A clip with more words than the style allows is shown in even
 * groups, so changing `wordsPerCue` needs no new captions.
 */
export function pageAt(
  words: readonly CaptionWord[],
  wordsPerCue: number,
  localMs: number,
): readonly CaptionWord[] {
  const pages = Math.ceil(words.length / wordsPerCue);
  if (pages <= 1) return words;
  const start = (page: number) => Math.round((page * words.length) / pages);
  let page = 0;
  while (page + 1 < pages && words[start(page + 1)]!.startMs <= localMs) page++;
  return words.slice(start(page), start(page + 1));
}

/** How far the sweep through a word is in one piece of it. A long word can be in several pieces. */
function sweepOf({ words }: Layout, i: number, progress: number): number {
  const { index, width } = words[i]!;
  const total = (pieces: typeof words) =>
    pieces.reduce((sum, w) => sum + (w.index === index ? w.width : 0), 0);
  return clamp01((progress * total(words) - total(words.slice(0, i))) / (width || 1));
}

/** A word stays lit through short pauses, so the highlight does not flicker. */
const LINGER_MS = 250;

function lookOf(
  words: readonly CaptionWord[],
  index: number,
  style: CaptionStyle,
  localMs: number,
): WordLook {
  const word = words[index]!;
  const next = words[index + 1];
  const until = Math.min(next?.startMs ?? Number.POSITIVE_INFINITY, word.endMs + LINGER_MS);
  const started = localMs >= word.startMs;
  const speaking = started && localMs < until;
  const lit = style.highlightColor;
  const base: WordLook = word.emphasis ? { color: lit } : {};
  /** How far the word's own little animation has run. */
  const arrival = clamp01((localMs - word.startMs) / 120);

  switch (style.highlight) {
    case "none":
      return base;
    case "color":
      return speaking ? { color: lit } : base;
    case "pop":
      return speaking ? { color: lit, scale: mix(1, 1.14, ease("back", arrival)) } : base;
    case "box":
      if (!speaking) return base;
      return {
        box: lit,
        scale: mix(0.92, 1, ease("back", arrival)),
        outline: false,
        color: contrast(style.text.color, lit) >= 3 ? style.text.color : textOn(lit),
      };
    case "karaoke":
      if (word.emphasis || !started) return base;
      return {
        sweep: {
          color: lit,
          progress: clamp01((localMs - word.startMs) / Math.max(1, word.endMs - word.startMs)),
        },
      };
    case "reveal":
      return { ...base, alpha: started ? arrival : 0, scale: mix(0.85, 1, ease("out", arrival)) };
  }
}
