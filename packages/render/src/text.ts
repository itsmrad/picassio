import type { ClipOf, TextAnimation, TextStyle } from "@picassio/core";
import { clamp01, ease } from "./animate.ts";
import type { Region } from "./east.ts";
import { type Ctx, newCanvas, onLayer, onSmallLayer, stamp } from "./layers.ts";
import { type Layout, layoutText, type PlacedWord } from "./layout.ts";
import { characters } from "./lines.ts";
import { textCache } from "./text-cache.ts";

type CanvasSize = { width: number; height: number };

/** How one word differs from the block's style at this moment. */
export interface WordLook {
  color?: string;
  outline?: boolean;
  alpha?: number;
  scale?: number;
  rise?: number;
  /** Rounded box behind the word. */
  box?: string;
  /** Second colour, filling the word from its first letter up to this fraction. */
  sweep?: { color: string; progress: number };
  /** Only the first so many characters. */
  shown?: number;
}

/** Draws a block of words centred on the origin. `scale` is device pixels per project pixel. */
export function drawBlock(
  ctx: Ctx,
  layout: Layout,
  style: TextStyle,
  scale: number,
  lookOf: (index: number) => WordLook = () => ({}),
) {
  const { size } = layout;
  if (layout.width === 0) return;
  ctx.save();
  setFont(ctx, layout);

  if (style.background) {
    const padding = style.background.padding * size;
    ctx.fillStyle = style.background.color;
    ctx.beginPath();
    ctx.roundRect(
      -layout.width / 2 - padding,
      -layout.height / 2 - padding * 0.6,
      layout.width + 2 * padding,
      layout.height + padding * 1.2,
      Math.min(style.background.radius * size, layout.height / 2 + padding * 0.6),
    );
    ctx.fill();
  }

  const words = layout.words
    .map((word, i) => ({ word, look: lookOf(i) }))
    .filter(({ look }) => look.alpha !== 0 && look.shown !== 0);
  const solid = words.filter(({ look }) => (look.alpha ?? 1) === 1);
  drawWords(ctx, solid, layout, style, scale);
  for (const fading of words) {
    if (solid.includes(fading)) continue;
    // A layer as large as the picture for every word takes too long on a slow machine.
    onSmallLayer(
      ctx,
      roomOf(fading, layout, style),
      (target) => {
        target.save();
        setFont(target, layout);
        drawWords(target, [fading], layout, style, scale);
        target.restore();
      },
      (layer, x, y) => stamp(ctx, layer, fading.look.alpha!, "source-over", x, y),
    );
  }
  ctx.restore();
}

/** More than a word takes with its outline, shadow, box, and slant, and with marks above and below. */
function roomOf(
  { word, look }: { word: PlacedWord; look: WordLook },
  { size, lineHeight }: Layout,
  style: TextStyle,
) {
  const grown = Math.max(1, look.scale ?? 1);
  const margin =
    size * (1.5 + 2 * (style.stroke?.width ?? 0)) * grown +
    ((grown - 1) * Math.max(word.width, lineHeight)) / 2;
  return {
    x: word.x - margin,
    y: word.top + (look.rise ?? 0) - margin,
    width: word.width + 2 * margin,
    height: lineHeight + 2 * margin,
  };
}

/** Draws at full strength on a layer first, so nothing shows through half-visible letters. */
function drawFaded(ctx: Ctx, alpha: number, draw: (target: Ctx) => void) {
  if (alpha >= 1) draw(ctx);
  else onLayer(ctx, draw, (layer) => stamp(ctx, layer, alpha));
}

function setFont(ctx: Ctx, layout: Layout) {
  ctx.font = layout.font;
  ctx.letterSpacing = layout.letterSpacing;
  ctx.textRendering = "geometricPrecision";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.direction = layout.rtl ? "rtl" : "ltr";
  ctx.lineJoin = "round";
}

