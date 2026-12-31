import type { Clip, ProjectDoc } from "@picassio/core";
import { graphicFonts } from "@picassio/graphics/theme";
import { captionStyleOf } from "./captions.ts";
import { EAST, hasEastLetter, lettersFor, type Region, regionOf } from "./east.ts";
import { clearTextCaches } from "./text-cache.ts";

export interface FontFile {
  /** Name to use in `ctx.font`. */
  family: string;
  /** Name people pick and `TextStyle.font` stores. Files of one design share it. */
  name: string;
  /**
   * Height of an H, as a part of the font size. Node rounds what it measures, which can put a line one
   * pixel lower than in a browser. 0 on fonts that only fill in.
   */
  capHeight: number;
  /** Range for `@font-face`. It is always the full range, so no browser fakes a bold. */
  weight: string;
  style: "normal";
  url: string;
  /** Set on fonts that fill in for scripts the picked font lacks. */
  script?: RegExp;
  /** Set on Hindi fonts that go with some designs only. See `HINDI`. */
  companion?: true;
  /** Set on the fonts that share Han letters. The text decides which of them is used. */
  region?: Region;
}

// Each `new URL` stays a literal so that web bundlers find the file.
const design = (family: string, capHeight: number, url: URL, name = family): FontFile => ({
  family,
  capHeight,
  name,
  weight: "100 900",
  style: "normal",
  url: url.href,
});
const script = (family: string, chars: RegExp, url: URL): FontFile => ({
  ...design(family, 0, url),
  script: chars,
});
const DEVANAGARI = /\p{Script=Devanagari}/u;
const hindi = (family: string, url: URL): FontFile => ({
  ...script(family, DEVANAGARI, url),
  companion: true,
});
const east = (region: Region, url: URL): FontFile => ({
  ...script(`Noto Sans ${region.toUpperCase()}`, EAST, url),
  region,
});

