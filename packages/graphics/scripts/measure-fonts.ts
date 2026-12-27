/** Writes src/widths.json, the letter widths lint uses when it has no canvas. */
import { writeFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { cssFont } from "@picassio/render/fonts";
import { registerFonts } from "@picassio/render/node";
import { THEMES } from "../src/index.ts";
import { fontFor } from "../src/type.ts";

registerFonts();
const ctx = createCanvas(10, 10).getContext("2d");
const widths: Record<string, number[]> = {};
for (const theme of Object.values(THEMES))
  for (const role of ["title", "body", "code"] as const) {
    const font = fontFor(theme, role);
    ctx.font = cssFont("a", font.family, font.weight, 1000);
    widths[font.family] ??= Array.from({ length: 95 }, (_, i) =>
      Math.round(ctx.measureText(String.fromCharCode(32 + i)).width),
    );
  }
writeFileSync(new URL("../src/widths.json", import.meta.url), `${JSON.stringify(widths)}\n`);
