import { z } from "zod";
import { mix, readable } from "./color.ts";

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a colour like #1a2b3c");

const PaletteInput = z.strictObject({
  bg: Hex,
  ink: Hex,
  accent: Hex,
  /** Panels and cards. */
  surface: Hex.optional(),
  /** Secondary text. */
  muted: Hex.optional(),
  /** Text on the accent colour. */
  onAccent: Hex.optional(),
  /** A second colour for shapes, never for text. */
  accent2: Hex.optional(),
});
export type Palette = Required<z.infer<typeof PaletteInput>> & {
  /** The accent, moved just enough to be read as large text on the ground. */
  accentText: string;
};

const Family = z.string().min(1).max(60);
const Weight = z.number().int().min(100).max(900);

export const Enter = z.enum(["mask", "wipe", "slide", "stamp", "type", "fade", "pop"]);
export type Enter = z.infer<typeof Enter>;

/** Everything that makes one look: colour, type, shape, texture, and how things move. */
export const Theme = z.strictObject({
  name: z.string().min(1).max(40),
  /** One line that tells a person or a model when to choose it. */
  goodFor: z.string().max(160).default(""),
  colors: z.strictObject({
    base: PaletteInput,
    /** Grounds for variety between clips. Made from `base` when missing. */
    alt: PaletteInput.optional(),
    accent: PaletteInput.optional(),
  }),
  fonts: z.strictObject({
    display: z.strictObject({
      family: Family,
      weight: Weight.default(800),
      uppercase: z.boolean().default(false),
      /** Letter spacing in ems. */
      tracking: z.number().min(-0.1).max(0.2).default(0),
    }),
    text: z.strictObject({ family: Family, weight: Weight.default(500) }),
    mono: z.strictObject({ family: Family }).default({ family: "Overpass Mono" }),
  }),
  shape: z
    .strictObject({
      /** Corner radius and line width, in pixels on a 1080 px short side. */
      radius: z.number().min(0).max(80).default(0),
      line: z.number().min(1).max(24).default(4),
      /** 0 is a ruler, 1 is a shaky hand. */
      rough: z.number().min(0).max(1).default(0),
    })
    .prefault({}),
  texture: z.enum(["none", "grain", "fibre", "grid", "vignette"]).default("none"),
  art: z
    .enum(["none", "press", "route", "botanic", "discs", "ticks", "orbit", "hills", "burst"])
    .default("none"),
  motion: z
    .strictObject({
      /** Multiplies every length: under 1 is snappier. */
      tempo: z.number().min(0.4).max(2.5).default(1),
      ease: z.enum(["out", "soft", "inOut", "back", "spring"]).default("out"),
      /** Ways for titles to arrive, chosen by seed. */
      enter: z.array(Enter).min(1).max(4).default(["mask"]),
      /** Hold each drawing for a few frames, like cut-out animation. */
      stepFps: z.number().min(6).max(24).optional(),
    })
    .prefault({}),
  emphasis: z.enum(["marker", "plate", "underline", "offset", "bracket", "color"]).default("color"),
  /** How people and places are drawn. */
  cartoon: z
    .strictObject({
      /** Outline width in pixels on a 1080 px short side. 0 is flat cut paper. */
      outline: z.number().min(0).max(16).default(0),
      shading: z.enum(["none", "soft", "dots"]).default("soft"),
    })
    .prefault({}),
});
export type Theme = z.infer<typeof Theme>;
export type Ground = "base" | "alt" | "accent" | "none";

function complete(input: z.infer<typeof PaletteInput>): Palette {
  const surface = input.surface ?? mix(input.bg, input.ink, 0.07);
  return {
    bg: input.bg,
    surface,
    ink: readable(input.ink, [input.bg, surface]),
    muted: readable(input.muted ?? mix(input.ink, input.bg, 0.35), [input.bg, surface]),
    accent: input.accent,
    accentText: readable(input.accent, [input.bg, surface], 3.1),
    onAccent: readable(input.onAccent ?? input.bg, [input.accent]),
    accent2: input.accent2 ?? mix(input.accent, input.ink, 0.45),
  };
}

/** The full palette for a ground. Missing colours are worked out so that text stays readable. */
export function paletteFor(theme: Theme, ground: Ground): Palette {
  const { base, alt, accent } = theme.colors;
  if (ground === "alt")
    return complete(alt ?? { bg: base.ink, ink: base.bg, accent: base.accent2 ?? base.accent });
  if (ground === "accent")
    return complete(
      accent ?? {
        bg: base.accent,
        ink: base.onAccent ?? base.bg,
        accent: base.accent2 ?? base.ink,
      },
    );
  return complete(base);
}

