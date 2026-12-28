import { type Canvas, CaptionStyle } from "@picassio/core";
import { Theme } from "@picassio/graphics/theme";
import type { FieldValue, StyleValues } from "./fields.ts";
import { fromHex } from "./measure/color.ts";
import { clamp, round } from "./measure/numbers.ts";
import { luma } from "./measure/scan.ts";
import { colorDistance } from "./measure/text.ts";

/** Turns a style into the settings that captions and graphics are drawn with. */

type Face = FieldValue<"text.face">;
interface Lettering {
  caption: {
    font: string;
    weight: number /** Height of a capital, as a part of the font size. */;
    capital: number;
  };
  title: { family: string; weight: number; tracking?: number };
  text: { family: string; weight: number };
}
const FACES: Record<Face, Lettering> = {
  sans: {
    caption: { font: "Montserrat", weight: 800, capital: 0.7 },
    title: { family: "Montserrat", weight: 800, tracking: -0.02 },
    text: { family: "Figtree", weight: 500 },
  },
  rounded: {
    caption: { font: "Baloo 2", weight: 800, capital: 0.62 },
    title: { family: "Baloo 2", weight: 800 },
    text: { family: "Nunito", weight: 600 },
  },
  condensed: {
    caption: { font: "Anton", weight: 400, capital: 0.86 },
    title: { family: "Anton", weight: 400 },
    text: { family: "Oswald", weight: 500 },
  },
  serif: {
    caption: { font: "Besley", weight: 700, capital: 0.755 },
    title: { family: "Besley", weight: 800, tracking: -0.02 },
    text: { family: "Libre Franklin", weight: 500 },
  },
  handwritten: {
    caption: { font: "Patrick Hand", weight: 400, capital: 0.685 },
    title: { family: "Caveat Brush", weight: 400 },
    text: { family: "Patrick Hand", weight: 400 },
  },
  display: {
    caption: { font: "Bangers", weight: 400, capital: 0.74 },
    title: { family: "Bangers", weight: 400, tracking: 0.02 },
    text: { family: "Figtree", weight: 600 },
  },
  mono: {
    caption: { font: "JetBrains Mono", weight: 700, capital: 0.73 },
    title: { family: "Martian Mono", weight: 700, tracking: -0.05 },
    text: { family: "Rethink Sans", weight: 500 },
  },
};
export const lettering = (style: StyleValues) => FACES[style["text.face"] ?? "sans"];

const ASPECTS = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 };
type Shape = Pick<Canvas, "width" | "height">;

/** How much bigger letters are here than in the style's own shape. Tall pictures have less width. */
function resize(style: StyleValues, canvas: Shape): number {
  const aspect = style["format.aspect"];
  if (!aspect || aspect === "other") return 1;
  const short = (ratio: number) => Math.min(ratio, 1);
  return Math.sqrt(short(canvas.width / canvas.height) / short(ASPECTS[aspect]));
}

/** On a phone, buttons and descriptions cover the lowest third. */
const TALL_LOWEST = 0.64;

export function captionStyleFor(
  style: StyleValues,
  canvas: Shape,
  now: CaptionStyle = CaptionStyle.parse({}),
): CaptionStyle {
  const { font, weight, capital } = lettering(style).caption;
  const size = style["captions.size"];
  const [outline, box] = [style["captions.outline"], style["captions.box"]];
  const tall = canvas.height > canvas.width * 1.3;
  const learnedTall = style["format.aspect"] === "9:16" || style["format.aspect"] === "4:5";
  const y = style["captions.y"] ?? now.y;
  // Words that arrive one by one are a highlight of their own.
  const highlight =
    style["captions.animation"] === "words"
      ? "reveal"
      : (style["captions.highlight"] ?? now.highlight);
  return CaptionStyle.parse({
    text: {
      ...now.text,
      ...(style["text.face"] && { font, weight }),
      ...(size && { size: round(clamp((size / capital) * resize(style, canvas), 0.02, 0.2), 4) }),
      color: style["captions.color"] ?? now.text.color,
      uppercase: style["captions.uppercase"] ?? now.text.uppercase,
      ...(outline !== undefined && { stroke: outline && { color: outline, width: 0.1 } }),
      ...(box !== undefined && { background: box && { color: box, padding: 0.35, radius: 0.25 } }),
      // Without an outline or a box, letters need something to stand out from the picture.
      ...(outline === null && { shadow: !box }),
      maxWidth: tall ? 0.8 : 0.85,
    },
    highlight,
    highlightColor: style["captions.highlightColor"] ?? now.highlightColor,
    y: round(tall && !learnedTall ? Math.min(y, TALL_LOWEST) : y),
    wordsPerCue: Math.round(clamp(style["captions.wordsPerCue"] ?? now.wordsPerCue, 1, 12)),
  });
}

