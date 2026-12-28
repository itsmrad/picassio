import { setTimeout as sleep } from "node:timers/promises";
import type { Asset } from "../../assets/service.ts";
import type { Job } from "../../jobs/queue.ts";
import type { Services } from "../../services.ts";
import type { EditSession, SessionOptions } from "../session.ts";

/** Programs give up on a tool after a minute, and a model's answer after two. */
export const patienceMs = ({ isProgram }: SessionOptions) => (isProgram ? 45_000 : 100_000);
export const ASK_EVERY_MS = 1000;
export const dollars = (usd: number) => (usd < 0.01 ? "less than $0.01" : `$${usd.toFixed(2)}`);
/** After what is made, such as "Making 3 voices". */
export const forPrice = (usd: number) =>
  usd ? `for ${usd < 0.01 ? "" : "about "}${dollars(usd)}` : "for free";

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

export const isBeingMade = ({ status }: Asset) => status === "processing" || status === "uploading";

/** Which of these files have words that are still being written down. */
export async function beingWritten(
  { jobs }: Pick<Services, "jobs">,
  ownerId: string,
  ids: string[],
) {
  const type = "asset.transcribe";
  const work = await Promise.all(
    ids.map((assetId) => jobs.unfinished({ type, ownerId, payload: { assetId } })),
  );
  return ids.filter((_, i) => work[i]);
}

export const isUnfinished = ({ status }: Job) => status === "queued" || status === "running";

interface Work<T> {
  result: Promise<T>;
  stop: AbortController;
}
/** For a program that takes its time before it asks again. */
const KEPT_MS = 5 * 60_000;
const going = new Map<string, Work<unknown>>();

/**
 * Work that may take longer than a program waits for a tool. It goes on by itself, and calling again
 * with the same key waits for the rest. Undefined while it is not done.
 */
export async function inTime<T>(
  key: string,
  { options }: EditSession,
  signal: AbortSignal,
  work: (stop: AbortSignal) => Promise<T>,
): Promise<T | undefined> {
  const whose = `${options.ownerId} ${key}`;
  let current = going.get(whose) as Work<T> | undefined;
  if (!current) {
    const stop = new AbortController();
    current = { stop, result: work(stop.signal) };
    const forget = () => setTimeout(() => going.delete(whose), KEPT_MS).unref();
    // Nobody may be waiting any more when it ends.
    current.result.then(forget, forget);
    going.set(whose, current);
  }
  const over = new AbortController();
  try {
    const waited = sleep(patienceMs(options), undefined, {
      signal: AbortSignal.any([signal, over.signal]),
    });
    const isDone = await Promise.race([current.result.then(() => true), waited.then(() => false)]);
    if (!isDone) return undefined;
    going.delete(whose);
    return await current.result;
  } catch (error) {
    current.stop.abort(signal.reason);
    going.delete(whose);
    throw error;
  } finally {
    over.abort();
  }
}
