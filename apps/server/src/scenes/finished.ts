import { createCanvas, loadImage } from "@napi-rs/canvas";
import { emptyProject } from "@picassio/core";
import { type Ctx, drawFrame } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { type FilmPlan, FPS, SHAPES } from "@picassio/scenes";
import { Draft } from "../agent/draft.ts";
import type { Asset } from "../assets/service.ts";
import { arrange } from "./place.ts";

/** The project of a film that is not made yet, with captions and all that is written on it. */
export function projectOf(plan: FilmPlan, { title, label }: { title: string; label?: string }) {
  const { width, height } = SHAPES[plan.shape];
  const draft = new Draft(emptyProject({ width, height, fps: FPS }));
  const asset = {
    ...{ id: "film", kind: "video", name: "film", width, height, hasAudio: false },
    durationMs: Math.round(plan.seconds * 1000),
  } as Asset;
  arrange(draft, {
    ...{ asset, plan, title, loudness: {}, files: new Map(), replaces: [] },
    ...(label && { label }),
  });
  return draft.doc;
}

/** Draws what a viewer sees of a film that is not made yet. */
export function finisher(plan: FilmPlan, film: { title: string; label?: string }) {
  registerFonts();
  const doc = projectOf(plan, film);
  /** `frame` counts from the start of the film. */
  return async (picture: Buffer, frame: number, size: { width: number; height: number }) => {
    const image = await loadImage(picture);
    const canvas = createCanvas(size.width, size.height);
    const shown = { image: image as never, width: size.width, height: size.height, opaque: true };
    const pen = canvas.getContext("2d") as unknown as Ctx;
    drawFrame(pen, doc, (frame * 1000) / FPS, { picture: () => shown });
    return canvas;
  };
}