function drawWords(
  ctx: Ctx,
  words: Array<{ word: PlacedWord; look: WordLook }>,
  layout: Layout,
  style: TextStyle,
  scale: number,
) {
  const { size } = layout;
  const each = (paint: (word: PlacedWord, look: WordLook) => void) => {
    for (const { word, look } of words) {
      const wordScale = look.scale ?? 1;
      ctx.save();
      const middle = word.top + layout.lineHeight / 2;
      ctx.translate(word.x + word.width / 2, middle + (look.rise ?? 0));
      ctx.scale(wordScale, wordScale);
      // shortcut: italics are slanted upright letters, add italic files when people ask for them.
      if (style.italic) ctx.transform(1, 0, -0.21, 1, 0, 0);
      ctx.translate(-word.x - word.width / 2, -middle);
      paint(word, look);
      ctx.restore();
    }
  };

  // Whole passes, so one word's outline never covers its neighbour.
  if (style.shadow) each((word, look) => drawShadow(ctx, word, look, layout, style, scale));
  each((word, look) => {
    if (!look.box) return;
    ctx.fillStyle = look.box;
    ctx.beginPath();
    const height = Math.min(layout.lineHeight, size * (layout.tall ? 1.5 : 1.25));
    ctx.roundRect(
      word.x - size * 0.16,
      // Tall scripts hang lower than they rise.
      word.top + (layout.lineHeight - height) / 2 + (layout.tall ? size * 0.08 : 0),
      word.width + size * 0.32,
      height,
      size * 0.18,
    );
    ctx.fill();
  });
  const stroke = style.stroke;
  if (stroke && stroke.width > 0) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = 2 * stroke.width * size;
    each((word, look) => {
      if (look.outline !== false) ctx.strokeText(shownText(word, look), startX(word, look), word.y);
    });
  }
  each((word, look) => {
    const text = shownText(word, look);
    const x = startX(word, look);
    ctx.fillStyle = look.color ?? style.color;
    ctx.fillText(text, x, word.y);
    if (look.sweep && look.sweep.progress > 0) {
      const width = word.width * look.sweep.progress;
      ctx.beginPath();
      const from = layout.rtl ? word.x + word.width - width : word.x;
      ctx.rect(from, word.top - size, width, layout.lineHeight + 2 * size);
      ctx.clip();
      ctx.fillStyle = look.sweep.color;
      ctx.fillText(text, x, word.y);
    }
  });

  function startX(word: PlacedWord, look: WordLook) {
    if (look.shown === undefined || !layout.rtl) return word.x;
    return word.x + word.width - ctx.measureText(shownText(word, look)).width;
  }
}

const shownText = (word: PlacedWord, look: WordLook) =>
  look.shown === undefined ? word.text : characters(word.text).slice(0, look.shown).join("");

/** About 64 MB. */
const SHADOW_PIXELS = 16_000_000;
const shadows = textCache<OffscreenCanvas>(SHADOW_PIXELS, (canvas) => canvas.width * canvas.height);

/** The shadow is blurred once per word and then reused, because blurring every frame is slow. */
function drawShadow(
  ctx: Ctx,
  word: PlacedWord,
  look: WordLook,
  layout: Layout,
  style: TextStyle,
  canvasScale: number,
) {
  const text = shownText(word, look);
  if (!text) return;
  const { size, font, letterSpacing } = layout;
  // A blur needs no more detail than this, and large words at 4K would not fit in the cache.
  const scale = Math.min(canvasScale, 64 / size);
  const outline = look.outline === false ? 0 : (style.stroke?.width ?? 0);
  const margin = size * (0.6 + outline);
  const width = word.width + 2 * margin;
  const height = size * 1.6 + 2 * margin;
  const ascent = size * 1.1 + margin;
  const key = [text, font, letterSpacing, outline, scale, layout.rtl].join("|");
  const picture = shadows(key, () => {
    const canvas = newCanvas(ctx, width * scale, height * scale);
    const c = canvas.getContext("2d")!;
    c.scale(scale, scale);
    setFont(c, layout);
    c.shadowColor = "rgba(0,0,0,0.6)";
    c.shadowBlur = size * 0.22 * scale;
    // Only the shadow lands on the canvas; the letters themselves are drawn off its left edge.
    c.shadowOffsetX = 2 * width * scale;
    if (outline > 0) {
      c.lineWidth = 2 * outline * size;
      c.strokeText(text, margin - 2 * width, ascent);
    } else {
      c.fillText(text, margin - 2 * width, ascent);
    }
    return canvas;
  });
  const drop = size * 0.06;
  const x =
    layout.rtl && look.shown !== undefined
      ? word.x + word.width - ctx.measureText(text).width
      : word.x;
  ctx.drawImage(
    picture,
    x - margin,
    word.y - ascent + drop,
    picture.width / scale,
    picture.height / scale,
  );
}

