import type { ProjectDoc } from "@picassio/core";
import { graphicFonts } from "@picassio/graphics/theme";
import { captionStyleOf } from "./captions.ts";
import { clearTextCaches } from "./text-cache.ts";

export interface FontFile {
  /** Name to use in `ctx.font`. */
  family: string;
  /** Name people pick and `TextStyle.font` stores. Files of one design share it. */
  name: string;
  /** Range for `@font-face`. It is always the full range, so no browser fakes a bold. */
  weight: string;
  style: "normal";
  url: string;
  /** Set on fonts that fill in for scripts the picked font lacks. */
  script?: RegExp;
}

// Each `new URL` stays a literal so that web bundlers find the file.
const design = (family: string, url: URL, name = family): FontFile => ({
  family,
  name,
  weight: "100 900",
  style: "normal",
  url: url.href,
});
const script = (family: string, chars: RegExp, url: URL): FontFile => ({
  ...design(family, url),
  script: chars,
});

/** Every font a project can use. All are under the SIL Open Font License. */
export const FONTS: readonly FontFile[] = [
  design("Inter", new URL("../fonts/inter.woff2", import.meta.url)),
  design("Montserrat", new URL("../fonts/montserrat.woff2", import.meta.url)),
  // The Node canvas cannot pick between files of one family, so each weight is its own family.
  design("Poppins Medium", new URL("../fonts/poppins-medium.woff2", import.meta.url), "Poppins"),
  design("Poppins Bold", new URL("../fonts/poppins-bold.woff2", import.meta.url), "Poppins"),
  design("Poppins Black", new URL("../fonts/poppins-black.woff2", import.meta.url), "Poppins"),
  design("Nunito", new URL("../fonts/nunito.woff2", import.meta.url)),
  design("Space Grotesk", new URL("../fonts/space-grotesk.woff2", import.meta.url)),
  design("Oswald", new URL("../fonts/oswald.woff2", import.meta.url)),
  design("Anton", new URL("../fonts/anton.woff2", import.meta.url)),
  design("Bebas Neue", new URL("../fonts/bebas-neue.woff2", import.meta.url)),
  design("Bangers", new URL("../fonts/bangers.woff2", import.meta.url)),
  design("Fraunces", new URL("../fonts/fraunces.woff2", import.meta.url)),
  design("Instrument Serif", new URL("../fonts/instrument-serif.woff2", import.meta.url)),
  design("Caveat", new URL("../fonts/caveat.woff2", import.meta.url)),
  design("JetBrains Mono", new URL("../fonts/jetbrains-mono.woff2", import.meta.url)),
  design("Besley", new URL("../fonts/besley.woff2", import.meta.url)),
  design("Bricolage Grotesque", new URL("../fonts/bricolage-grotesque.woff2", import.meta.url)),
  design("Overpass", new URL("../fonts/overpass.woff2", import.meta.url)),
  design("Young Serif", new URL("../fonts/young-serif.woff2", import.meta.url)),
  design("Gloock", new URL("../fonts/gloock.woff2", import.meta.url)),
  design("Grandstander", new URL("../fonts/grandstander.woff2", import.meta.url)),
  design("Baloo 2", new URL("../fonts/baloo-2.woff2", import.meta.url)),
  design("Caveat Brush", new URL("../fonts/caveat-brush.woff2", import.meta.url)),
  design("Patrick Hand", new URL("../fonts/patrick-hand.woff2", import.meta.url)),
  design("Libre Franklin", new URL("../fonts/libre-franklin.woff2", import.meta.url)),
  design("Figtree", new URL("../fonts/figtree.woff2", import.meta.url)),
  design("Karla", new URL("../fonts/karla.woff2", import.meta.url)),
  design("Albert Sans", new URL("../fonts/albert-sans.woff2", import.meta.url)),
  design("Rethink Sans", new URL("../fonts/rethink-sans.woff2", import.meta.url)),
  design("Martian Mono", new URL("../fonts/martian-mono.woff2", import.meta.url)),
  design("Overpass Mono", new URL("../fonts/overpass-mono.woff2", import.meta.url)),
  script(
    "Noto Sans Devanagari",
    /\p{Script=Devanagari}/u,
    new URL("../fonts/noto-sans-devanagari.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Tamil",
    /\p{Script=Tamil}/u,
    new URL("../fonts/noto-sans-tamil.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Telugu",
    /\p{Script=Telugu}/u,
    new URL("../fonts/noto-sans-telugu.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Kannada",
    /\p{Script=Kannada}/u,
    new URL("../fonts/noto-sans-kannada.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Malayalam",
    /\p{Script=Malayalam}/u,
    new URL("../fonts/noto-sans-malayalam.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Bengali",
    /\p{Script=Bengali}/u,
    new URL("../fonts/noto-sans-bengali.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Gujarati",
    /\p{Script=Gujarati}/u,
    new URL("../fonts/noto-sans-gujarati.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Gurmukhi",
    /\p{Script=Gurmukhi}/u,
    new URL("../fonts/noto-sans-gurmukhi.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Oriya",
    /\p{Script=Oriya}/u,
    new URL("../fonts/noto-sans-oriya.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Arabic",
    /\p{Script=Arabic}/u,
    new URL("../fonts/noto-sans-arabic.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Hebrew",
    /\p{Script=Hebrew}/u,
    new URL("../fonts/noto-sans-hebrew.woff2", import.meta.url),
  ),
  script(
    "Noto Sans Thai",
    /\p{Script=Thai}/u,
    new URL("../fonts/noto-sans-thai.woff2", import.meta.url),
  ),
  script(
    "Noto Color Emoji",
    /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u,
    new URL("../fonts/noto-color-emoji.woff2", import.meta.url),
  ),
];

/** Names to offer in a font menu. */
export const FONT_NAMES: readonly string[] = [
  ...new Set(FONTS.filter((f) => !f.script).map((f) => f.name)),
];

/** The file for a style, or Inter when the project names a font we do not have. */
function designFont(name: string, weight: number): FontFile {
  const files = FONTS.filter((f) => !f.script && f.name === name);
  if (files.length === 3) return files[weight < 600 ? 0 : weight < 800 ? 1 : 2]!;
  return files[0] ?? FONTS[0]!;
}

/** Files needed to draw this text in this font, in the order they are tried. */
export const fontsFor = (text: string, name: string, weight: number): FontFile[] => [
  designFont(name, weight),
  ...FONTS.filter((f) => f.script?.test(text)),
];

/** Value for `ctx.font`, with a font for every script in the text. */
export const cssFont = (text: string, name: string, weight: number, size: number) =>
  `${weight} ${size}px ${fontsFor(text, name, weight)
    .map((f) => `"${f.family}"`)
    .join(", ")}, sans-serif`;

/** Files to load before drawing a project. */
export function fontsUsed(doc: ProjectDoc): FontFile[] {
  const used = new Set<FontFile>();
  const add = (text: string, name: string, weight: number) => {
    for (const font of fontsFor(text, name, weight)) used.add(font);
  };
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.type === "text") {
        add(clip.text, clip.style.font, clip.style.weight);
      } else if (clip.type === "caption") {
        const { font, weight } = captionStyleOf(track).text;
        add(clip.words.map((w) => w.text).join(" "), font, weight);
      } else if (clip.type === "graphic") {
        const fields = JSON.stringify(clip.graphic);
        for (const name of graphicFonts(clip.graphic)) add(fields, name, 400);
      }
    }
  }
  return [...used];
}

const loads = new Map<string, Promise<unknown>>();

/** Browser only. Loads fonts once each; draw again when it resolves. In Node use `registerFonts`. */
export async function loadFonts(fonts: readonly FontFile[] = FONTS): Promise<void> {
  // A worker has its own set of fonts.
  const available = ("document" in globalThis ? document : globalThis) as unknown as {
    fonts: Set<FontFace>;
  };
  const added = fonts.filter((f) => !loads.has(f.family));
  for (const font of added) {
    const face = new FontFace(font.family, `url(${JSON.stringify(font.url)})`, {
      weight: font.weight,
      style: font.style,
    });
    const load = face.load().then(
      () => available.fonts.add(face),
      (error) => {
        loads.delete(font.family);
        throw error;
      },
    );
    loads.set(font.family, load);
  }
  await Promise.all(fonts.map((f) => loads.get(f.family)));
  if (added.length) clearTextCaches();
}
