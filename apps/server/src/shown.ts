import type { Role } from "./access/project.ts";
import { BETTER } from "./assets/service.ts";
import type { assets, comments, jobs, usage } from "./db/schema.ts";
import type { GenerateRequest } from "./generate/request.ts";
import { leftMs } from "./jobs/queue.ts";
import type { CommitResult, Project } from "./projects/service.ts";
import type { FilmedScene } from "./scenes/film.ts";
import { copyOf } from "./smart/stored.ts";
import type { Runs, RunTask } from "./studio/runs.ts";
import { partsOf } from "./style/parts.ts";
import { type Example, effective, type Style, usable } from "./style/service.ts";

/**
 * What people and programs see of each row. The rest, such as file paths and storage keys, stays on
 * the server. `reference/notes.ts` describes the same fields, and a test compares the two.
 */
export function shownProject(project: Project) {
  const { id, ownerId, name, revision, doc, durationMs, coverAssetId } = project;
  const { role, seriesId, createdAt, updatedAt } = project;
  return {
    ...{ id, ownerId, role, name, revision, doc, durationMs, coverAssetId, seriesId },
    ...{ createdAt, updatedAt },
  };
}

/** Without the document: whoever sent the edit has it, and it can be large. */
export function shownCommit({ revision, effects, kept }: CommitResult) {
  return { revision, effects, kept };
}

/** `userId` is who sees it. What a file cost is only for the person who has it. */
export function shownAsset(asset: typeof assets.$inferSelect, userId: string | null) {
  const { id, ownerId, projectId, kind, name, status, error, source, mime, sizeBytes, durationMs } =
    asset;
  const { width, height, fps, hasAudio, files, transcript, tags, createdAt, generation } = asset;
  return {
    ...{ id, ownerId, projectId, kind, name, status, error, source, mime, sizeBytes, durationMs },
    ...{ width, height, fps, hasAudio, tags, createdAt },
    files: Object.keys(files) as (keyof typeof files)[],
    hasTranscript: transcript !== null,
    /** How it was made, so it can be made again or varied. An export has no request to repeat. */
    generation: generation?.request
      ? {
          request: generation.request as GenerateRequest,
          costUsd: asset.ownerId === userId ? (generation.costUsd as number) : null,
        }
      : null,
    copyOf: copyOf(asset),
    /** Whether a better copy took the place of the first one, so that pages open it again. */
    better: !!files.proxy?.includes(BETTER),
    /** One picture of each shot, until there is a film to play. */
    stills: (!files.proxy && (generation?.scene as FilmedScene | undefined)?.stills) || [],
    /** Who made it, for stock media. */
    attribution: asset.attribution,
  };
}

/** For a person with this role in the project. */
export function shownComment(
  comment: typeof comments.$inferSelect,
  { userId, role }: { userId: string; role: Role },
) {
  const { id, name, atMs, text, done, createdAt } = comment;
  const mayDelete = role === "owner" || (role === "editor" && comment.userId === userId);
  return { id, name, atMs, text, done, createdAt, mayDelete };
}

export function shownJob(job: typeof jobs.$inferSelect) {
  const { id, type, projectId, status, progress, message, result, error } = job;
  const { assetId } = job.payload;
  return {
    ...{ id, type, projectId, status, progress, message, result, error },
    assetId: typeof assetId === "string" ? assetId : null,
    leftMs: leftMs(job),
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

export function shownRun(run: Awaited<ReturnType<Runs["get"]>>) {
  const { id, projectId, status, message, input, plan, budgetUsd, spentUsd, tasks } = run;
  const { reviewSteps, pausedBy, createdAt, updatedAt, finishedAt } = run;
  return {
    ...{ id, projectId, status, message, input, plan, budgetUsd, spentUsd, tasks },
    ...{ reviewSteps, pausedBy, createdAt, updatedAt, finishedAt },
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

export function shownStyle(style: Style) {
  const { id, name, preset, measured, chosen, createdAt, updatedAt } = style;
  const { values, guesses } = usable(style);
  return {
    ...{ id, name, preset, values: effective(style), measured, chosen },
    ...{ parts: partsOf(values, guesses), createdAt, updatedAt },
  };
}

/** Without the analysis, which has pictures in it and is read one at a time. */
export function shownExample({ analysis, ...example }: Example & { costUsd: number }) {
  const { id, styleId, name, sourceUrl, assetId, keep, status, error, jobId, createdAt } = example;
  return {
    ...{ id, styleId, name, sourceUrl, assetId, keep, status, error, jobId, createdAt },
    durationMs: analysis?.durationMs ?? null,
    costUsd: example.costUsd,
    notes: analysis?.notes ?? [],
    canRetry: status === "failed" || !!analysis?.unseen || !!analysis?.unread,
    hasRecipe: !!analysis?.recipe,
  };
}
