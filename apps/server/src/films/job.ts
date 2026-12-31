import { join } from "node:path";
import { forLog } from "../agent/errors.ts";
import { handOver, linkStopped } from "../assets/from-link.ts";
import { makesFilms } from "../env.ts";
import { AppError, PlainError } from "../errors.ts";
import { type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { FPS, filesOf, inFolder } from "./index-page.ts";
import { AT_ONCE, WAITS } from "./line.ts";
import { filmShot, removeLeft } from "./locked.ts";
import { madeFor, TAKE_JOB } from "./store.ts";

/** "about 40 s", "about 3 min". */
export const inWords = (seconds: number) =>
  seconds < 90
    ? `about ${Math.max(5, Math.ceil(seconds / 5) * 5)} s`
    : `about ${Math.round(seconds / 60)} min`;

/** Why a shot has no video, when a person did not want it any more. */
export const STOPPED = "Filming this shot was stopped.";

export function registerFilmJobs(services: Services) {
  if (makesFilms(services.config))
    removeLeft(services).catch((error) => services.log.warn(forLog(error), "film clean-up failed"));
  services.jobs.handle(TAKE_JOB, (context) => filmTake(services, context), {
    places: AT_ONCE,
    stopped: (job) => linkStopped(services, job, STOPPED),
  });
}

/** Films one shot and hands the video over, as the end of an upload does. */
async function filmTake(services: Services, { job, signal, progress }: JobContext) {
  const { assets } = services;
  const { ownerId } = job;
  const { assetId } = job.payload as { assetId: string };
  if (!makesFilms(services.config) || !job.askedHere)
    throw new PermanentError("Ask for this shot again on the computer that runs Picassio.");
  const made = await madeFor(services.database.db, assetId);
  if (!made || !job.projectId) throw new PermanentError("This shot was deleted.");
  try {
    const asset = await assets.get(assetId, ownerId);
    // An earlier try got as far as handing it over.
    if (asset.sizeBytes) return { assetId };
    const pictures = made.duration * FPS;
    await inFolder(
      services,
      { ownerId, projectId: job.projectId },
      filesOf(made),
      async (folder, dir) => {
        const path = join(dir, "film.mp4");
        let begin: { at: number; share: number } | undefined;
        let least = Number.POSITIVE_INFINITY;
        progress(0.02, "Filming");
        await filmShot(services, folder, path, {
          signal,
          waits: () => progress(0.02, WAITS),
          progress(share) {
            // The first pictures also wait for the browser.
            begin ??= { at: Date.now(), share };
            const done = share - begin.share;
            const seconds = (Date.now() - begin.at) / 1000;
            // It never goes up: a person who waits would lose trust in it.
            if (done * pictures >= 5) least = Math.min(least, (seconds / done) * (1 - share));
            const left = Number.isFinite(least) && `Filming, ${inWords(least)} left`;
            progress(0.05 + share * 0.9, left || "Filming");
          },
        });
        await handOver(services, asset, path);
      },
    );
    return { assetId };
  } catch (error) {
    // It is deleted, too much to draw, or there is no Docker. Trying again does not help.
    if (error instanceof AppError || error instanceof PlainError)
      throw new PermanentError(error.message);
    throw error;
  }
}
