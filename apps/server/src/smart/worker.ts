import { parentPort, workerData } from "node:worker_threads";
import { PlainError } from "../errors.ts";
import { Ffmpeg } from "../media/ffmpeg.ts";
import { examine } from "./look.ts";
import { Models } from "./models.ts";
import { reframeOps } from "./reframe.ts";
import type { Request, ThreadConfig } from "./thread.ts";

/** Runs beside the web server, because looking at pictures and planning keep a thread busy. */

const config = workerData as ThreadConfig;
const services = { ffmpeg: new Ffmpeg(config), models: new Models(config) };

const tasks = {
  examine: (input: { path: string; startMs: number; durationMs: number }, signal: AbortSignal) =>
    examine(services, input.path, input.startMs, input.durationMs, signal),
  planReframe: (input: {
    doc: Parameters<typeof reframeOps>[0];
    looks: Parameters<typeof reframeOps>[1];
    options: Parameters<typeof reframeOps>[2];
  }) => reframeOps(input.doc, input.looks, input.options),
};
export type Tasks = typeof tasks;

const running = new Map<number, AbortController>();
parentPort!.on("message", async ({ id, task, input }: Request) => {
  if (!task) return running.get(id)?.abort();
  const controller = new AbortController();
  running.set(id, controller);
  try {
    const run = tasks[task] as (input: unknown, signal: AbortSignal) => unknown;
    parentPort!.postMessage({ id, result: await run(input, controller.signal) });
  } catch (error) {
    parentPort!.postMessage({ id, error, plain: error instanceof PlainError });
  } finally {
    running.delete(id);
  }
});
