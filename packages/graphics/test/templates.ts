import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import { describe, expect, test } from "vitest";
import { picture, SAMPLES } from "../scripts/samples.ts";
import {
  drawGraphic,
  type GraphicSpec,
  isOpaque,
  LAYOUT,
  lintGraphic,
  parseGraphic,
  TEMPLATES,
  THEMES,
  textsIn,
} from "../src/index.ts";
import { anyContent } from "./content.ts";
import { strangers, watchShapes } from "./shapes-drawn.ts";

registerFonts();

// A quarter of full size: the layout is the same and the tests are quick.
export const SHAPES = [
  [480, 270],
  [270, 480],
  [270, 270],
] as const;
const themes = Object.keys(THEMES);
/** New graphics are laid out in the latest way, and saved ones without `layout` as they always were. */
const LAYOUTS = [LAYOUT, undefined];
export const context = (width: number, height: number) => {
  const canvas = createCanvas(width, height);
  return { canvas, ctx: canvas.getContext("2d") as unknown as CanvasRenderingContext2D };
};

/** The first content from `seed` on that also passes the checks between fields. */
function valid(template: string, variant: string, seed: number): GraphicSpec {
  for (let i = 0; i < 400; i++) {
    const parsed = parseGraphic({
      template,
      variant,
      theme: themes[seed % themes.length],
      content: anyContent(template, seed * 1000 + i),
      ground: (["base", "alt", "accent", "none"] as const)[seed % 4],
      seed,
      look: seed,
      layout: LAYOUTS[Math.floor(seed / 2) % 2],
    });
    if (parsed.ok) return parsed.spec;
  }
  throw new Error(`no valid content found for ${template}`);
}

