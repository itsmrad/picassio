import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import type { ProjectDoc } from "@picassio/core";
import { registerFonts } from "@picassio/render/node";
import { Ffmpeg } from "./ffmpeg.ts";
import type { SourceFile } from "./mix.ts";
import type { Size } from "./picture.ts";
import { FrameRenderer } from "./pictures.ts";

/** Draws parts of a video in its own thread. `render-pool.ts` is the other side. */
export interface RenderWork {
  programs: { FFMPEG_PATH: string; FFPROBE_PATH: string };
  doc: ProjectDoc;
  files: Record<string, SourceFile>;
  size: Size;
  fps: number;
  /** Encoder arguments for a part. Empty when a still picture is wanted. */
  encoder: string[];
}
export interface Part {
  /** Frame numbers on the timeline. `to` is not included. */
  from: number;
  to: number;
  path: string;
}
export type FromWorker =
  | { type: "frames"; count: number }
  | { type: "done" }
  | { type: "failed"; message: string }
  /** The answer to "stop": every FFmpeg process of this thread has ended. */
  | { type: "stopped" };

const port = parentPort!;
const { programs, doc, files, size, fps, encoder } = workerData as RenderWork;
const ffmpeg = new Ffmpeg(programs);
const stop = new AbortController();
const tell = (message: FromWorker) => port.postMessage(message);

let busy: Promise<void> = Promise.resolve();

port.on("message", (message: Part | "stop") => {
  if (message === "stop") {
    stop.abort("cancelled");
    busy.then(() => tell({ type: "stopped" }));
    return;
  }
  busy = render(message).then(
    () => tell({ type: "done" }),
    (error) => tell({ type: "failed", message: String(error?.message ?? error) }),
  );
});

async function render({ from, to, path }: Part) {
  registerFonts();
  const renderer = new FrameRenderer({ ffmpeg, doc, files, size, fps, signal: stop.signal });
  // Renamed at the end, so a part that exists is always complete.
  const partial = path.replace(/(\.\w+)$/, `.${randomUUID()}$1`);
  try {
    if (encoder.length) {
      await encode(renderer, from, to, partial);
    } else {
      await writeFile(partial, await renderer.png((from * 1000) / fps));
    }
    await rename(partial, path);
  } finally {
    await renderer.close();
    // Another try never uses it.
    await rm(partial, { force: true });
  }
}

async function encode(renderer: FrameRenderer, from: number, to: number, path: string) {
  const pixels = ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${size.width}x${size.height}`];
  await ffmpeg.run([...pixels, "-r", String(fps), "-i", "pipe:0", ...encoder, path], {
    signal: stop.signal,
    timeoutMs: 2 * 3600_000,
    write: async (stdin) => {
      let written: Promise<void> = Promise.resolve();
      for (let frame = from; frame < to; frame++) {
        stop.signal.throwIfAborted();
        const picture = await renderer.render((frame * 1000) / fps);
        // One frame is encoded while the next is drawn.
        await written;
        written = new Promise((resolve, reject) =>
          stdin.write(picture, (error) => (error ? reject(error) : resolve())),
        );
        written.catch(() => {});
        tell({ type: "frames", count: 1 });
      }
      await written;
      stdin.end();
    },
  });
}
