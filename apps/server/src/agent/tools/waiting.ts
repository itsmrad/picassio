import { setTimeout as sleep } from "node:timers/promises";
import type { Job } from "../../jobs/queue.ts";
import type { EditSession, SessionOptions } from "../session.ts";

/** Most that media may cost for one message, besides the answer itself. */
export const MEDIA_LIMIT_USD = 1;

/** Programs give up on a tool after a minute. The chat waits longer, which saves steps. */
export const patienceMs = ({ isProgram }: SessionOptions) => (isProgram ? 45_000 : 100_000);
export const ASK_EVERY_MS = 1000;
export const dollars = (usd: number) => (usd < 0.01 ? "less than $0.01" : `$${usd.toFixed(2)}`);

/** The job when it ended, or as it is when a tool has to answer. */
export async function waitFor(
  { services, options }: EditSession,
  jobId: string,
  signal?: AbortSignal,
): Promise<Job> {
  const until = Date.now() + patienceMs(options);
  let job = await services.jobs.get(jobId, options.ownerId);
  while (Date.now() < until && isUnfinished(job)) {
    await sleep(ASK_EVERY_MS, undefined, { signal });
    job = await services.jobs.get(jobId, options.ownerId);
  }
  return job;
}

export const isUnfinished = ({ status }: Job) => status === "queued" || status === "running";