/** What every template must pass. Split in parts so that they run side by side. */
export function checkTemplates(part: number, parts: number) {
  const ids = Object.keys(TEMPLATES).filter((_, i) => i % parts === part);
  describe.each(ids)("%s", (id) => {
    const variants = Object.keys(TEMPLATES[id]!.variants);

    test("any valid content draws, and its text stays inside the frame", () => {
      for (const variant of variants)
        for (let seed = 0; seed < 12; seed++) {
          const spec = valid(id, variant, seed);
          for (const [width, height] of SHAPES) {
            const { ctx } = context(width, height);
            for (const localMs of [0, 700, 2600, 5999]) {
              const texts = textsIn(ctx, spec, {
                localMs,
                durationMs: 6000,
                width,
                height,
                image: picture,
              });
              for (const { ink, text, size } of texts) {
                const where = `${id}/${variant} seed ${seed} ${width}x${height} at ${localMs}: "${text}"`;
                expect(Number.isFinite(size) && size > 0, where).toBe(true);
                expect(ink.x, where).toBeGreaterThanOrEqual(-1);
                expect(ink.y, where).toBeGreaterThanOrEqual(-1);
                expect(ink.x + ink.w, where).toBeLessThanOrEqual(width + 1);
                expect(ink.y + ink.h, where).toBeLessThanOrEqual(height + 1);
              }
            }
          }
        }
    }, 20_000);

    test("words stay above the captions", () => {
      for (const layout of LAYOUTS)
        for (const variant of variants)
          for (const [width, height] of SHAPES) {
            const spec = { template: id, variant, theme: "riso", layout, ...SAMPLES[id]![0]! };
            const { ctx } = context(width, height);
            const options = { localMs: 2900, durationMs: 4000, width, height, captions: true };
            for (const { ink, text } of textsIn(ctx, spec, options))
              expect(ink.y + ink.h, `${variant}: ${text}`).toBeLessThan(height * 0.772);
          }
    });

    test("no part of the frame is see-through unless its ground is", () => {
      const glass = createCanvas(16, 16) as unknown as CanvasImageSource;
      const image = () => ({ source: glass, width: 16, height: 16 });
      for (const variant of variants)
        for (const [width, height] of SHAPES) {
          const { canvas, ctx } = context(width, height);
          const spec = { ...valid(id, variant, 5), ground: "alt" as const };
          expect(isOpaque(spec)).toBe(true);
          expect(isOpaque({ ...spec, ground: "none" })).toBe(false);
          for (const localMs of [0, 900, 5900, 6000]) {
            ctx.clearRect(0, 0, width, height);
            drawGraphic(ctx, spec, { localMs, durationMs: 6000, width, height, image });
            const clear = canvas.data().filter((value, i) => i % 4 === 3 && value < 255).length;
            expect(clear, `${variant} ${width}x${height} at ${localMs}`).toBe(0);
          }
        }
    });

    test("a frame depends only on its arguments", () => {
      const { canvas, ctx } = context(480, 270);
      const options = { localMs: 1700, durationMs: 6000, width: 480, height: 270, image: picture };
      const spec = { ...valid(id, variants[0]!, 3), ground: "base" as const };
      drawGraphic(ctx, spec, options);
      const first = Buffer.from(canvas.data());
      drawGraphic(ctx, spec, { ...options, localMs: 5000 });
      drawGraphic(ctx, structuredClone(spec), options);
      expect(first.equals(Buffer.from(canvas.data()))).toBe(true);
    });

    test("the picture never jumps from one frame to the next", () => {
      for (const sample of SAMPLES[id]!)
        for (const variant of sample.variant ? [sample.variant] : variants)
          for (const [width, height] of SHAPES.slice(0, 2)) {
            const spec = {
              template: id,
              variant,
              theme: "signal",
              seed: 1,
              layout: LAYOUT,
              ...sample,
            };
            const { ctx } = context(width, height);
            const options = { durationMs: 7000, width, height, image: picture };
            const frames = Array.from({ length: 200 }, (_, i) => {
              const { watched, drawn } = watchShapes(ctx);
              drawGraphic(watched, spec, { ...options, localMs: i * 33 });
              return drawn;
            });
            const moved = frames.map((now, i) =>
              i ? strangers(frames[i - 1]!, now, width * 0.04) : 1,
            );
            for (let i = 1; i < frames.length - 1; i++) {
              const count = frames[i]!.length;
              if (count < 12) continue;
              // Things may come in fast, but then the frames around it move too.
              const alone = moved[i]! - Math.max(moved[i - 1]!, moved[i + 1]!);
              // Where little is drawn, one new item is already a large part.
              const where = `${variant} ${width}x${height} at ${i * 33}`;
              expect(alone, where).toBeLessThan(count < 60 ? 0.6 : 0.3);
            }
          }
    }, 60_000);

    test("the first item is there within a second, however late its word is", () => {
      const items = TEMPLATES[id]!.items;
      for (const sample of SAMPLES[id]!)
        for (const variant of sample.variant ? [sample.variant] : variants)
          for (const theme of themes) {
            const count = items?.(sample.content as never).length ?? 0;
            const beats = Array.from({ length: count }, (_, i) => 5000 + i * 2000);
            const spec = {
              template: id,
              variant,
              theme,
              seed: 1,
              layout: LAYOUT,
              ...sample,
              beats,
            };
            const size = { width: 480, height: 270, durationMs: 20_000 };
            expect(lintGraphic(spec, size).join(), `${variant} ${theme}`).not.toMatch(/empty/);
          }
    });

    test("lint has nothing to say about the sample in any look and shape", () => {
      expect(SAMPLES[id]?.length).toBeGreaterThan(0);
      for (const sample of SAMPLES[id]!)
        for (const variant of sample.variant ? [sample.variant] : variants)
          for (const theme of themes)
            for (const [width, height] of SHAPES)
              for (const layout of LAYOUTS) {
                const spec = { template: id, variant, theme, seed: 1, layout, ...sample };
                const parsed = parseGraphic(spec);
                if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
                const problems = lintGraphic(parsed.spec, { width, height });
                const where = `${variant} ${theme} ${width}x${height} layout ${layout}`;
                expect(problems, where).toEqual([]);
              }
    });
  });
}
