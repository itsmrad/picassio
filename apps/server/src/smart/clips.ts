import { setTimeout as sleep } from "node:timers/promises";
import { CaptionLook } from "@picassio/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { jobs as jobTable } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { allUnlessFinished, type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import {
  Cut,
  checkLength,
  findHighlights,
  type Highlight,
  highlightsEstimate,
  mustBeVideo,
  NOTHING_FOUND,
  Wishes,
} from "./highlights.ts";
import { ASPECTS, type Aspect } from "./reframe.ts";
import { MAKE, startOnce } from "./start.ts";

/** One press: writes down what is said if nobody has, picks the clips, and makes their projects. */
export const CLIPS_JOB = "clips.make";

export const Shape = z.object({
  aspect: z.enum(Object.keys(ASPECTS) as [Aspect, ...Aspect[]]).default("9:16"),
  captionStyle: CaptionLook.default("bold"),
});
export const ClipsRequest = Wishes.extend({
  ...Shape.shape,
  assetId: z.string().max(64),
  language: z
    .string()
    .length(2)
    .nullable()
    .default(null)
    .describe("What is spoken, such as en. Only needed when there is no transcript"),
});
export type ClipsRequest = z.output<typeof ClipsRequest>;

/** The message of the chat that pays for it, and the most that all its tools may cost together. */
export interface PaidBy {
  runId: string;
  runLimitUsd: number;
}
export type Clip = Highlight & {
  projectId?: string;
  /** How long it plays, once the pauses are out. */
  lengthMs?: number;
  note?: string;
  problem?: string;
};

interface Work extends ClipsRequest, Partial<PaidBy> {
  /** What is done or on its way, so that a worker that takes over does not pay for it again. */
  listening?: string;
  found?: Highlight[];
}

const SECONDS_PER_CLIP = 25;

/** What everything together costs, and about how long it takes. Nothing is started. */
export async function estimateClips(services: Services, ownerId: string, request: ClipsRequest) {
  const { asset, listening } = await check(services, ownerId, request);
  const picking = highlightsEstimate(services, asset, request);
  return {
    usd: picking.usd + (listening?.usd ?? 0),
    seconds: picking.seconds + (listening?.seconds ?? 0) + SECONDS_PER_CLIP * (request.count ?? 5),
  };
}

/** Says what is missing before anything is started or paid for. */
async function check({ assets, speech }: Services, ownerId: string, request: ClipsRequest) {
  const { assetId, language } = request;
  const asset = await assets.get(assetId, ownerId);
  mustBeVideo(asset);
  checkLength(asset);
  if (asset.transcript && !asset.transcript.words.length) {
    throw new AppError(422, "no_words", NOTHING_FOUND);
  }
  const listening = asset.transcript
    ? undefined
    : await speech.estimate(assetId, ownerId, { language: language ?? undefined });
  return { asset, listening };
}

/** Starts it, or answers with the job that is doing the same already. */
export async function startClips(
  services: Services,
  ownerId: string,
  request: ClipsRequest,
  run?: PaidBy,
  /** Picked already, so that no model is paid to do it. */
  found?: Highlight[],
): Promise<Job> {
  const { ai, assets } = services;
  // First, so that a viewer is not told what else is missing.
  const projectId = await assets.placeToEdit(await assets.get(request.assetId, ownerId), ownerId);
  await check(services, ownerId, request);
  if (!found) await ai.keyFor(ownerId, "anthropic");
  return startOnce(
    services,
    {
      ...{ type: CLIPS_JOB, ownerId, projectId, payload: { ...request, ...(found && { found }) } },
      maxAttempts: 3,
    },
    { ...run },
  );
}

/** The person's newest ones, also those that have ended. */
export const newestClips = ({ jobs }: Services, ownerId: string): Promise<Job[]> =>
  jobs.newest(ownerId, CLIPS_JOB, 20);

export async function makeClips(services: Services, context: JobContext) {
  const { job, signal, progress } = context;
  const { assets, spending } = services;
  // The worker that had this job before may have died in the middle of a call.
  if (job.attempts > 1) await spending.closeJobs(job.id);
  const work = job.payload as unknown as Work;
  const { assetId, aspect, captionStyle, runId, runLimitUsd } = work;
  try {
    if (!work.found) {
      await listen(services, context);
      progress(0.4, "Picking the best moments");
      const asset = await assets.get(assetId, job.ownerId);
      const found = await findHighlights(services, asset, {
        ...{ job, signal, wishes: Wishes.parse(work) },
        run: { runId, runLimitUsd },
      });
      await remember(services, job, { found });
    }
  } catch (error) {
    // Our own refusals stay true when they are asked again.
    if (error instanceof AppError) throw new PermanentError(error.message, { cause: error });
    throw error;
  }
  const clips = await makeProjects(services, context);
  return { aspect, captionStyle, clips };
}

