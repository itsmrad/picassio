import { z } from "zod";
import { same } from "./same.ts";
import { CaptionStyle, type ProjectDoc, type Track } from "./schema.ts";

export const CaptionLook = z.enum(["classic", "bold", "box", "karaoke", "pop", "clean"]);
export type CaptionLook = z.infer<typeof CaptionLook>;

const LOOKS: Record<CaptionLook, z.input<typeof CaptionStyle>> = {
  classic: {},
  bold: {
    text: { size: 0.055, weight: 900, uppercase: true, stroke: { color: "#000000", width: 0.12 } },
    highlight: "color",
    wordsPerCue: 3,
  },
  box: {
    text: {
      size: 0.042,
      weight: 700,
      background: { color: "#000000cc", padding: 0.35, radius: 0.25 },
    },
    highlight: "none",
    wordsPerCue: 6,
  },
  karaoke: {
    text: { size: 0.05, weight: 800, stroke: { color: "#000000", width: 0.08 } },
    highlight: "karaoke",
    wordsPerCue: 5,
  },
  pop: {
    text: { size: 0.06, weight: 900, uppercase: true, stroke: { color: "#000000", width: 0.12 } },
    highlight: "pop",
    wordsPerCue: 2,
  },
  clean: { text: { size: 0.04, weight: 600, shadow: true }, highlight: "none", wordsPerCue: 6 },
};

/** A look at the size and place that suit the shape of the picture. */
export function captionLook(
  doc: { canvas: { width: number; height: number } },
  look: CaptionLook,
): CaptionStyle {
  const style = CaptionStyle.parse(LOOKS[look]);
  if (!isTall(doc.canvas)) return style;
  return { ...style, ...tallCaptions(style) };
}

export const isTall = (canvas: { width: number; height: number }) =>
  canvas.height > canvas.width * 1.3;

/** On a phone, buttons and descriptions cover the bottom third and the right edge. */
export const SAFE = { top: 0.15, bottom: 0.65, left: 0.08, right: 0.82 };

/** Lines of Hindi, Tamil, and other tall scripts are this much higher. */
export const TALL_SCRIPT = 1.25;

/** The nearest height at which two lines of captions stay clear of what phone apps show. */
export function safeCaptionY({ y, text }: Pick<CaptionStyle, "y" | "text">): number {
  const room = text.size * (text.lineHeight * TALL_SCRIPT + 0.6 * (text.background?.padding ?? 0));
  // Text too large for the free area starts from its top.
  const inside = Math.max(SAFE.top, Math.min(SAFE.bottom - room, Math.max(SAFE.top + room, y)));
  return Math.round(inside * 1000) / 1000;
}

export function tallCaptions(style: CaptionStyle): Partial<CaptionStyle> {
  const size = Math.max(0.03, Math.round(style.text.size * 0.75 * 1000) / 1000);
  // The box around the words has to stay in the free area too. Phones are 9:16.
  const box = (style.text.background?.padding ?? 0) * size * (16 / 9);
  const free = Math.floor(2 * (SAFE.right - 0.5 - box) * 1000) / 1000;
  const text = { ...style.text, size, maxWidth: Math.min(style.text.maxWidth, free) };
  return {
    y: safeCaptionY({ y: style.y, text }),
    wordsPerCue: Math.min(style.wordsPerCue, 4),
    text,
  };
}

const NOT_CHOSEN = [
  { width: 16, height: 9 },
  { width: 9, height: 16 },
].map((canvas) => captionLook({ canvas }, "classic"));

/** Whether someone chose this, or captions got it by themselves on a wide or a tall picture. */
export const isChosenStyle = (style: CaptionStyle) => !NOT_CHOSEN.some((one) => same(style, one));

/** The style for the first captions of a track: the chosen one, or one that suits the picture. */
export function newCaptionStyle(doc: ProjectDoc, { captionStyle }: Track): CaptionStyle {
  return captionStyle && isChosenStyle(captionStyle) ? captionStyle : captionLook(doc, "classic");
}