/** Every font a project can use. All are under the SIL Open Font License. */
export const FONTS: readonly FontFile[] = [
  design("Inter", 0.728, new URL("../fonts/inter.woff2", import.meta.url)),
  design("Montserrat", 0.7, new URL("../fonts/montserrat.woff2", import.meta.url)),
  // The Node canvas cannot pick between files of one family, so each weight is its own family.
  design(
    "Poppins Medium",
    0.695,
    new URL("../fonts/poppins-medium.woff2", import.meta.url),
    "Poppins",
  ),
  design("Poppins Bold", 0.702, new URL("../fonts/poppins-bold.woff2", import.meta.url), "Poppins"),
  design(
    "Poppins Black",
    0.708,
    new URL("../fonts/poppins-black.woff2", import.meta.url),
    "Poppins",
  ),
  design("Nunito", 0.712, new URL("../fonts/nunito.woff2", import.meta.url)),
  design("Space Grotesk", 0.7, new URL("../fonts/space-grotesk.woff2", import.meta.url)),
  design("Oswald", 0.81, new URL("../fonts/oswald.woff2", import.meta.url)),
  design("Anton", 0.859, new URL("../fonts/anton.woff2", import.meta.url)),
  design("Bebas Neue", 0.7, new URL("../fonts/bebas-neue.woff2", import.meta.url)),
  design("Bangers", 0.74, new URL("../fonts/bangers.woff2", import.meta.url)),
  design("Fraunces", 0.7, new URL("../fonts/fraunces.woff2", import.meta.url)),
  design("Instrument Serif", 0.72, new URL("../fonts/instrument-serif.woff2", import.meta.url)),
  design("Caveat", 0.701, new URL("../fonts/caveat.woff2", import.meta.url)),
  design("JetBrains Mono", 0.73, new URL("../fonts/jetbrains-mono.woff2", import.meta.url)),
  design("Besley", 0.75, new URL("../fonts/besley.woff2", import.meta.url)),
  design(
    "Bricolage Grotesque",
    0.66,
    new URL("../fonts/bricolage-grotesque.woff2", import.meta.url),
  ),
  design("Overpass", 0.7, new URL("../fonts/overpass.woff2", import.meta.url)),
  design("Young Serif", 0.75, new URL("../fonts/young-serif.woff2", import.meta.url)),
  design("Gloock", 0.75, new URL("../fonts/gloock.woff2", import.meta.url)),
  design("Grandstander", 0.652, new URL("../fonts/grandstander.woff2", import.meta.url)),
  design("Baloo 2", 0.613, new URL("../fonts/baloo-2.woff2", import.meta.url)),
  design("Caveat Brush", 0.66, new URL("../fonts/caveat-brush.woff2", import.meta.url)),
  design("Patrick Hand", 0.662, new URL("../fonts/patrick-hand.woff2", import.meta.url)),
  design("Libre Franklin", 0.742, new URL("../fonts/libre-franklin.woff2", import.meta.url)),
  design("Figtree", 0.7, new URL("../fonts/figtree.woff2", import.meta.url)),
  design("Karla", 0.628, new URL("../fonts/karla.woff2", import.meta.url)),
  design("Albert Sans", 0.7, new URL("../fonts/albert-sans.woff2", import.meta.url)),
  design("Rethink Sans", 0.7, new URL("../fonts/rethink-sans.woff2", import.meta.url)),
  design("Martian Mono", 0.8, new URL("../fonts/martian-mono.woff2", import.meta.url)),
  design("Overpass Mono", 0.7, new URL("../fonts/overpass-mono.woff2", import.meta.url)),
  script(
    "Noto Sans Devanagari",
    DEVANAGARI,
    new URL("../fonts/noto-sans-devanagari.woff2", import.meta.url),
  ),
  // Made by scripts/hindi-fonts.py.
  hindi("Noto Serif Devanagari", new URL("../fonts/noto-serif-devanagari.woff2", import.meta.url)),
  hindi("Kalam Regular", new URL("../fonts/kalam-regular.woff2", import.meta.url)),
  hindi("Kalam Bold", new URL("../fonts/kalam-bold.woff2", import.meta.url)),
  hindi("Khand Bold", new URL("../fonts/khand-bold.woff2", import.meta.url)),
  hindi(
    "Poppins Devanagari Medium",
    new URL("../fonts/poppins-devanagari-medium.woff2", import.meta.url),
  ),
  hindi(
    "Poppins Devanagari Bold",
    new URL("../fonts/poppins-devanagari-bold.woff2", import.meta.url),
  ),
  hindi(
    "Poppins Devanagari Black",
    new URL("../fonts/poppins-devanagari-black.woff2", import.meta.url),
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
  east("sc", new URL("../fonts/noto-sans-sc.woff2", import.meta.url)),
  east("tc", new URL("../fonts/noto-sans-tc.woff2", import.meta.url)),
  east("jp", new URL("../fonts/noto-sans-jp.woff2", import.meta.url)),
  east("kr", new URL("../fonts/noto-sans-kr.woff2", import.meta.url)),
  script(
    "Noto Sans Symbols",
    /[\u2669-\u266f]/u,
    new URL("../fonts/noto-sans-symbols.woff2", import.meta.url),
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
export function designFont(name: string, weight: number): FontFile {
  const files = FONTS.filter((f) => !f.script && f.name === name);
  if (files.length === 3) return files[weight < 600 ? 0 : weight < 800 ? 1 : 2]!;
  return files[0] ?? FONTS[0]!;
}

/** Hindi letters of the same character as a design. The other designs get Noto Sans. */
const HINDI: Record<string, string> = {
  ...{ Besley: "Noto Serif Devanagari", Fraunces: "Noto Serif Devanagari" },
  ...{ "Instrument Serif": "Noto Serif Devanagari", "Young Serif": "Noto Serif Devanagari" },
  Gloock: "Noto Serif Devanagari",
  ...{ Anton: "Khand Bold", "Bebas Neue": "Khand Bold", Oswald: "Khand Bold" },
  ...{ Caveat: "Kalam Regular", "Caveat Brush": "Kalam Bold", "Patrick Hand": "Kalam Regular" },
  ...{ Nunito: "Baloo 2", Grandstander: "Baloo 2", Bangers: "Baloo 2", "Baloo 2": "Baloo 2" },
  "Poppins Medium": "Poppins Devanagari Medium",
  "Poppins Bold": "Poppins Devanagari Bold",
  "Poppins Black": "Poppins Devanagari Black",
};
/** Letters of old texts and small languages, which only the Noto fonts have. */
const RARE_HINDI =
  /[\u0900\u0904\u090e\u0912\u0929\u0934\u093a\u093b\u0946\u094a\u094e\u094f\u0951-\u0957\u095f\u0962\u0963\u0971\u0973-\u097f]/u;
/** Designs without a rupee sign. That of Gloock was cut out: its lines are too thin to be seen. */
const NO_RUPEE = new Set([
  ...["Besley", "Instrument Serif", "JetBrains Mono", "Karla", "Martian Mono", "Patrick Hand"],
  ...["Rethink Sans", "Young Serif", "Gloock"],
]);

function hindiFor(family: string, text: string): FontFile {
  const wanted = RARE_HINDI.test(text) ? undefined : HINDI[family];
  return FONTS.find((f) => f.family === (wanted ?? "Noto Sans Devanagari"))!;
}

/**
 * How bold a design looks that comes in one weight only. What another font fills in has to look so
 * too, whatever weight was asked for.
 */
const LOOKS: Record<string, number> = {
  ...{ Anton: 900, "Bebas Neue": 800, Bangers: 800, "Young Serif": 600, Gloock: 700 },
  ...{ "Caveat Brush": 800, "Patrick Hand": 500, "Instrument Serif": 400 },
  ...{ "Poppins Medium": 500, "Poppins Bold": 700, "Poppins Black": 900 },
};

/** Signs, and anything past plain Western letters. Many designs lack these, and Inter has them. */
const BEYOND_BASIC = /[\u00a0-\u00bf\u00d7\u00f7\u0100-\u02ff\u0370-\u052f\u1e00-\u2bff]/u;

/**
 * Files needed to draw this text in this font, in the order they are tried. Those that a browser
 * loads in slices come with the letters they draw, the others with "".
 */
export function fontNeeds(
  text: string,
  name: string,
  weight: number,
  region?: Region,
): [FontFile, string][] {
  const { family } = designFont(name, weight);
  const needs = new Map<FontFile, string>([[designFont(name, weight), ""]]);
  const hasHindi = DEVANAGARI.test(text);
  // The rupee sign of a companion looks more like the design than that of Inter.
  const signs = text.includes("₹") && NO_RUPEE.has(family) && family in HINDI;
  if (hasHindi || signs) needs.set(hindiFor(family, text), "");
  if (BEYOND_BASIC.test(text)) needs.set(FONTS[0]!, "");
  for (const [r, letters] of lettersFor(text, region)) {
    needs.set(FONTS.find((f) => f.region === r)!, letters);
  }
  for (const font of FONTS) {
    if (!font.region && font.script !== DEVANAGARI && font.script?.test(text)) needs.set(font, "");
  }
  return [...needs];
}

/** Characters no font has, besides those `hasEastLetter` knows: all that the files were cut down to. */
const MISSING =
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: marks are meant to be tested by themselves
  /[^\p{Cc}\u0020-\u0148\u014a-\u01c3\u01c5-\u024f\u0259\u02bb\u02bc\u02c6\u02da\u02dc\u0374-\u0376\u037a-\u037f\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u03d7\u03dc\u03dd\u03f0-\u03f6\u03f9\u03fa\u03fc-\u0479\u0480-\u049d\u04a0-\u04ff\u052f\u0590-\u06ff\u0750-\u077f\u08a0-\u08ff\u0900-\u0d7f\u0e00-\u0e7f\u1e80-\u1e85\u1e9e\u1ea0-\u1ef9\u2000-\u2055\u2057\u205f-\u2071\u2074-\u2079\u20a0-\u20af\u20b1-\u20b5\u20b8-\u20ba\u20bc-\u20bf\u20e3\u2113\u2116\u2122\u2190-\u2199\u21e7\u2202\u2205\u2206\u220f\u2211\u2212\u221a\u221e\u222b\u2236\u2248\u2260\u2264\u2265\u2295-\u2298\u2318\u2460-\u2468\u25a0-\u25a2\u25aa\u25b2\u25b3\u25b6\u25b7\u25ba-\u25bd\u25c0\u25c1\u25c4-\u25c7\u25ca\u25cb\u25cf\u2605\u2606\u263c\u2661\u2669-\u266f\u2713\u2717\u2756\u2780-\u2788\ufb01\ufb02\ufb1d-\ufdff\ufe00-\ufe0f\ufe70-\ufeff\p{Script=Inherited}\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Component}]/gu;

/**
 * Letters stored in parts, as one letter each: fonts have 한, not its three parts. Han letters that
 * Unicode would swap for a common form, such as 神, stay when a font has them: they are in names.
 */
const composed = (text: string) =>
  text
    .replace(/[^\uf900-\ufaff]+/g, (part) => part.normalize("NFC"))
    .replace(/[\uf900-\ufaff]/g, (c) => (hasEastLetter(c) ? c : c.normalize("NFC")));

/** The text without characters we have no font for, so no empty boxes are drawn. */
export const drawableText = (text: string) =>
  composed(text).replace(MISSING, (c) => (hasEastLetter(c) ? c : ""));

export interface MissingFont {
  clipId: string;
  /** For a message such as "Some Chinese text can't be shown". */
  language: string;
  characters: string;
}

/** Text that no font can draw. The preview and the export both leave it out, so tell people. */
export function missingFonts(doc: ProjectDoc): MissingFont[] {
  return doc.tracks.flatMap((track) =>
    track.clips.flatMap((clip) => {
      const found = textOf(clip)
        .match(MISSING)
        ?.filter((c) => !hasEastLetter(c));
      if (!found?.length) return [];
      const characters = [...new Set(found)].join("");
      return [{ clipId: clip.id, language: languageOf(characters), characters }];
    }),
  );
}

const texts = new WeakMap<Clip, string>();

/** What a clip says. Kept, because each step of a drag asks again and changes only a few clips. */
function textOf(clip: Clip): string {
  let text = texts.get(clip);
  if (text === undefined) {
    text = readText(clip);
    texts.set(clip, text);
  }
  return text;
}

function readText(clip: Clip): string {
  if (clip.type === "text") return composed(clip.text);
  if (clip.type === "caption") return composed(clip.words.map((w) => w.text).join(" "));
  return clip.type === "graphic" ? composed(JSON.stringify(clip.graphic)) : "";
}

function languageOf(text: string): string {
  if (/\p{Script=Hangul}/u.test(text)) return "Korean";
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "Japanese";
  if (/\p{Script=Han}/u.test(text)) return "Chinese";
  return "these characters";
}

const usualRegions = new WeakMap<ProjectDoc, Region | undefined>();

/** Whose letters a clip is drawn with, so that a Japanese video never shows a Chinese form. */
export function regionIn(doc: ProjectDoc, clip: Clip): Region | undefined {
  if (!usualRegions.has(doc)) {
    const all = doc.tracks.flatMap((track) => track.clips.map(textOf)).join(" ");
    usualRegions.set(doc, regionOf(all));
  }
  const usual = usualRegions.get(doc);
  return usual && regionOf(textOf(clip), usual);
}

/** Value for `ctx.font`, with a font for every script in the text. */
export const cssFont = (
  text: string,
  name: string,
  weight: number,
  size: number,
  region?: Region,
) =>
  `${LOOKS[designFont(name, weight).family] ?? weight} ${size}px ${fontNeeds(
    text,
    name,
    weight,
    region,
  )
    .map(([f]) => `"${f.family}"`)
    .join(", ")}, sans-serif`;

/** What to load before drawing a project, for `loadFonts`. */
export function projectFonts(doc: ProjectDoc): Map<FontFile, string> {
  // Looking for a font costs far more than reading the text, so clips that look alike ask once.
  const alike = new Map<string, { name: string; weight: number; region?: Region; text: string }>();
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      const text = textOf(clip);
      const region = regionIn(doc, clip);
      const add = (name: string, weight: number) => {
        const key = `${name} ${weight} ${region}`;
        const group = alike.get(key);
        if (group) group.text += ` ${text}`;
        else alike.set(key, { name, weight, region, text });
      };
      if (clip.type === "text") {
        add(clip.style.font, clip.style.weight);
      } else if (clip.type === "caption") {
        const { font, weight } = captionStyleOf(track).text;
        add(font, weight);
      } else if (clip.type === "graphic") {
        for (const name of graphicFonts(clip.graphic)) add(name, 400);
      }
    }
  }
  const needs = new Map<FontFile, string>();
  for (const { text, name, weight, region } of alike.values()) {
    for (const [font, letters] of fontNeeds(text, name, weight, region)) {
      needs.set(font, (needs.get(font) ?? "") + letters);
    }
  }
  return needs;
}