const workOf = (job: Job) => job.payload as unknown as Work;

/** Waits until somebody has written down what is said. */
async function listen(services: Services, { job, signal, progress }: JobContext) {
  const { assets, jobs, speech } = services;
  const { ownerId } = job;
  const { assetId, language, runId, runLimitUsd, listening } = workOf(job);
  if ((await assets.get(assetId, ownerId)).transcript) return;
  const theirs = { type: "asset.transcribe", ownerId, payload: { assetId } };
  const known = listening ? await jobs.get(listening, ownerId) : await jobs.unfinished(theirs);
  const started =
    known ??
    (await speech.transcribe(assetId, ownerId, {
      language: language ?? undefined,
      ...{ runId, runLimitUsd },
    }));
  if (!known) await remember(services, job, { listening: started.id });
  const done = await ended(services, started, signal, (part) =>
    progress(0.4 * part, "Writing down what is said"),
  );
  if (done.status === "failed") throw new PermanentError(done.error ?? "The transcript failed.");
  if (done.status === "cancelled") throw new PermanentError("The transcript was stopped.");
}

/** Makes a project of each clip. One that fails says why, and does not stop the others. */
async function makeProjects(services: Services, { job, signal, progress }: JobContext) {
  const { jobs } = services;
  const { ownerId, attempts } = job;
  const { assetId, aspect, captionStyle, found = [] } = workOf(job);
  const making: Job[] = [];
  for (const [i, highlight] of found.entries()) {
    const payload = { assetId, aspect, captionStyle, clip: Cut.parse(highlight) };
    // Asked for with the same key, a job is not started twice.
    const idempotencyKey = `${job.id}:${i}`;
    const made = await jobs.enqueue({ type: MAKE, ownerId, payload, idempotencyKey });
    // Someone pressed "try again" after this one had failed.
    const again = attempts === 1 && ["failed", "cancelled"].includes(made.status);
    making.push(again ? await jobs.retry(made.id, ownerId) : made);
  }
  const clips: Clip[] = [];
  for (const [i, one] of making.entries()) {
    const say = (part: number) =>
      progress(
        0.5 + (0.5 * (i + part)) / making.length,
        `Making clip ${i + 1} of ${making.length}`,
      );
    say(0);
    const { status, result, error } = await ended(services, one, signal, say);
    const { projectId, lengthMs, note } = (result ?? {}) as Pick<
      Clip,
      "projectId" | "lengthMs" | "note"
    >;
    clips.push({
      ...found[i]!,
      ...(status === "succeeded"
        ? { projectId, lengthMs, ...(note && { note }) }
        : { problem: error ?? "Making this clip was stopped." }),
    });
  }
  return clips;
}

/** Waits for a job of the same person. */
async function ended(
  { jobs }: Services,
  { id, ownerId }: Job,
  signal: AbortSignal,
  say: (part: number) => void,
): Promise<Job> {
  for (;;) {
    signal.throwIfAborted();
    const job = await jobs.get(id, ownerId);
    if (job.status !== "queued" && job.status !== "running") return job;
    say(job.progress);
    await sleep(500, undefined, { signal });
  }
}

/** Refused when this run has lost the job to a later one. */
async function remember({ database }: Services, job: Job, news: Pick<Work, "listening" | "found">) {
  const payload = { ...job.payload, ...news };
  const [mine] = await database.db
    .update(jobTable)
    .set({ payload })
    .where(
      and(
        eq(jobTable.id, job.id),
        eq(jobTable.workerId, job.workerId!),
        eq(jobTable.status, "running"),
      ),
    )
    .returning({ id: jobTable.id });
  if (!mine) throw new PermanentError("Another worker has taken over.");
  job.payload = payload;
}

/** Ends what this job started, and lets "try again" ask for a new transcript. */
export async function clipsStopped(services: Services, job: Job) {
  const { database, jobs, spending } = services;
  await spending.closeJobs(job.id);
  const { listening } = workOf(job);
  const started = [listening, ...(await jobs.withKeys(job.ownerId, `${job.id}:`))];
  await allUnlessFinished(started.flatMap((id) => (id ? jobs.cancelById(id) : [])));
  if (!listening) return;
  const { listening: _, ...payload } = job.payload;
  await database.db.update(jobTable).set({ payload }).where(eq(jobTable.id, job.id));
}
