/**
 * One still at the fullest moment of every template, with contents that are hard to lay out, in every shape.
 * Rows: a short text, long texts, the most entries, a word that cannot be broken.
 *   npm run shapes -- [template,...] [--variant name,...] [--out folder] [--captions] [--feed] [--old]
 * `--feed` adds 4 by 5. `--old` draws them as graphics from before `layout` look.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import { drawGraphic, LAYOUT, lintGraphic, parseGraphic, TEMPLATES, THEMES } from "../src/index.ts";
import { HARD } from "./hard-samples.ts";
import { picture } from "./samples.ts";

registerFonts();
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", default: "/tmp/picassio-shapes" },
    variant: { type: "string" },
    captions: { type: "boolean", default: false },
    feed: { type: "boolean", default: false },
    old: { type: "boolean", default: false },
  },
});
const { captions } = values;
/** Each shape at the size at which its texts look as they do on a phone. */
const SHAPES: [number, number, number][] = [
  [1080, 1920, 270],
  ...(values.feed ? [[1080, 1350, 288] as [number, number, number]] : []),
  [1080, 1080, 360],
  [1920, 1080, 640],
];
/** What the buttons of phone apps leave free of a tall picture: see covered.ts. */
const FREE = { top: 0.14, bottom: 0.65, left: 0.06, right: 0.85 };
const GAP = 8;
const ROW = 480;
const ids = positionals.length ? positionals.flatMap((p) => p.split(",")) : Object.keys(TEMPLATES);
const themes = Object.keys(THEMES);
mkdirSync(values.out, { recursive: true });

for (const id of ids) {
  const template = TEMPLATES[id]!;
  for (const variant of values.variant?.split(",") ?? Object.keys(template.variants)) {
    const kinds = Object.entries(HARD[id]!);
    const width = SHAPES.reduce((sum, [, , w]) => sum + w + GAP, -GAP);
    const sheet = createCanvas(width, kinds.length * (ROW + GAP) - GAP);
    const to = sheet.getContext("2d");
    to.fillStyle = "#777";
    to.fillRect(0, 0, sheet.width, sheet.height);
    kinds.forEach(([kind, content], row) => {
      const theme = themes[(Object.keys(TEMPLATES).indexOf(id) + row) % themes.length]!;
      const parsed = parseGraphic({
        template: id,
        variant,
        theme,
        content,
        seed: 1,
        look: row,
        layout: values.old ? 1 : LAYOUT,
      });
      if (!parsed.ok) throw new Error(`${id} ${kind}: ${parsed.problems.join("; ")}`);
      const { spec } = parsed;
      const durationMs = Math.round(template.idealMs(spec.content));
      let x = 0;
      for (const [w, h, shown] of SHAPES) {
        const canvas = createCanvas(w, h);
        const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
        if (id === "lowerThird") ctx.drawImage(picture("street")!.source, 0, 0, w, h);
        drawGraphic(ctx, spec, {
          localMs: durationMs - 300,
          durationMs,
          width: w,
          height: h,
          image: picture,
          captions,
        });
        for (const problem of lintGraphic(spec, { width: w, height: h, captions }))
          if (!/^durationMs|words are on screen/.test(problem))
            console.log(`${id}/${variant} ${kind} ${w}x${h}: ${problem}`);
        const y = row * (ROW + GAP);
        const high = (shown * h) / w;
        to.drawImage(canvas, x, y, shown, high);
        if (h > w * 1.5) {
          to.strokeStyle = "#ff00ff";
          to.setLineDash([3, 5]);
          const { left, right, top, bottom } = FREE;
          to.strokeRect(
            x + shown * left,
            y + high * top,
            shown * (right - left),
            high * (bottom - top),
          );
        }
        x += shown + GAP;
      }
    });
    const path = join(values.out, `${id}-${variant}.jpg`);
    writeFileSync(path, sheet.toBuffer("image/jpeg", 86));
  }
}
