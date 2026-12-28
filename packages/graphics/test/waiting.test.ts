import { expect, test } from "vitest";
import { SAMPLES } from "../scripts/samples.ts";
import { drawGraphic, TEMPLATES } from "../src/index.ts";
import { context } from "./templates.ts";

/** The squares of the frame in which something is drawn on the ground. */
function filled(data: Uint8ClampedArray, ground: Uint8ClampedArray, width: number) {
  const squares = new Set<string>();
  for (let i = 0; i < data.length; i += 4) {
    const far = [0, 1, 2].reduce((sum, c) => sum + Math.abs(data[i + c]! - ground[i + c]!), 0);
    const at = i / 4;
    if (far > 60) squares.add(`${(at % width) >> 3} ${Math.floor(at / width) >> 3}`);
  }
  return squares;
}

test.each(["timeline", "process", "share", "list"])(
  "%s looks finished while it waits for its words",
  (id) => {
    for (const sample of SAMPLES[id]!)
      for (const variant of sample.variant
        ? [sample.variant]
        : Object.keys(TEMPLATES[id]!.variants))
        for (const [width, height] of [
          [256, 144],
          [144, 256],
        ] as const) {
          const count = TEMPLATES[id]!.items!(sample.content as never).length;
          const beats = Array.from({ length: count }, (_, i) => 6000 + i * 2000);
          const spec = { template: id, variant, theme: "signal", seed: 1, ...sample, beats };
          const durationMs = 6000 + count * 2000 + 2000;
          const { canvas, ctx } = context(width, height);
          const at = (localMs: number, content: Record<string, unknown> = sample.content) => {
            ctx.clearRect(0, 0, width, height);
            drawGraphic(ctx, { ...spec, content }, { localMs, durationMs, width, height });
            return canvas.getContext("2d").getImageData(0, 0, width, height).data;
          };
          const ground = at(0);
          const waiting = filled(at(1600), ground, width);
          const done = filled(at(durationMs - 600), ground, width);
          const share = [...done].filter((square) => waiting.has(square)).length / done.size;
          expect(share, `${variant} ${width}x${height}`).toBeGreaterThan(0.4);
        }
  },
);
