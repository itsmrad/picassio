/** Writes src/widths.json, the letter widths lint uses when it has no canvas. */
import { writeFileSync } from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { registerGraphicFonts } from "../src/fonts.node.ts";
import { THEMES } from "../src/index.ts";
import { cssFont, fontFor } from "../src/type.ts";

registerGraphicFonts(GlobalFonts);
const ctx = createCanvas(10, 10).getContext("2d");
const widths: Record<string, number[]> = {};
for (const theme of Object.values(THEMES))
  for (const role of ["title", "body", "code"] as const) {
    const font = fontFor(theme, role);
    ctx.font = cssFont(font, 1000);
    widths[font.family] ??= Array.from({ length: 95 }, (_, i) =>
      Math.round(ctx.measureText(String.fromCharCode(32 + i)).width),
    );
  }
writeFileSync(new URL("../src/widths.json", import.meta.url), `${JSON.stringify(widths)}\n`);
