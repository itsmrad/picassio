import { readFileSync } from "node:fs";
import { availableParallelism, freemem, totalmem } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { isHuge } from "./export-settings.ts";
import { FfmpegError } from "./ffmpeg.ts";
import type { Size } from "./picture.ts";
import type { FromWorker, Part, RenderWork } from "./render-worker.ts";

/** Each thread also keeps a decoder and an encoder busy, so there are fewer threads than cores. */
export const mostThreads = () => Math.min(6, Math.max(1, Math.floor(availableParallelism() / 3)));

/** Measured, with its decoders and encoder: 0.9 GB for a thread at 1080p, 2.3 GB at 4K, 5.1 GB at 8K. */
const THREAD_BYTES = 400_000_000;
const pixelBytes = (size: Size) => (isHuge(size) ? 150 : 250);

const threadBytes = (size: Size) => THREAD_BYTES + pixelBytes(size) * size.width * size.height;

export class NoMemory extends Error {
  override message =
    "The server has too little free memory for a video this large. Choose a smaller size, or try again later.";
}

/** Large frames get fewer threads, so that an export takes at most half of the free memory. */
export function renderThreads(size: Size, free = freeMemory()): number {
  const each = threadBytes(size);
  if (free < each) throw new NoMemory();
  return Math.max(1, Math.min(mostThreads(), Math.floor(free / 2 / each)));
}

/** Other exports give their memory back when they end. */
const MEMORY_WAIT_MS = 10 * 60_000;
/** Without any, only other programs could, and this person's smaller exports wait behind this one. */
const MEMORY_WAIT_ALONE_MS = 60_000;
const LOOK_AGAIN_MS = 3000;

/** Threads take this long to use all their memory. Until then it still counts as free. */
const SETTLE_MS = 60_000;
/** What exports that just began are still going to take. */
let promised = 0;
/** How many exports have their threads now. */
let rendering = 0;

function promise(bytes: number): () => void {
  promised += bytes;
  const over = () => {
    promised -= bytes;
    bytes = 0;
    clearTimeout(timer);
  };
  const timer = setTimeout(over, SETTLE_MS).unref();
  return over;
}

/** `renderThreads`, once other work has given back enough memory. Call `done` when they end. */
export async function threadsWhenFree(
  size: Size,
  options: { signal: AbortSignal; onWait: () => void; free?: () => number },
): Promise<{ threads: number; done: () => void }> {
  const { signal, onWait, free = freeMemory } = options;
  // On a machine that never has that much, waiting cannot help.
  renderThreads(size, allMemory());
  const start = Date.now();
  for (let aloneSince = start; ; ) {
    try {
      const threads = renderThreads(size, free() - promised);
      const settled = promise(threads * threadBytes(size));
      rendering++;
      return {
        threads,
        done: () => {
          settled();
          rendering--;
        },
      };
    } catch (error) {
      if (!(error instanceof NoMemory)) throw error;
      const now = Date.now();
      if (rendering) aloneSince = now;
      if (now - start >= MEMORY_WAIT_MS || now - aloneSince >= MEMORY_WAIT_ALONE_MS) throw error;
    }
    onWait();
    await sleep(LOOK_AGAIN_MS, undefined, { signal });
  }
}

/** Of a container with a limit of its own. */
const read = (name: string) => readFileSync(`/sys/fs/cgroup/${name}`, "utf8");

function allMemory(): number {
  try {
    // "max" means no limit.
    return Math.min(totalmem(), Number(read("memory.max")) || Number.POSITIVE_INFINITY);
  } catch {
    return totalmem();
  }
}

/** What this machine, or the container, can still give. */
function freeMemory(): number {
  // On macOS `freemem` leaves out memory that is given back when someone asks for it. The other one
  // counts files that were read as used when there is a limit, so it does not do for a container.
  const machine = Math.max(freemem(), process.availableMemory());
  try {
    // Files that were only read count as used, but are dropped when the room is needed.
    const cached = Number(/^inactive_file (\d+)/m.exec(read("memory.stat"))?.[1] ?? 0);
    const left = Number(read("memory.max")) - Number(read("memory.current")) + cached;
    return Math.min(machine, Number.isNaN(left) ? Number.POSITIVE_INFINITY : left);
  } catch {
    return machine;
  }
}

/** A thread that has not stopped by now is ended by force. */
const STOP_MS = 500;

/** Renders parts in parallel threads. When one fails, or on `signal`, everything stops. */
export async function renderParts(
  work: RenderWork,
  parts: Part[],
  options: { signal: AbortSignal; threads: number; onFrames: (count: number) => void },
): Promise<void> {
  const { signal, threads, onFrames } = options;
  signal.throwIfAborted();
  const queue = [...parts];
  const workers = Array.from(
    { length: Math.min(threads, parts.length) },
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
