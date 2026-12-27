import type { assets, jobs, usage } from "./db/schema.ts";
import type { Generation } from "./generate/service.ts";
import type { Project } from "./projects/service.ts";
import type { Runs, RunTask } from "./studio/runs.ts";

/**
 * What people and programs see of each row. The rest, such as file paths and storage keys, stays on
 * the server. `reference/notes.ts` describes the same fields, and a test compares the two.
 */
export function shownProject(project: Project) {
  const { id, name, revision, doc, durationMs, coverAssetId, createdAt, updatedAt } = project;
  return { id, name, revision, doc, durationMs, coverAssetId, createdAt, updatedAt };
}

export function shownAsset(asset: typeof assets.$inferSelect) {
  const { id, projectId, kind, name, status, error, source, mime, sizeBytes, durationMs } = asset;
  const { width, height, fps, hasAudio, files, transcript, tags, createdAt } = asset;
  return {
    ...{ id, projectId, kind, name, status, error, source, mime, sizeBytes, durationMs },
    ...{ width, height, fps, hasAudio, tags, createdAt },
    files: Object.keys(files) as (keyof typeof files)[],
    hasTranscript: transcript !== null,
  };
}

/** One asset by itself. In lists this would be too long. */
export function shownAssetDetails(asset: typeof assets.$inferSelect) {
  const made = asset.generation as unknown as Generation | null;
  return {
    ...shownAsset(asset),
    transcript: asset.transcript,
    request: made?.request ?? null,
  };
}

export function shownJob(job: typeof jobs.$inferSelect) {
  const { id, type, projectId, status, progress, message, result, error } = job;
  const { assetId } = job.payload;
  return {
    ...{ id, type, projectId, status, progress, message, result, error },
    assetId: typeof assetId === "string" ? assetId : null,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

export function shownRun(run: Awaited<ReturnType<Runs["get"]>>) {
  const { id, projectId, status, message, input, plan, budgetUsd, spentUsd, tasks } = run;
  const { createdAt, updatedAt, finishedAt } = run;
  return {
    ...{ id, projectId, status, message, input, plan, budgetUsd, spentUsd, tasks },
    ...{ createdAt, updatedAt, finishedAt },
  };
}

export function shownTask(task: RunTask) {
  const { key, kind, title, needs, status, input, output, error, jobId } = task;
  const { startedAt, finishedAt } = task;
  return {
    ...{ key, kind, title, needs, status, input, output, error, jobId },
    ...{ startedAt, finishedAt },
  };
}

export function shownUsage(call: typeof usage.$inferSelect) {
  const { id, projectId, runId, purpose, provider, model, paidBy, status, costUsd, units } = call;
  return {
    ...{ id, projectId, runId, purpose, provider, model, paidBy, status, costUsd, units },
    createdAt: call.createdAt,
  };
}
