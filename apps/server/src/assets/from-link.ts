import { mkdir, rename, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import { lockOwner } from "../db/client.ts";
import { assets as assetTable, jobs as jobTable } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { importLink, readLink } from "../style/import-link.ts";
import { plainName } from "../text.ts";
import { newWork } from "../work.ts";
import type { Asset } from "./service.ts";

export const LINK_JOB = "asset.link";
/** As long as a transcript can be. */
const LIMITS = { maxMinutes: 180, timeoutMs: 60 * 60_000, height: 1080 };
const MIMES: Record<string, string> = { ".webm": "video/webm", ".mkv": "video/x-matroska" };

/** Fetches one video into the library. The asset is there at once, and gets ready like an upload. */
export async function addFromLink(
  { assets, database, jobs }: Pick<Services, "assets" | "database" | "jobs">,
  ownerId: string,
  { url, projectId = null }: { url: string; projectId?: string | null },
): Promise<{ asset: Asset; job: Job }> {
  const link = readLink(url);
  await assets.checkRoom(ownerId, 1);
  return database.db.transaction(async (tx) => {
    // The same link twice waits here, so that a double click fetches it once.
    await lockOwner(tx, ownerId);
    const same = { url: link.url, projectId };
    const running = await jobs.unfinished({ type: LINK_JOB, ownerId, payload: same }, tx);
    if (running) {
      const assetId = running.payload.assetId as string;
      const [asset] = await tx.select().from(assetTable).where(eq(assetTable.id, assetId));
      if (asset && !asset.deletedAt) return { asset, job: running };
    }
    // One that could not be fetched before gets another try, instead of a second card beside it.
    const [failed] = await tx
      .select({ id: assetTable.id })
      .from(assetTable)
      .innerJoin(jobTable, sql`${jobTable.payload} ->> 'assetId' = ${assetTable.id}`)
      .where(
        and(
          ...[eq(assetTable.ownerId, ownerId), eq(assetTable.status, "failed")],
          ...[eq(assetTable.sizeBytes, 0), isNull(assetTable.deletedAt)],
          projectId ? eq(assetTable.projectId, projectId) : isNull(assetTable.projectId),
          ...[eq(jobTable.ownerId, ownerId), eq(jobTable.type, LINK_JOB)],
          sql`${jobTable.payload} @> ${JSON.stringify(same)}::jsonb`,
        ),
      )
      .limit(1);
    const asset = failed
      ? await assets.update(failed.id, { status: "processing", error: null }, tx)
      : await assets.create(
          {
            ...{ ownerId, projectId, name: `${link.site} video`, kind: "video", mime: "video/mp4" },
            ...{ status: "processing", source: "upload", sizeBytes: 0 },
          },
          tx,
        );
    const payload = { assetId: asset.id, ...same };
    const job = await jobs.enqueue({ type: LINK_JOB, ownerId, projectId, payload }, tx);
    return { asset, job };
  });
}

/** Whoever left the project left the file to its owner, whose space is not theirs to fill. */
function stillTheirs(asset: Asset, ownerId: string) {
  if (asset.ownerId === ownerId) return asset;
  throw new PermanentError(
    "This video belongs to the owner of the project now. Add its link again.",
  );
}

/** Fetches the video and hands it to the media worker, as the end of an upload does. */
export async function fetchLink(services: Services, { job, signal, progress }: JobContext) {
  const { assets, config } = services;
  const { ownerId } = job;
  const { assetId, url } = job.payload as { assetId: string; url: string };
  const find = async () => {
    const asset = await assets.get(assetId, ownerId).catch((error) => {
      throw error instanceof AppError ? new PermanentError("This video was deleted.") : error;
    });
    return stillTheirs(asset, ownerId);
  };
  const asset = await find();
  // An earlier try got as far as handing it over.
  if (asset.sizeBytes) return { assetId };
  await assets.update(assetId, { status: "processing", error: null });
  progress(0.05, "Getting the video");
  const dir = await newWork(services, "link", asset);
  try {
    const { path, title } = await importLink(readLink(url), {
      ...{ program: config.YTDLP_PATH, ffmpeg: config.FFMPEG_PATH, dir, signal },
      cookies: config.IMPORT_COOKIES_FILE,
      ...{ ...LIMITS, maxBytes: config.MAX_UPLOAD_BYTES },
      progress: (done) => progress(0.05 + done * 0.9, "Getting the video"),
    });
    await find();
    const mime = MIMES[extname(path)] ?? asset.mime;
    await handOver(services, asset, path, { name: plainName(title), mime });
    return { assetId };
  } catch (error) {
    if (error instanceof AppError) throw new PermanentError(error.message);
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Gives a video that was fetched or made to the media worker, for an asset that waits for it. */
export async function handOver(
  { assets, config, database }: Services,
  { id: assetId, ownerId }: Asset,
  path: string,
  change: Pick<Partial<Asset>, "name" | "mime"> = {},
) {
  const { size: sizeBytes } = await stat(path);
  const upload = assets.uploadPath(assetId);
  await mkdir(join(config.DATA_DIR, "uploads"), { recursive: true });
  await rename(path, upload);
  await database.db.transaction(async (tx) => {
    await lockOwner(tx, ownerId);
    await assets.checkRoom(ownerId, sizeBytes, tx);
    const known = stillTheirs(await assets.update(assetId, { ...change, sizeBytes }, tx), ownerId);
    await assets.ingest(known, upload, tx);
  });
}

/** Says on the asset why there is no video, also when the job never started. */
export async function linkStopped(
  { assets }: Services,
  job: Job,
  stopped = "Fetching this video was stopped.",
) {
  const assetId = job.payload.assetId as string;
  const asset = await assets.forCleanUp(assetId);
  if (!asset || asset.sizeBytes) return;
  await rm(assets.uploadPath(assetId), { force: true });
  const error = job.status === "cancelled" ? stopped : job.error;
  await assets.update(assetId, { status: "failed", error });
}
