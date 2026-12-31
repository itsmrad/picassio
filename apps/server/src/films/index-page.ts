import { createHash } from "node:crypto";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { filmTakes } from "../db/schema.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";

export type Made = (typeof filmTakes.$inferSelect)["made"];
export const FPS = 30;
export const SIZES = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
};

/** Changes when the shot would look or sound different. */
export const hashOf = ({ shape, duration, words, shared, page, voice }: Made) =>
  createHash("sha256")
    .update(JSON.stringify([shape, duration, words, shared, page, voice]))
    .digest("hex")
    .slice(0, 24);

/** A page loads only the figures that it names, because all of them together are large. */
const figuresIn = (text: string) =>
  [...new Set([...text.matchAll(/\bfigure\(\s*["'`]([a-z-]+)["'`]/g)].map(([, name]) => name))]
    .map((name) => `<script src="lib/figures/${name}.js"></script>`)
    .join("");

/** The files of a HyperFrames project with this one shot. The model writes only what is in the picture. */
export function filesOf({ shape, duration, words, shared, page }: Made): Record<string, string> {
  const { width, height } = SIZES[shape];
  const size = `data-width="${width}" data-height="${height}"`;
  // Pages move with `hf-seek` and anime.js. Without this, each film waits a while for a timeline.
  const time = `data-start="0" data-duration="${duration}" data-no-timeline`;
  const shot = JSON.stringify({ words, seconds: duration, width, height }).replaceAll(
    "<",
    "\\u003c",
  );
  return {
    "index.html": `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=${width}, height=${height}">
<style>*{box-sizing:border-box;margin:0}body{background:#000}
[data-composition-id]{position:relative;width:${width}px;height:${height}px;overflow:hidden}</style>
<script>window.__shot=${shot}</script><script src="lib/anime.js"></script><script src="lib/film.js"></script><script src="lib/world.js"></script>${figuresIn(shared + page)}
</head><body><div data-composition-id="main" ${time} ${size}>
<div id="shot" data-composition-id="shot" data-composition-src="compositions/shot.html" data-track-index="1" ${time} ${size}></div>
</div></body></html>`,
    "compositions/shot.html": `<template><div data-composition-id="shot" ${time} ${size}>
${shared}
${page}
</div></template>`,
  };
}

/** Puts files in a folder that the container can read, while `work` runs. */
export async function inFolder<T>(
  services: Pick<Services, "config" | "database">,
  place: { ownerId: string; projectId: string },
  files: Record<string, string | Buffer>,
  work: (folder: string, results: string) => Promise<T>,
): Promise<T> {
  const results = await newWork(services, "film", place);
  try {
    const folder = join(results, "shot");
    await mkdir(join(folder, "compositions"), { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      await writeFile(join(folder, name), text);
      await chmod(join(folder, name), 0o644);
    }
    for (const part of [folder, join(folder, "compositions")]) await chmod(part, 0o755);
    return await work(folder, results);
  } finally {
    await rm(results, { recursive: true, force: true });
  }
}
