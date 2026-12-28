import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Asset } from "../assets/service.ts";
import { type Config, isAtHome } from "../env.ts";
import { AppError, PlainError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import { DISK_FULL, ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { openShots, type ShotToFilm } from "./browser.ts";

export const SHOTS_JOB = "scene.shots";
export const FPS = 24;
/** The page is drawn at this part of the full size, then made larger. */
const DRAWN = 2 / 3;
const LONGEST_MS = 60 * 60_000;
const BYTES_A_SECOND = 1_200_000;
export const SIZES = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
};
export type Shape = keyof typeof SIZES;

/**
 * Pages that a model wrote are foreign code. Until somebody has reviewed how they are held in, only
 * people who run Picassio on their own computer can film them.
 */
export const mayFilmPages = ({ APP_URL, NODE_ENV }: Pick<Config, "APP_URL" | "NODE_ENV">) =>
  isAtHome(APP_URL) && NODE_ENV !== "production";

/** Stays with the video of a shot, so that it can be filmed after a restart. */
interface FilmedShot extends ShotToFilm {
  shape: Shape;
}
const shotOf = ({ generation }: Pick<Asset, "generation">) =>
  generation?.webShot as FilmedShot | undefined;

/** Puts the filming in the queue. Each shot is a video of its own, in the project at once. */
export async function startShots(
  services: Services,
  { ownerId, projectId }: { ownerId: string; projectId: string },
  name: string,
  shape: Shape,
  shots: ShotToFilm[],
): Promise<Asset[]> {
  const { assets, database, jobs } = services;
  const going = await jobs.unfinished({ type: SHOTS_JOB, ownerId, payload: {} });
  if (going) {
    const text = "Shots are being filmed for you already. Wait for them with progress.";
    throw new AppError(429, "one_at_a_time", text);
  }
  const files: Asset[] = [];
  for (const shot of shots) {
    files.push(
      await assets.createIfItFits({
        ...{ ownerId, projectId, kind: "video", name: `${name}: ${shot.id}` },
        ...{ status: "processing", source: "generated", mime: "video/mp4", fps: FPS },
        ...SIZES[shape],
        sizeBytes: Math.round(shot.duration * BYTES_A_SECOND),
        durationMs: Math.round(shot.duration * 1000),
        generation: { webShot: { ...shot, shape } },
      }),
    );
  }
  const payload = { assetIds: files.map(({ id }) => id) };
  await database.db.transaction((tx) =>
    jobs.enqueue({ type: SHOTS_JOB, ownerId, projectId, payload, maxAttempts: 2 }, tx),
  );
  return files;
}

const idsOf = ({ payload }: Job) => (payload as { assetIds: string[] }).assetIds;

/** Films each shot into its own video. One that does not work does not stop the others. */
export async function filmShots(
  services: Services,
  { job, signal: jobSignal, progress }: JobContext,
) {
  const { assets, config, ffmpeg } = services;
  if (!mayFilmPages(config)) throw new PermanentError("Web pages cannot be filmed on this server.");
  const all = await Promise.all(idsOf(job).map((id) => assets.forCleanUp(id)));
  const waiting = all.filter((one) => one?.status === "processing" && !one.deletedAt) as Asset[];
  const [first] = waiting;
  if (!first) return {};
  const signal = AbortSignal.any([jobSignal, AbortSignal.timeout(LONGEST_MS)]);
  const total = waiting.reduce((sum, one) => sum + framesOf(shotOf(one)!), 0);
  let done = 0;
  const work = await newWork(services, "shots", first);

  const film = async (asset: Asset) => {
    const { shape, ...shot } = shotOf(asset)!;
    const { width, height } = SIZES[shape];
    const path = join(work, `${asset.id}.mp4`);
    const frames = framesOf(shot);
    const camera = await openShots(config, { width, height, scale: DRAWN }, signal);
    try {
      const page = await camera.open({ ...shot, captions: false });
      await ffmpeg.run(
        [
          ...["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "pipe:0"],
          "-vf",
          `scale=${width}:${height}:flags=lanczos:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`,
          ...["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-threads", "2"],
          ...["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709"],
          ...["-color_trc", "bt709", "-movflags", "+faststart", path],
        ],
        {
          signal,
          timeoutMs: LONGEST_MS,
          write: async (stdin) => {
            for (let frame = 0; frame < frames; frame++) {
              const picture = await page.picture(frame / FPS);
              if (!stdin.write(picture))
                await new Promise<void>((go) => {
                  stdin.once("drain", go).once("close", go);
                });
              progress(++done / total, "Filming the shots");
            }
            stdin.end();
          },
        },
      );
    } finally {
      await camera.close();
    }
    await assets.update(asset.id, { sizeBytes: (await stat(path)).size });
    await ingest(services, {
      job: { ...job, payload: { assetId: asset.id, path, again: false } },
      ...{ signal, progress: () => {} },
    });
  };
  const next = async () => {
    for (let asset = waiting.shift(); asset; asset = waiting.shift()) {
      try {
        await film(asset);
      } catch (error) {
        signal.throwIfAborted();
        if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new PlainError(DISK_FULL);
        const isPlain = error instanceof PlainError || error instanceof AppError;
        if (!isPlain)
          services.log.warn({ err: error, asset: asset.id }, "a shot could not be filmed");
        const why = isPlain ? error.message : "This shot could not be filmed. Film it again.";
        await assets.update(asset.id, { status: "failed", error: why, files: {}, sizeBytes: 0 });
      }
    }
  };
  try {
    const browsers = Math.min(config.SCENES_BROWSERS, waiting.length);
    const ends = await Promise.allSettled(Array.from({ length: browsers }, next));
    if (jobSignal.aborted) throw jobSignal.reason;
    if (signal.aborted) throw new PermanentError("The shots take too long to film. Draw less.");
    for (const end of ends) if (end.status === "rejected") throw end.reason;
    return {};
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
const framesOf = ({ duration }: Pick<ShotToFilm, "duration">) => Math.round(duration * FPS);

/** Shots that were not filmed when the work ended say so. */
export async function shotsStopped({ assets }: Services, job: Job) {
  const error = job.status === "cancelled" ? "Filming was stopped." : (job.error ?? "Failed.");
  for (const id of idsOf(job)) {
    const asset = await assets.forCleanUp(id);
    if (asset?.status !== "processing") continue;
    await assets.update(id, { status: "failed", error, files: {}, sizeBytes: 0 });
    await assets.removeImported(id);
  }
}
