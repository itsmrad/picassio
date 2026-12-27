import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { FfmpegError } from "./ffmpeg.ts";
import type { FromWorker, Part, RenderWork } from "./render-worker.ts";

/** Each thread also keeps a decoder and an encoder busy, so there are fewer threads than cores. */
export const renderThreads = () => Math.min(6, Math.max(1, Math.floor(availableParallelism() / 3)));

/** A thread that has not stopped by now is ended by force. */
const STOP_MS = 500;

/** Renders parts in parallel threads. When one fails, or on `signal`, everything stops. */
export async function renderParts(
  work: RenderWork,
  parts: Part[],
  options: { signal: AbortSignal; onFrames: (count: number) => void },
): Promise<void> {
  const { signal, onFrames } = options;
  signal.throwIfAborted();
  const queue = [...parts];
  const workers = Array.from(
    { length: Math.min(renderThreads(), parts.length) },
    () =>
      new Worker(new URL("./render-worker.ts", import.meta.url), {
        workerData: work,
        env: { PATH: process.env.PATH },
      }),
  );
  const running = workers.map(
    (worker) =>
      new Promise<void>((resolve, reject) => {
        const next = () => {
          const part = queue.shift();
          if (part) worker.postMessage(part);
          else resolve();
        };
        worker.on("message", (message: FromWorker) => {
          if (message.type === "frames") onFrames(message.count);
          else if (message.type === "done") next();
          else if (message.type === "failed") reject(new FfmpegError(message.message));
        });
        worker.on("error", reject);
        worker.on("exit", () => reject(new FfmpegError("A render thread ended early.")));
        next();
      }),
  );
  let cancel = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
  });
  signal.addEventListener("abort", cancel);
  try {
    await Promise.race([Promise.all(running), cancelled]);
  } finally {
    signal.removeEventListener("abort", cancel);
    for (const promise of running) promise.catch(() => {});
    await Promise.all(workers.map(end));
  }
}

async function end(worker: Worker) {
  const stopped = new Promise<void>((resolve) => {
    worker.on("message", (message: FromWorker) => message.type === "stopped" && resolve());
    worker.on("exit", () => resolve());
    setTimeout(resolve, STOP_MS);
  });
  worker.postMessage("stop");
  await stopped;
  await worker.terminate();
}