// A worker has its own set of fonts.
const available = () =>
  ("document" in globalThis ? document : (globalThis as unknown as Document)).fonts;
const loads = new Map<string, Promise<unknown>>();

/**
 * Browser only. Loads fonts once each, and of the large ones only the slices with these letters;
 * draw again when it resolves. In Node use `registerFonts`.
 */
export async function loadFonts(needs: Iterable<readonly [FontFile, string]>): Promise<void> {
  await Promise.all(
    Array.from(needs, ([font, letters]) =>
      font.region ? loadSlices(font, font.region, letters) : loadWhole(font),
    ),
  );
}

const loadWhole = (font: FontFile) => once(font.family, () => addFace(font, font.url));

async function addFace({ family, weight, style }: FontFile, url: string, unicodeRange?: string) {
  const face = new FontFace(family, `url(${JSON.stringify(url)})`, {
    weight,
    style,
    ...(unicodeRange && { unicodeRange }),
  });
  await face.load();
  available().add(face);
  clearTextCaches();
}

/** Runs it the first time only, unless it failed. */
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let running = loads.get(key) as Promise<T> | undefined;
  if (!running) {
    running = load().catch((error) => {
      loads.delete(key);
      throw error;
    });
    loads.set(key, running);
  }
  return running;
}

type Slice = [letters: string, file: URL];
// Each list is large, so it has a file of its own that only text in that language brings.
const SLICES: Record<Region, () => Promise<{ SLICES: Slice[] }>> = {
  sc: () => import("./slices/sc.ts"),
  tc: () => import("./slices/tc.ts"),
  jp: () => import("./slices/jp.ts"),
  kr: () => import("./slices/kr.ts"),
};

/** The slice of each letter. */
async function slicesByLetter(region: Region): Promise<Map<string, Slice>> {
  const found = new Map<string, Slice>();
  for (const slice of (await SLICES[region]()).SLICES) {
    for (const range of slice[0].split(",")) {
      const [first, last = first] = range.slice(2).split("-") as [string, string?];
      for (let code = Number.parseInt(first, 16); code <= Number.parseInt(last, 16); code++) {
        found.set(String.fromCodePoint(code), slice);
      }
    }
  }
  return found;
}

async function loadSlices(font: FontFile, region: Region, letters: string) {
  const byLetter = await once(`slices ${region}`, () => slicesByLetter(region));
  const needed = new Set(Array.from(letters, (letter) => byLetter.get(letter)!));
  // All are waited for, so that whoever draws again after a failure draws those that did load.
  const loaded = await Promise.allSettled(
    Array.from(needed, ([range, file]) => once(file.href, () => addFace(font, file.href, range))),
  );
  for (const slice of loaded) if (slice.status === "rejected") throw slice.reason;
}
