import "@fontsource-variable/albert-sans";
import "@fontsource-variable/baloo-2";
import "@fontsource-variable/besley";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/figtree";
import "@fontsource-variable/grandstander";
import "@fontsource-variable/karla";
import "@fontsource-variable/libre-franklin";
import "@fontsource-variable/martian-mono";
import "@fontsource-variable/noto-sans-devanagari";
import "@fontsource-variable/overpass";
import "@fontsource-variable/overpass-mono";
import "@fontsource-variable/rethink-sans";
import "@fontsource/caveat-brush";
import "@fontsource/gloock";
import "@fontsource/patrick-hand";
import "@fontsource/young-serif";
import { resolveTheme, type ThemeRef } from "./theme.ts";
import { cssFont, fontFor } from "./type.ts";

/** Browser only. Wait for this before the first frame, or text is measured in the wrong font. */
export async function loadGraphicFonts(ref: ThemeRef): Promise<void> {
  const theme = resolveTheme(ref);
  const fonts = (["title", "body", "code"] as const).map((role) => fontFor(theme, role));
  await Promise.all(fonts.map((font) => document.fonts.load(cssFont(font, 40), "Agłअक")));
}
