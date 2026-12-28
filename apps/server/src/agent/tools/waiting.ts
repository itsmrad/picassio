import { setTimeout as sleep } from "node:timers/promises";
import type { Asset } from "../../assets/service.ts";
import type { Job } from "../../jobs/queue.ts";
import type { Services } from "../../services.ts";
import type { EditSession, SessionOptions } from "../session.ts";

/** Programs give up on a tool after a minute, and a model's answer after two. */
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

export const isBeingMade = ({ status }: Asset) => status === "processing" || status === "uploading";

/** For the person who stopped an answer. What is paid for goes on being made. */
export function stillBeingMade(files: Asset[]) {
  const open = files.filter(isBeingMade);
  if (!open.length) return "";
  const usd = open.reduce((sum, { generation }) => sum + (Number(generation?.costUsd) || 0), 0);
  const names = new Intl.ListFormat("en").format(open.map(({ name }) => `"${name}"`));
  const price = usd ? `, for about ${dollars(usd)}` : "";
  return `Still being made${price}: ${names}. ${open.length > 1 ? "They are" : "It is"} kept. Say "continue", and I use ${open.length > 1 ? "them" : "it"} first.`;
}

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
