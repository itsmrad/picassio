import { createCanvas } from "@napi-rs/canvas";
import type { ProjectDoc } from "@picassio/core";
import { type Ctx, drawFrame } from "../src/index.ts";
import { registerFonts } from "../src/node.ts";
import { testMedia } from "./scenes.ts";

export const media = testMedia((w, h) => createCanvas(w, h) as unknown as OffscreenCanvas);

/** Draws a frame in Node with its longer side `longest` pixels. */
export function render(doc: ProjectDoc, timeMs: number, longest = 960) {
  registerFonts();
  const scale = longest / Math.max(doc.canvas.width, doc.canvas.height);
  const canvas = createCanvas(doc.canvas.width * scale, doc.canvas.height * scale);
  drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, timeMs, media);
  return canvas;
}
