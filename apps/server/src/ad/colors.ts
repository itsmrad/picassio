import { luminance, readable } from "@picassio/graphics";

/** The look of an ad, taken from the pictures of what is sold. */
export type Feel = "warm" | "bold" | "clean";

const FONTS = {
  warm: { family: "Fraunces", weight: 700, tracking: -0.03 },
  bold: { family: "Anton", weight: 400, uppercase: true, tracking: 0 },
  clean: { family: "Bricolage Grotesque", weight: 800, tracking: -0.035 },
};
/** For pictures without a colour of their own. */
const USUAL_HUE = { warm: 28, bold: 350, clean: 215 };
const BINS = 36;

/** A theme for graphics in the colours of these pictures, given as RGB bytes. */
export function themeOf(pixels: Uint8Array, feel: Feel, accent?: string) {
  const { hue, second, richness, colourful, light } = coloursIn(pixels);
  const own = accent ? hsl(accent) : undefined;
  const h = own?.h ?? (colourful ? hue : USUAL_HUE[feel]);
  const s = own ? own.s : colourful ? richness : 0.6;
  const other = colourful && !own ? second : (h + 30) % 360;
  const loud = accent ?? hex(h, s, 0.53);
  const dark = hex(h, 0.45, 0.075);
  const pale = hex(h, 0.7, 0.94);
  const night = {
    bg: dark,
    ink: pale,
    accent: loud,
    onAccent: dark,
    accent2: hex(other, 0.55, 0.32),
  };
  const day = {
    bg: pale,
    ink: dark,
    accent: readable(hex(h, s, 0.36), ["#ffffff"]).slice(0, 7),
    onAccent: "#ffffff",
    accent2: hex(h, 0.75, 0.74),
  };
  const poster = { bg: loud, ink: dark, accent: dark, onAccent: pale, accent2: hex(h, s, 0.72) };
  return {
    name: "from the pictures",
    colors: { base: light ? day : night, alt: light ? night : day, accent: poster },
    fonts: { display: FONTS[feel], text: { family: "Figtree", weight: 600 } },
    shape: { radius: feel === "bold" ? 10 : 28, line: 6 },
    motion: { tempo: 0.75, ease: "back" as const, enter: ["mask" as const] },
  };
}

/** The dark one of the two grounds of a theme made here. */
export const nightOf = ({ colors }: ReturnType<typeof themeOf>) =>
  luminance(colors.base.bg) < luminance(colors.alt.bg) ? ("base" as const) : ("alt" as const);

/** The strongest colour, the strongest one that is clearly another, and whether the pictures are light. */
export function coloursIn(pixels: Uint8Array) {
  const weight = new Float64Array(BINS);
  const rich = new Float64Array(BINS);
  let sum = 0;
  let strong = 0;
  const count = Math.max(1, Math.floor(pixels.length / 3));
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const { h, s, l } = toHsl(pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255);
    sum += l;
    // Nearly black and nearly white have a hue that nobody sees.
    const seen = s * (1 - Math.abs(2 * l - 1));
    if (seen < 0.18) continue;
    strong++;
    const bin = Math.floor((h / 360) * BINS) % BINS;
    weight[bin]! += seen;
    rich[bin]! += seen * s;
  }
  const at = (i: number) => weight[(i + BINS) % BINS]!;
  const smooth = Array.from(weight, (w, i) => w + (at(i - 1) + at(i + 1)) / 2);
  const best = smooth.indexOf(Math.max(...smooth));
  const away = (i: number) => Math.min(Math.abs(i - best), BINS - Math.abs(i - best));
  const others = smooth.map((w, i) => (away(i) > 3 ? w : 0));
  const next = others.indexOf(Math.max(...others));
  const middle = (i: number) => ((i + 0.5) * 360) / BINS;
  return {
    hue: middle(best),
    /** How strong that colour is, kept away from grey and from neon. */
    richness: Math.max(0.45, Math.min(0.8, rich[best]! / Math.max(1e-6, weight[best]!))),
    second: others[next]! > smooth[best]! * 0.15 ? middle(next) : (middle(best) + 30) % 360,
    colourful: strong / count > 0.04,
    light: sum / count > 0.55,
  };
}

function toHsl(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

const hsl = (color: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255);
  return toHsl(r!, g!, b!);
};

function hex(h: number, s: number, l: number) {
  const a = s * Math.min(l, 1 - l);
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}