const ANIMATION_MS = 450;
const WORD_GAP_MS = 80;
const CHARACTER_MS = 35;

/** Draws a text clip centred on the origin, with its animation in and out. */
export function drawTextClip(
  ctx: Ctx,
  clip: ClipOf<"text">,
  canvas: CanvasSize,
  scale: number,
  localMs: number,
  region?: Region,
) {
  const layout = layoutText(ctx, clip.text, clip.style, canvas, region);
  const totalMs = clip.offsetMs + clip.durationMs;
  const entering = clip.animateIn !== "none";
  const moment = {
    in: animation(clip.animateIn, localMs, totalMs, layout),
    out: animation(clip.animateOut, totalMs - localMs, totalMs, layout),
  };
  const now = entering && !moment.in.done ? moment.in : moment.out;
  if (now.done) {
    drawBlock(ctx, layout, clip.style, scale);
    return;
  }
  const { block } = now;
  if (block.alpha <= 0) return;
  drawFaded(ctx, block.alpha, (target) => {
    target.save();
    target.translate(block.x * canvas.width, block.y * layout.size);
    target.scale(block.scale, block.scale);
    drawBlock(target, layout, clip.style, scale, now.word);
    target.restore();
  });
}

type Moment = {
  done: boolean;
  block: { x: number; y: number; scale: number; alpha: number };
  word?: (index: number) => WordLook;
};

const STILL = { x: 0, y: 0, scale: 1, alpha: 1 };

/** The state `elapsedMs` into an entrance. An exit is the same thing counted from the end. */
function animation(
  type: TextAnimation,
  elapsedMs: number,
  totalMs: number,
  layout: Layout,
): Moment {
  // An entrance and an exit must both fit.
  const longest = totalMs * 0.45;
  const lengthMs = Math.min(ANIMATION_MS, longest);
  const p = clamp01(elapsedMs / lengthMs);
  const settled = ease("out", p);
  switch (type) {
    case "none":
      return { done: true, block: STILL };
    case "fade":
      return { done: p >= 1, block: { ...STILL, alpha: p } };
    case "rise":
      return { done: p >= 1, block: { ...STILL, y: (1 - settled) * 0.8, alpha: settled } };
    case "slide":
      return { done: p >= 1, block: { ...STILL, x: (settled - 1) * 0.12, alpha: settled } };
    case "pop":
      return {
        done: p >= 1,
        block: { ...STILL, scale: 0.6 + 0.4 * ease("back", p), alpha: clamp01(p * 3) },
      };
    case "words": {
      const wanted = lengthMs + WORD_GAP_MS * (layout.words.length - 1);
      const gap = (WORD_GAP_MS * Math.min(wanted, longest)) / wanted;
      const each = (lengthMs * Math.min(wanted, longest)) / wanted;
      return {
        done: elapsedMs >= Math.min(wanted, longest),
        block: STILL,
        word: (i) => {
          const q = ease("out", (elapsedMs - i * gap) / each);
          return { alpha: q, rise: (1 - q) * 0.5 * layout.size };
        },
      };
    }
    case "typewriter": {
      const lengths = layout.words.map((w) => characters(w.text).length);
      const count = lengths.reduce((a, b) => a + b, 0);
      const typingMs = Math.min(count * CHARACTER_MS, longest);
      const typed = Math.floor((elapsedMs / typingMs) * count);
      const before: number[] = [];
      lengths.reduce((sum, n, i) => {
        before[i] = sum;
        return sum + n;
      }, 0);
      return {
        done: elapsedMs >= typingMs,
        block: STILL,
        word: (i) => ({ shown: Math.min(lengths[i]!, Math.max(0, typed - before[i]!)) }),
      };
    }
  }
}
