/** Processor milliseconds to draw one 1080p frame, for every template and theme. */
import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import { drawGraphic, TEMPLATES, THEMES } from "../src/index.ts";
import { picture, SAMPLES } from "./samples.ts";

registerFonts();
const canvas = createCanvas(1920, 1080);
const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
const results: { name: string; ms: number }[] = [];
for (const id of Object.keys(TEMPLATES))
  for (const theme of Object.keys(THEMES))
    for (const variant of Object.keys(TEMPLATES[id]!.variants)) {
      const spec = { template: id, variant, theme, seed: 1, ...SAMPLES[id]![0]! };
      const frames = 12;
      const start = process.cpuUsage();
      for (let i = 0; i < frames; i++)
        drawGraphic(ctx, spec, {
          localMs: (6000 * i) / frames,
          durationMs: 6000,
          width: 1920,
          height: 1080,
          image: picture,
        });
      // Reading a pixel makes the canvas finish its work.
      ctx.getImageData(0, 0, 1, 1);
      const { user, system } = process.cpuUsage(start);
      results.push({ name: `${id} ${variant} ${theme}`, ms: (user + system) / 1000 / frames });
    }
results.sort((a, b) => b.ms - a.ms);
console.log(
  `average ${(results.reduce((sum, r) => sum + r.ms, 0) / results.length).toFixed(2)} ms`,
);
for (const { name, ms } of results.slice(0, 12)) console.log(`${ms.toFixed(1)} ms  ${name}`);
