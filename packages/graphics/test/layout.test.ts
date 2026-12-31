import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { registerFonts } from "@picassio/render/node";
import { expect, test } from "vitest";
import { HARD } from "../scripts/hard-samples.ts";
import { picture, SAMPLES } from "../scripts/samples.ts";
import {
  type GraphicSpec,
  LAYOUT,
  parseGraphic,
  TEMPLATES,
  type TextRecord,
  textsIn,
} from "../src/index.ts";

registerFonts();

const SHAPES = [
  [1920, 1080],
  [1080, 1920],
  [1080, 1080],
] as const;
const ctx = createCanvas(8, 8).getContext("2d") as unknown as CanvasRenderingContext2D;

/** The words of a graphic once everything is told. */
function wordsOf(spec: GraphicSpec, width: number, height: number, captions = false) {
  const durationMs = TEMPLATES[spec.template]!.idealMs(spec.content);
  const options = { durationMs, localMs: durationMs * 0.85, width, height, captions };
  return textsIn(ctx, spec, { ...options, image: picture });
}

/** How many texts there are, how large all of them are together, and the box around them. */
function lookOf(texts: TextRecord[]): number[] {
  const inks = texts.map(({ ink }) => ink);
  return [
    texts.length,
    texts.reduce((sum, { size }) => sum + size, 0),
    Math.min(...inks.map((ink) => ink.x)),
    Math.min(...inks.map((ink) => ink.y)),
    Math.max(...inks.map((ink) => ink.x + ink.w)),
    Math.max(...inks.map((ink) => ink.y + ink.h)),
  ].map((n) => (Number.isFinite(n) ? Math.round(n) : 0));
}

/** Where the words of graphics without `layout` stood when it was added. Only written if it is missing. */
const SAVED = new URL("./saved-look.json", import.meta.url);

test("graphics that people saved before `layout` keep their look", () => {
  const looks = Object.entries(SAMPLES).flatMap(([template, samples]) =>
    samples.flatMap((sample, k) =>
      (sample.variant ? [sample.variant] : Object.keys(TEMPLATES[template]!.variants)).flatMap(
        (variant) =>
          SHAPES.map(([width, height]): [string, number[]] => {
            const spec = { template, theme: "riso", seed: 1, ...sample, variant };
            const name = `${template}/${variant} ${k} ${width}x${height}`;
            return [name, lookOf(wordsOf(spec, width, height))];
          }),
      ),
    ),
  );
  if (!existsSync(SAVED))
    writeFileSync(
      SAVED,
      `{\n${looks.map(([name, look]) => `  ${JSON.stringify(name)}: ${JSON.stringify(look)}`).join(",\n")}\n}\n`,
    );
  const now = new Map(looks);
  const saved: Record<string, number[]> = JSON.parse(readFileSync(SAVED, "utf8"));
  for (const [name, before] of Object.entries(saved)) {
    const after = now.get(name) ?? [];
    // Another computer may round the widths of letters a little differently.
    before.forEach((n, i) => {
      expect(
        Math.abs((after[i] ?? Number.NaN) - n),
        `${name}: ${before} became ${after}`,
      ).toBeLessThanOrEqual(i ? 4 : 0);
    });
  }
}, 60_000);

test.each(Object.keys(HARD))("%s keeps its words clear of phone buttons", (template) => {
  const [width, height] = [1080, 1920];
  for (const variant of Object.keys(TEMPLATES[template]!.variants))
    for (const [kind, content] of Object.entries(HARD[template]!)) {
      const parsed = parseGraphic({ template, variant, theme: "riso", content, seed: 1 });
      if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
      for (const captions of [false, true])
        for (const { ink, text, prop } of wordsOf(
          { ...parsed.spec, layout: LAYOUT },
          width,
          height,
          captions,
        )) {
          // Props, such as the dates that pass by on a time line, are not there to be read.
          if (prop) continue;
          const where = `${variant} ${kind}${captions ? " over captions" : ""}: "${text}" at ${JSON.stringify(ink)}`;
          expect(ink.x, where).toBeGreaterThanOrEqual(width * 0.06);
          expect(ink.y, where).toBeGreaterThanOrEqual(height * 0.14);
          expect(ink.x + ink.w, where).toBeLessThanOrEqual(width * 0.85);
          expect(ink.y + ink.h, where).toBeLessThanOrEqual(height * 0.65);
        }
    }
});