/** The reverse of `captionStyleFor`, for learning from what a person changed by hand. */
export function captionValues(
  captions: CaptionStyle,
  style: StyleValues,
  canvas: Shape,
): StyleValues {
  const { text } = captions;
  const face = (Object.keys(FACES) as Face[]).find((f) => FACES[f].caption.font === text.font);
  const { capital } = FACES[face ?? "sans"].caption;
  const opaque = (color: string | undefined) => color?.slice(0, 7) ?? null;
  return {
    ...(face && { "text.face": face }),
    "captions.size": round((text.size * capital) / resize(style, canvas), 4),
    "captions.color": opaque(text.color)!,
    "captions.outline": opaque(text.stroke?.color),
    "captions.box": opaque(text.background?.color),
    "captions.uppercase": text.uppercase,
    "captions.y": captions.y,
    "captions.wordsPerCue": captions.wordsPerCue,
    "captions.highlightColor": opaque(captions.highlightColor)!,
    ...(captions.highlight === "reveal"
      ? { "captions.animation": "words" }
      : { "captions.highlight": captions.highlight }),
  };
}

const light = (hex: string) => luma(...fromHex(hex)) / 255;
const strength = (hex: string) => {
  const rgb = fromHex(hex);
  return (Math.max(...rgb) - Math.min(...rgb)) / 255;
};

/** Colours, lettering, texture, and movement for titles, charts, and characters. */
export function themeFor(style: StyleValues, name = "Learned style"): Theme {
  const { title, text } = lettering(style);
  const face = style["text.face"] ?? "sans";
  const palette = style["color.palette"] ?? ["#14161a", "#f4f1ea", "#ffd84d"];
  const drawn = style["look.kind"] === "animated";
  // Drawings sit on their own background. Graphics for filmed videos look best on a dark ground.
  const bg = drawn ? palette[0]! : [...palette].sort((a, b) => light(a) - light(b))[0]!;
  const ink = light(bg) > 0.5 ? (style["look.lineColor"] ?? "#17171a") : "#f7f5f0";
  const strong = [style["captions.highlightColor"], ...palette]
    .filter((c): c is string => !!c && colorDistance(fromHex(c), fromHex(bg)) > 90)
    .map((c) => c.slice(0, 7))
    .sort((a, b) => strength(b) - strength(a));
  const [accent = ink, accent2] = strong.filter(
    (c, i) => i === 0 || colorDistance(fromHex(c), fromHex(strong[0]!)) > 60,
  );
  const line = (style["look.lineWeight"] ?? 0) * 1080;
  const byHand = face === "handwritten";
  const held = style["look.drawingsPerSecond"];
  const slides = Object.entries(style["cuts.mix"] ?? {}).some(
    ([kind, part]) => kind.startsWith("slide") && part > 0.15,
  );
  const calm = (style["pace.shotMs"] ?? 3000) > 4500;
  const bouncy = style["captions.animation"] === "pop" || style["look.easing"] === "spring";
  const eases = {
    linear: "soft",
    in: "inOut",
    out: "out",
    inOut: "inOut",
    spring: "spring",
  } as const;
  return Theme.parse({
    name: name.slice(0, 40),
    colors: { base: { bg: bg.slice(0, 7), ink: ink.slice(0, 7), accent, accent2 } },
    fonts: { display: { ...title, uppercase: style["captions.uppercase"] ?? false }, text },
    shape: {
      radius: face === "rounded" || byHand ? 24 : 6,
      line: clamp(line || 5, 2, 24),
      rough: byHand ? 0.45 : 0,
    },
    texture:
      style["look.fill"] === "textured"
        ? "fibre"
        : (style["color.grain"] ?? 0) > 0.3
          ? "grain"
          : (style["color.vignette"] ?? 0) > 0.35
            ? "vignette"
            : "none",
    motion: {
      tempo: round(clamp(Math.sqrt((style["pace.shotMs"] ?? 3000) / 3000), 0.5, 1.8), 2),
      ease: eases[style["look.easing"] ?? (calm ? "linear" : "out")],
      enter: bouncy
        ? ["pop", "stamp"]
        : slides
          ? ["slide", "wipe"]
          : calm
            ? ["fade", "mask"]
            : ["mask"],
      ...(drawn && held && held <= 15 && { stepFps: Math.round(clamp(held, 6, 15)) }),
    },
    emphasis:
      style["captions.highlight"] === "box"
        ? "plate"
        : byHand || face === "serif"
          ? "marker"
          : "color",
    cartoon: {
      outline: clamp(line, 0, 16),
      shading: { flat: "none", gradient: "soft", textured: "dots", none: "none" }[
        style["look.fill"] ?? "gradient"
      ],
    },
  });
}
