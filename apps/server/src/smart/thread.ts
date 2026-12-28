import { Worker } from "node:worker_threads";
import type { Config } from "../env.ts";
import { PlainError } from "../errors.ts";
import { type FailureReason, FfmpegError } from "../media/ffmpeg.ts";
import type { Tasks } from "./worker.ts";

export type ThreadConfig = Pick<Config, "FFMPEG_PATH" | "FFPROBE_PATH" | "MODELS_DIR">;
/** Without a task, it stops the one with this id. */
export interface Request {
  id: number;
  task?: keyof Tasks;
  input?: unknown;
}
/**
 * `progress` comes before the answer. Errors lose their class between threads: `plain` tells that it
 * was a `PlainError`, and `reason` is that of an `FfmpegError`.
 */
type Answer = {
  id: number;
  progress?: number;
  result?: unknown;
  error?: Error;
  plain?: boolean;
  reason?: FailureReason;
};

/** One worker thread, started when it is first needed, which keeps its models loaded. */
export class SmartThread {
  private readonly config: ThreadConfig;
  private readonly waiting = new Map<number, (answer: Omit<Answer, "id">) => void>();
  private worker: Worker | undefined;
  private lastId = 0;

  constructor({ FFMPEG_PATH, FFPROBE_PATH, MODELS_DIR }: ThreadConfig) {
    this.config = { FFMPEG_PATH, FFPROBE_PATH, MODELS_DIR };
  }

  async run<T extends keyof Tasks>(
    task: T,
    input: Parameters<Tasks[T]>[0],
    signal?: AbortSignal,
    onProgress?: (fraction: number) => void,
  ): Promise<Awaited<ReturnType<Tasks[T]>>> {
    signal?.throwIfAborted();
    const id = ++this.lastId;
    const worker = this.start();
    const stop = () => worker.postMessage({ id } satisfies Request);
    signal?.addEventListener("abort", stop);
    try {
      const answer = await new Promise<Omit<Answer, "id">>((resolve) => {
        this.waiting.set(id, (answer) =>
          answer.progress === undefined ? resolve(answer) : onProgress?.(answer.progress),
        );
        worker.ref();
        worker.postMessage({ id, task, input } satisfies Request);
      });
      signal?.throwIfAborted();
      const { result, error, plain, reason } = answer;
      if (error && reason) throw new FfmpegError(error.message, reason);
      if (error) throw plain ? new PlainError(error.message, { cause: error }) : error;
      return result as Awaited<ReturnType<Tasks[T]>>;
    } finally {
      signal?.removeEventListener("abort", stop);
      this.waiting.delete(id);
      // An idle thread does not keep the program running.
      if (!this.waiting.size) worker.unref();
    }
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: this.config });
    this.worker = worker;
    worker.on("message", ({ id, ...answer }: Answer) => this.waiting.get(id)?.(answer));
    const ended = (error: Error) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      const plain = error instanceof PlainError;
      for (const answer of this.waiting.values()) answer({ error, plain });
    };
    worker.on("error", ended);
    worker.on("exit", () =>
      ended(new PlainError("The thread for smart edits stopped. Try again.")),
    );
    return worker;
  }
}
