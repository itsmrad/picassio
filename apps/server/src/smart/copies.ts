import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { AssetRef, Clip, ClipOf, Op, ProjectDoc } from "@picassio/core";
import { and, eq, isNull, type SQL, sql } from "drizzle-orm";
import { type Asset, Assets } from "../assets/service.ts";
import { type Db, lockOwner, type Tx } from "../db/client.ts";
import { assets as assetTable } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import { FfmpegError } from "../media/ffmpeg.ts";
import { DISK_FULL, ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";
import { type CopyEdit, copyOf } from "./stored.ts";

/** Some edits make a changed copy of a file, and clips then play that copy instead. */

/** Part of a video, in milliseconds of the file. */
export interface Stretch {
  startMs: number;
  endMs: number;
}
export interface Options {
  signal: AbortSignal;
  progress?: (fraction: number) => void;
}

/** How one kind of copy is made. */
export interface Recipe {
  /** The job that does the work on one file. */
  type: string;
  /** The edit and its version. Copies of another version are not used again. */
  how: string;
  /** Goes behind the name of the file. */
  label: string;
  /** What people read when it failed and we cannot say why. */
  failed: string;
  /** Part of the work that `make` does. The rest is making previews of the copy. */
  making: number;
  make(
    services: Services,
    input: { asset: Asset; stretch: Stretch | null; source: string; work: string },
    options: Required<Options>,
  ): Promise<{ path: string; mime: string }>;
}

const FILE_GONE = "The file was deleted.";

/**
 * The copy of a file, or of a stretch of it, as a new asset. Made once, in a job of its own, so
 * call this only from work that may wait. Edits that need the same copy wait for the same job.
 * The copy may cover more than the stretch: `stretchOf` says where it starts.
 */
export async function copyFile(
  services: Services,
  recipe: Recipe,
  asset: Asset,
  stretch: Stretch | null,
  { signal, progress }: Options,
): Promise<Asset> {
  const { jobs } = services;
  while (true) {
    signal.throwIfAborted();
    const job = await jobFor(services, recipe, asset, stretch);
    if (!job) {
      const made = await findFinished(services, recipe, asset, stretch);
      if (made) return withWords(services, made, asset);
      continue;
    }
    let now = job;
    while (!now.finishedAt) {
      try {
        await sleep(500, undefined, { signal });
      } catch (error) {
        // Another edit that waits for the same file starts it again.
        if (signal.reason !== "shutdown" && signal.reason !== "lost") {
          await jobs.cancel(job.id, asset.ownerId).catch(() => {});
        }
        throw error;
      }
      now = await jobs.get(job.id, asset.ownerId);
      progress?.(now.progress);
    }
    if (now.status === "failed") throw new PermanentError(now.error ?? recipe.failed);
  }
}

/** The job that is making this copy, or a new one. Nothing if the copy is there already. */
function jobFor(
  { database, jobs }: Services,
  recipe: Recipe,
  asset: Asset,
  stretch: Stretch | null,
) {
  const { id, ownerId, projectId } = asset;
  return database.db.transaction(async (tx) => {
    await lockOwner(tx, ownerId);
    const work = { type: recipe.type, ownerId, payload: { assetId: id, ...stretch } };
    const running = await jobs.unfinished(work, tx);
    if (running) return running;
    if (await findFinished({ database: { db: tx } }, recipe, asset, stretch)) return;
    return jobs.enqueue({ ...work, projectId }, tx);
  });
}

/** `job` is there only until the copy is finished. */
type Generation = { from: string; how: string; job?: string } & Partial<Stretch>;

type Database = { database: { db: Db | Tx } };

const findCopy = (services: Database, ownerId: string, generation: Generation) =>
  findAsset(
    services,
    ownerId,
    sql`${assetTable.generation} = ${JSON.stringify(generation)}::jsonb`,
  );

/** A finished copy that has all of the stretch, so that a clip trimmed a little needs no new one. */
function findFinished(
  services: Database,
  { how }: Recipe,
  { id, ownerId }: Asset,
  stretch: Stretch | null,
) {
  if (!stretch) return findCopy(services, ownerId, { from: id, how });
  const { generation } = assetTable;
  return findAsset(
    services,
    ownerId,
    sql`${generation} @> ${JSON.stringify({ from: id, how })}::jsonb
      and ${generation}->'job' is null
      and (${generation}->>'startMs')::float8 <= ${stretch.startMs}::float8
      and (${generation}->>'endMs')::float8 >= ${stretch.endMs}::float8`,
  );
}

async function findAsset(
  { database }: Database,
  ownerId: string,
  matches: SQL,
): Promise<Asset | undefined> {
  const [copy] = await database.db
    .select()
    .from(assetTable)
    .where(and(eq(assetTable.ownerId, ownerId), isNull(assetTable.deletedAt), matches))
    .limit(1);
  return copy;
}

/** The part of the original that a copy has. Nothing if it has all of it. */
export function stretchOf({ generation }: Asset): Stretch | null {
  const { startMs, endMs } = (generation ?? {}) as Partial<Stretch>;
  return startMs === undefined || endMs === undefined ? null : { startMs, endMs };
}

/** The words are the same, so nobody has to pay for them twice. */
async function withWords({ assets }: Services, copy: Asset, { transcript }: Asset) {
  if (!transcript || copy.transcript) return copy;
  const { startMs, endMs } = stretchOf(copy) ?? { startMs: 0, endMs: Number.POSITIVE_INFINITY };
  const words = transcript.words
    .filter((word) => word.endMs > startMs && word.startMs < endMs)
    .map((word) => ({
      ...word,
      startMs: Math.max(0, Math.round(word.startMs - startMs)),
      endMs: Math.round(Math.min(word.endMs, endMs) - startMs),
    }));
  return assets.update(copy.id, { transcript: { ...transcript, words } });
}

const generationOf = ({ payload }: Job, how: string): Generation => {
  const { assetId, ...stretch } = payload as { assetId: string } & Partial<Stretch>;
  return { from: assetId, how, ...stretch };
};

/** Makes one copy. */
export async function copyFileJob(
  services: Services,
  recipe: Recipe,
  { job, signal, progress }: JobContext,
) {
  const { assets, storage, config } = services;
  const [asset] = await assets.getMany([job.payload.assetId as string], job.ownerId);
  if (!asset || asset.deletedAt) throw new PermanentError(FILE_GONE);
  const generation = generationOf(job, recipe.how);
  const unfinished = { ...generation, job: job.id };
  const { startMs, endMs } = generation;
  const stretch = endMs === undefined ? null : { startMs: startMs!, endMs };
  const durationMs = stretch ? Math.round(endMs! - startMs!) : asset.durationMs;
  await mkdir(join(config.DATA_DIR, "work"), { recursive: true });
  const work = await mkdtemp(join(config.DATA_DIR, "work", "copy-"));
  try {
    const { ownerId, projectId, kind, attribution } = asset;
    let path = join(work, "stored");
    // An earlier run of this job may have stopped after storing the copy.
    let copy = await findCopy(services, ownerId, unfinished);
    if (!copy?.files.original) {
      // The copy is about as large. Better to know now than after all the work.
      const part = stretch ? durationMs! / (asset.durationMs || durationMs!) : 1;
      if (!copy) await assets.checkRoom(ownerId, Math.round(asset.sizeBytes * part));
      const source = join(work, "source");
      await storage.getFile(assets.fileKey(asset, "original"), source, signal);
      const input = { asset, stretch, source, work };
      const made = await recipe.make(services, input, {
        signal,
        progress: (done) => progress(done * recipe.making),
      });
      path = made.path;
      const file = { mime: made.mime, sizeBytes: (await stat(path)).size };
      copy = copy
        ? await assets.update(copy.id, file)
        : await assets.createIfItFits({
            ...{ ownerId, projectId, kind, ...file, attribution, generation: unfinished },
            name: `${asset.name} (${recipe.label})`.slice(-300),
            status: "processing",
            source: "edited",
          });
    }
    // Not queued: this job already holds a worker, and waiting for another could take forever.
    await ingest(services, {
      job: { ownerId, payload: { assetId: copy.id, path } },
      signal,
      progress: (part) => progress(recipe.making + part * (1 - recipe.making)),
    });
    // Files round their length differently. A clip that ends with the original must fit the copy.
    await assets.update(copy.id, { durationMs, generation });
    return { assetId: copy.id };
  } catch (error) {
    throw inPlainWords(error, recipe.failed);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** People read what a job says when it fails, so no paths and no output of programs. */
function inPlainWords(error: unknown, otherwise: string): unknown {
  // Such as no space left for this person. Trying again by itself would not help.
  if (error instanceof AppError) return new PermanentError(error.message);
  const { code } = error as NodeJS.ErrnoException;
  const failed = error instanceof FfmpegError ? error.reason : code;
  if (failed === "disk-full" || failed === "ENOSPC") return new Error(DISK_FULL);
  return failed ? new Error(otherwise, { cause: error }) : error;
}

/** Deletes a copy that will not be finished. */
export async function copyFileStopped(services: Services, { how }: Recipe, job: Job) {
  const unfinished = { ...generationOf(job, how), job: job.id };
  const copy = await findCopy(services, job.ownerId, unfinished);
  if (copy) await services.assets.erase(copy);
}

/** A clip that shows or plays a file. */
export type FileClip = ClipOf<"video"> | ClipOf<"image"> | ClipOf<"audio">;
export const hasFile = (clip: Clip): clip is FileClip =>
  clip.type === "video" || clip.type === "image" || clip.type === "audio";

/** What a clip is to play instead of its file, and from where. */
export interface Swap {
  clip: FileClip;
  asset: AssetRef;
  /** Leave out to keep the place in the file. */
  inMs?: number;
}

/** Points clips at another copy of the same recording. Cuts, moves, and speed stay as they are. */
export function useCopies(doc: ProjectDoc, swaps: Swap[]): Op[] {
  const added = new Map(swaps.map(({ asset }) => [asset.id, asset]));
  return [
    ...[...added.values()]
      .filter((asset) => !doc.assets[asset.id])
      .map((asset): Op => ({ type: "asset.add", asset })),
    ...swaps.map(
      ({ clip, asset, inMs }): Op => ({
        type: "clip.update",
        clipId: clip.id,
        patch: { assetId: asset.id, ...(inMs !== undefined && { inMs }) },
      }),
    ),
  ];
}

/** These assets, and the files they were copied from, back to the first. */
export async function withSources({ assets }: Services, ownerId: string, ids: string[]) {
  const known = new Map<string, Asset>();
  for (let next = ids; next.length; ) {
    const found = await assets.getMany([...new Set(next)], ownerId);
    for (const asset of found) known.set(asset.id, asset);
    next = found.flatMap((asset) => copyOf(asset)?.assetId ?? []).filter((id) => !known.has(id));
  }
  return known;
}

/** The copy that this edit made, if a file is that copy or was made from it. */
export function copyMadeBy(known: Map<string, Asset>, assetId: string, edit: CopyEdit) {
  /** Where in the file from before the edit this one starts. */
  let startMs = 0;
  let later = false;
  for (let asset = known.get(assetId); asset; ) {
    const copy = copyOf(asset);
    if (!copy) return;
    startMs += (asset.generation!.startMs as number | undefined) ?? 0;
    const from = known.get(copy.assetId);
    if (copy.edit === edit) return { from: from?.deletedAt ? undefined : from, startMs, later };
    later = true;
    asset = from;
  }
}

/** Takes an edit back: clips play the file from before it. */
export async function useOriginals(
  services: Services,
  ownerId: string,
  { doc, clips, edit }: { doc: ProjectDoc; clips: FileClip[]; edit: CopyEdit },
) {
  const known = await withSources(
    services,
    ownerId,
    clips.map((clip) => clip.assetId),
  );
  const swaps: Swap[] = [];
  let [found, others] = [0, false];
  for (const clip of clips) {
    const copy = copyMadeBy(known, clip.assetId, edit);
    if (!copy) continue;
    found++;
    if (!copy.from) continue;
    others ||= copy.later;
    const asset = Assets.ref(copy.from);
    const moved = clip.type !== "image" && copy.startMs > 0;
    swaps.push({ clip, asset, ...(moved && { inMs: thousandths(clip.inMs + copy.startMs) }) });
  }
  /** `others`: an edit made after this one is gone too. */
  return { ops: useCopies(doc, swaps), found, others };
}

/** As exact as the project keeps the place in a file. */
export const thousandths = (ms: number) => Math.round(ms * 1000) / 1000;