const palette = (row: string): z.input<typeof PaletteInput> => {
  const [bg, surface, ink, muted, accent, onAccent, accent2] = row.split(" ") as string[];
  return { bg: bg!, surface, ink: ink!, muted, accent: accent!, onAccent, accent2 };
};

const builtIn: z.input<typeof Theme>[] = [
  {
    name: "newsprint",
    goodFor:
      "Investigations, history, news, politics. Printed paper, halftone dots, yellow marker.",
    colors: {
      base: palette("#dadcd6 #ecede8 #15181a #4c5255 #b0201c #ffffff #ffd21f"),
      alt: palette("#15181a #23282b #ecede8 #a9afb0 #ffd21f #15181a #e8564f"),
      accent: palette("#ffd21f #ffe372 #15181a #4d4310 #15181a #ffd21f #b0201c"),
    },
    fonts: {
      display: { family: "Besley", weight: 900, tracking: -0.02 },
      text: { family: "Libre Franklin", weight: 500 },
    },
    shape: { radius: 0, line: 6, rough: 0.12 },
    texture: "grain",
    art: "press",
    motion: { tempo: 1, ease: "out", enter: ["mask", "wipe", "stamp"], stepFps: 12 },
    emphasis: "marker",
    cartoon: { outline: 0, shading: "dots" },
  },
  {
    name: "signal",
    goodFor: "How-to, processes, travel, city, policy. Transit-map lines, bold flat signs.",
    colors: {
      base: palette("#ffffff #edeff2 #0b0b0c #565b63 #0a54c9 #ffffff #f7b500"),
      alt: palette("#0a3b8f #0e45a5 #ffffff #bfd2f5 #f7b500 #0b0b0c #ffffff"),
      accent: palette("#f7b500 #ffd155 #0b0b0c #4f3b00 #0b0b0c #f7b500 #0a3b8f"),
    },
    fonts: {
      display: { family: "Overpass", weight: 900, tracking: -0.025 },
      text: { family: "Overpass", weight: 600 },
    },
    shape: { radius: 14, line: 12 },
    art: "route",
    motion: { tempo: 0.9, ease: "inOut", enter: ["slide", "wipe"] },
    emphasis: "plate",
    cartoon: { outline: 0, shading: "none" },
  },
  {
    name: "herbarium",
    goodFor:
      "Science, nature, health, food, calm explainers. Botanical line drawing on deep green.",
    colors: {
      base: palette("#12382c #1c4b3c #f0f3df #a9c2ac #ff9a7b #12382c #e3c766"),
      alt: palette("#e4ead0 #f3f6e6 #12382c #4a6656 #a93a22 #ffffff #c99a1e"),
      accent: palette("#ff9a7b #ffb9a2 #12382c #5b3227 #12382c #ff9a7b #f0f3df"),
    },
    fonts: {
      display: { family: "Young Serif", weight: 400, tracking: -0.01 },
      text: { family: "Karla", weight: 500 },
    },
    shape: { radius: 6, line: 4, rough: 0.35 },
    texture: "fibre",
    art: "botanic",
    motion: { tempo: 1.2, ease: "soft", enter: ["mask", "fade"] },
    emphasis: "underline",
    cartoon: { outline: 0, shading: "soft" },
  },
  {
    name: "riso",
    goodFor:
      "Short vertical videos, culture, education, launches. Two loud inks printed off-register.",
    colors: {
      base: palette("#f6f4fa #ece9f5 #1f2a9c #5a60a8 #cf0e55 #ffffff #ff7fa8"),
      alt: palette("#1f2a9c #2e3ab8 #f6f4fa #c3c8f5 #ff9dbb #1f2a9c #ffffff"),
      accent: palette("#ff7fa8 #ffa6c2 #171f7a #3d2a6b #171f7a #ffffff #f6f4fa"),
    },
    fonts: {
      display: { family: "Bricolage Grotesque", weight: 800, tracking: -0.035 },
      text: { family: "Figtree", weight: 600 },
    },
    shape: { radius: 40, line: 8 },
    texture: "grain",
    art: "discs",
    motion: { tempo: 0.8, ease: "back", enter: ["pop", "slide", "stamp"] },
    emphasis: "offset",
    cartoon: { outline: 0, shading: "dots" },
  },
  {
    name: "bench",
    goodFor: "Software, engineering, finance, reviews. Instrument panels, rulers, monospace.",
    colors: {
      base: palette("#c9cec8 #dde1db #161a18 #434a46 #9a2d00 #ffffff #2c5e57"),
      alt: palette("#1d2621 #2a352f #d9e8c4 #93a68a #ff8a3d #1d2621 #7fc6b8"),
      accent: palette("#e8590c #ff7a33 #120a05 #2e1405 #120a05 #ffffff #ffe3d1"),
    },
    fonts: {
      display: { family: "Martian Mono", weight: 700, tracking: -0.06 },
      text: { family: "Rethink Sans", weight: 500 },
    },
    shape: { radius: 8, line: 3 },
    texture: "grid",
    art: "ticks",
    motion: { tempo: 0.85, ease: "out", enter: ["type", "wipe"] },
    emphasis: "bracket",
    cartoon: { outline: 4, shading: "none" },
  },
  {
    name: "nocturne",
    goodFor: "Documentary, biography, essays, true stories. Dark, slow, cinematic, lots of air.",
    colors: {
      base: palette("#24090f #38121a #f3e4d3 #bf9f91 #e2a93f #24090f #c8573f"),
      alt: palette("#0e1416 #1a2326 #efe6da #9aa5a5 #e2a93f #0e1416 #7fa8a3"),
      accent: palette("#e2a93f #efc374 #24090f #5a3410 #24090f #e2a93f #f3e4d3"),
    },
    fonts: {
      display: { family: "Gloock", weight: 400 },
      text: { family: "Albert Sans", weight: 400 },
    },
    shape: { radius: 0, line: 2 },
    texture: "vignette",
    art: "orbit",
    motion: { tempo: 1.4, ease: "soft", enter: ["fade", "mask"] },
    emphasis: "color",
    cartoon: { outline: 0, shading: "soft" },
  },
  {
    name: "storybook",
    goodFor:
      "Illustrated stories, kids, folk tales, friendly explainers. Layered cut paper, soft light.",
    colors: {
      base: palette("#fbe3b6 #fff3d9 #3b2447 #6e4f6b #c9372f #ffffff #2f8f83"),
      alt: palette("#27385f #35497a #fff0d2 #b9c3e0 #ffb84d #27385f #ef6f5e"),
      accent: palette("#f2784b #ff9a70 #2f1836 #55263a #2f1836 #ffe3b8 #ffd36b"),
    },
    fonts: {
      display: { family: "Grandstander", weight: 800, tracking: -0.02 },
      text: { family: "Baloo 2", weight: 600 },
    },
    shape: { radius: 28, line: 6, rough: 0.15 },
    texture: "fibre",
    art: "hills",
    motion: { tempo: 1, ease: "back", enter: ["pop", "mask"] },
    emphasis: "underline",
    cartoon: { outline: 0, shading: "soft" },
  },
  {
    name: "inkwell",
    goodFor:
      "Animated storytelling, comedy, commentary. Thick ink outlines, flat colour, wobbly lines.",
    colors: {
      base: palette("#fdf6e3 #ffffff #17130f #5b5248 #e4312b #ffffff #35a7e0"),
      alt: palette("#35a7e0 #6cc3ee #17130f #13384a #fff04a #17130f #ffffff"),
      accent: palette("#ffd23f #ffe27a #17130f #574307 #17130f #ffd23f #e4312b"),
    },
    fonts: {
      display: { family: "Caveat Brush", weight: 400 },
      text: { family: "Patrick Hand", weight: 400 },
    },
    shape: { radius: 22, line: 8, rough: 0.55 },
    art: "burst",
    motion: { tempo: 0.85, ease: "spring", enter: ["pop", "stamp"] },
    emphasis: "marker",
    cartoon: { outline: 7, shading: "none" },
  },
];

export const THEMES: Record<string, Theme> = Object.fromEntries(
  builtIn.map((theme) => [theme.name, Theme.parse(theme)]),
);

export type ThemeRef = string | z.input<typeof Theme>;

const resolved = new WeakMap<object, Theme>();

export function resolveTheme(ref: ThemeRef): Theme {
  if (typeof ref === "string") return THEMES[ref] ?? THEMES.newsprint!;
  let theme = resolved.get(ref);
  if (!theme) {
    theme = Theme.parse(ref);
    resolved.set(ref, theme);
  }
  return theme;
}

/** Font names a graphic needs, for loading them first. */
export function graphicFonts(graphic: Record<string, unknown>): string[] {
  const { theme } = graphic;
  const found = typeof theme === "string" ? THEMES[theme] : Theme.safeParse(theme).data;
  const { display, text, mono } = (found ?? THEMES.newsprint!).fonts;
  if (typeof graphic.template === "string" && graphic.template.startsWith("collage"))
    return ["Anton", "Instrument Serif", mono.family];
  return [display.family, text.family, mono.family];
}
