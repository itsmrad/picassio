import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

/** Bundled families, all under the SIL Open Font License. */
export const FAMILIES: Record<string, string> = {
  "Albert Sans Variable": "@fontsource-variable/albert-sans",
  "Baloo 2 Variable": "@fontsource-variable/baloo-2",
  "Besley Variable": "@fontsource-variable/besley",
  "Bricolage Grotesque Variable": "@fontsource-variable/bricolage-grotesque",
  "Figtree Variable": "@fontsource-variable/figtree",
  "Grandstander Variable": "@fontsource-variable/grandstander",
  "Karla Variable": "@fontsource-variable/karla",
  "Libre Franklin Variable": "@fontsource-variable/libre-franklin",
  "Martian Mono Variable": "@fontsource-variable/martian-mono",
  "Noto Sans Devanagari Variable": "@fontsource-variable/noto-sans-devanagari",
  "Overpass Variable": "@fontsource-variable/overpass",
  "Overpass Mono Variable": "@fontsource-variable/overpass-mono",
  "Rethink Sans Variable": "@fontsource-variable/rethink-sans",
  "Caveat Brush": "@fontsource/caveat-brush",
  Gloock: "@fontsource/gloock",
  "Patrick Hand": "@fontsource/patrick-hand",
  "Young Serif": "@fontsource/young-serif",
};

/** Node only. Pass `GlobalFonts` from @napi-rs/canvas, once per process. */
export function registerGraphicFonts(registry: {
  registerFromPath(path: string, family: string): unknown;
}): void {
  for (const [family, name] of Object.entries(FAMILIES)) {
    const folder = join(dirname(require.resolve(`${name}/package.json`)), "files");
    const files = readdirSync(folder).filter((file) =>
      /-(latin|latin-ext|devanagari|vietnamese|cyrillic|greek)-(wght|400)-normal\.woff2$/.test(
        file,
      ),
    );
    if (!files.length) throw new Error(`No font files for ${family} in ${folder}`);
    // Latin goes last because the last file registered wins for shared characters.
    files.sort((a, b) => Number(a.includes("-latin-w")) - Number(b.includes("-latin-w")));
    for (const file of files) registry.registerFromPath(join(folder, file), family);
  }
}
