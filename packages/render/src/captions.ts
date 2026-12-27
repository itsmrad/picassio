import { CaptionStyle, type CaptionWord, type ClipOf, type Track } from "@picassio/core";
import { clamp01, ease, mix } from "./animate.ts";
import type { Ctx } from "./layers.ts";
import { layoutWords } from "./layout.ts";
import { drawBlock, type WordLook } from "./text.ts";

let plainStyle: CaptionStyle | undefined;

export function captionStyleOf(track: Track): CaptionStyle {
  if (track.captionStyle) return track.captionStyle;
  plainStyle ??= CaptionStyle.parse({});
  return plainStyle;
}

export function drawCaption(
  ctx: Ctx,
  clip: ClipOf<"caption">,
  style: CaptionStyle,
  canvas: { width: number; height: number },
  scale: number,
  localMs: number,
) {
  const words = pageAt(clip.words, style.wordsPerCue, localMs);
  const layout = layoutWords(
    ctx,
    words.map((w) => w.text),
    style.text,
    canvas,
    // Leave room for the box, or for the word growing.
    style.highlight === "box" || style.highlight === "pop" ? 0.18 : 0,
  );
  // A word that had to be broken over lines has more pieces than there are spoken words.
  const spoken = layout.words.length === words.length ? words : null;
  const margin = canvas.height * 0.03 + layout.height / 2;
  const y = Math.min(canvas.height - margin, Math.max(margin, style.y * canvas.height));

  ctx.save();
  ctx.translate(canvas.width / 2, y);
  drawBlock(ctx, layout, style.text, scale, (i) =>
    spoken ? lookOf(spoken, i, style, localMs) : {},
  );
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
        color: readable(style.text.color, lit)
          ? style.text.color
          : luminance(lit) > 0.35
            ? "#000000"
            : "#ffffff",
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

function luminance(color: string): number {
  const channel = (at: number) => (Number.parseInt(color.slice(at, at + 2), 16) / 255) ** 2.2;
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function readable(text: string, behind: string): boolean {
  const [a, b] = [luminance(text), luminance(behind)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 3;
}
