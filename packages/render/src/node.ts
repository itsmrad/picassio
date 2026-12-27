import { fileURLToPath } from "node:url";
import { GlobalFonts } from "@napi-rs/canvas";
import { FONTS } from "./fonts.ts";

let registered = false;

/** Makes the bundled fonts known to @napi-rs/canvas. Call it before the first `drawFrame`. */
export function registerFonts() {
  if (registered) return;
  for (const font of FONTS) {
    if (!GlobalFonts.registerFromPath(fileURLToPath(font.url), font.family)) {
      throw new Error(`The font file for ${font.family} is missing: ${font.url}`);
    }
  }
  registered = true;
}
