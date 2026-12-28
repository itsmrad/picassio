import type { ProjectDoc } from "@picassio/core";
import { fontNeeds } from "../src/fonts.ts";
import { drawFrame, loadFonts, projectFonts } from "../src/index.ts";
import { around, measuredLines, SCENES, testMedia } from "./scenes.ts";

const media = testMedia((w, h) => new OffscreenCanvas(w, h));

function canvasFor(doc: ProjectDoc, longest: number) {
  const scale = longest / Math.max(doc.canvas.width, doc.canvas.height);
  const canvas = document.createElement("canvas");
  canvas.width = doc.canvas.width * scale;
  canvas.height = doc.canvas.height * scale;
  return { canvas, ctx: canvas.getContext("2d")! };
}

/** Called from Node through Playwright. */
const page = {
  async picture(name: string, longest: number): Promise<string> {
    const { doc, timeMs } = SCENES.find((s) => s.name === name)!;
    await loadFonts(projectFonts(doc));
    const { canvas, ctx } = canvasFor(doc, longest);
    drawFrame(ctx, doc, timeMs, media);
    return canvas.toDataURL("image/png");
  },

  /** The lines of a text and how wide each is. */
  async lines(content: string, font: string) {
    await loadFonts(fontNeeds(content, font, 700));
    return measuredLines(
      canvasFor({ canvas: { width: 1, height: 1 } } as ProjectDoc, 1).ctx,
      content,
      font,
    );
  },

  /** Makes this tab like the browsers that have no canvas filters. */
  removeFilters() {
    Reflect.deleteProperty(CanvasRenderingContext2D.prototype, "filter");
    Reflect.deleteProperty(OffscreenCanvasRenderingContext2D.prototype, "filter");
  },

  /** Average milliseconds per frame, with the drawing really finished. */
  async msPerFrame(name: string, frames: number): Promise<number> {
    const { doc, timeMs } = SCENES.find((s) => s.name === name)!;
    await loadFonts(projectFonts(doc));
    const { ctx } = canvasFor(doc, Math.max(doc.canvas.width, doc.canvas.height));
    // Reading one pixel waits until everything before it is drawn.
    const finish = () => ctx.getImageData(0, 0, 1, 1);
    const draw = (count: number) => {
      for (let i = 0; i < count; i++) drawFrame(ctx, doc, around(timeMs, i), media);
      finish();
    };
    draw(10);
    const start = performance.now();
    draw(frames);
    return (performance.now() - start) / frames;
  },
};
export type Page = typeof page;
Object.assign(globalThis, { page });
