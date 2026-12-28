import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { fetchLink, LINK_JOB, linkStopped } from "../assets/from-link.ts";
import { GoOnAs, type Job, type JobContext } from "../jobs/queue.ts";
import { FILM_JOB, filmScene, filmStopped } from "../scenes/film.ts";
import type { Services } from "../services.ts";
import { exportStopped, forgetSnapshots, forgetUnasked, runExport } from "./export.ts";
import { findChip } from "./hardware.ts";
import { FILM_MS, ingestStopped, makePreviews, makeReady } from "./ingest.ts";

const PREVIEWS = "asset.ingest.previews";
const FILM = "asset.ingest.film";

/** Registers the jobs that work on media files. */
export function registerMediaJobs(services: Services) {
  const { jobs, config, log, ffmpeg } = services;
  const chip = findChip(ffmpeg, config.HARDWARE_ENCODING);
  chip.then((encoder) => log.info({ encoder }, "hardware video encoder"));
  const stopped = (job: Job) => ingestStopped(services, job);
  const resultOf = ({ job }: JobContext) => ({ assetId: job.payload.assetId });
  const previews = async (context: JobContext) => {
    const { limitMs } = context.job.payload as { limitMs: number };
    await makePreviews(services, context, limitMs);
    return resultOf(context);
  };
  jobs.handle(
    "asset.ingest",
    async (context) => {
      const { kind, durationMs, limitMs } = await makeReady(services, context);
      if (kind === "image") return resultOf(context);
      return new GoOnAs(durationMs > FILM_MS ? FILM : PREVIEWS, { limitMs });
    },
    // Takes seconds, and people wait for it before they can begin.
    { places: 4, perPerson: 2, stopped },
  );
  jobs.handle(PREVIEWS, previews, { perPerson: 2, stopped });
  // These take many minutes. A short file, or an export, must not wait behind them, and gets the
  // larger share of the machine.
  const films = Math.ceil(config.WORKER_CONCURRENCY / 2);
  jobs.handle(FILM, previews, { places: films, perPerson: 2, stopped });
  jobs.handle(LINK_JOB, (context) => fetchLink(services, context), {
    ...{ waits: true, perPerson: 2 },
    stopped: (job) => linkStopped(services, job),
  });
  jobs.handle("export", (context) => runExport(services, context, chip), {
    // Each uses many cores, and imports wait in the same queue.
    ...{ perPerson: 1, long: true },
    stopped: (job) => exportStopped(services, job),
  });
  jobs.handle(FILM_JOB, (context) => filmScene(services, context), {
    // Several browsers draw at once, so two of them would take the whole machine.
    ...{ perPerson: 1, alone: true, long: true },
    stopped: (job) => filmStopped(services, job),
  });
  const tidy = () => {
    const old = new Date(Date.now() - KEEP_SNAPSHOTS_MS);
    for (const clean of [sweep(services), forgetSnapshots(services, old)]) {
      clean.catch((err) => log.warn({ err }, "sweep failed"));
    }
  };
  tidy();
  setInterval(tidy, 3600_000).unref();
}

const DAY = 24 * 3600_000;
/** Work is large, and only saves time for another try. Without an upload there is no other try. */
const KEEP_MS = {
  uploads: 3 * DAY,
  work: DAY,
  // Someone may still be playing them when the whole copy is there.
  parts: 3600_000,
};
const KEEP_SNAPSHOTS_MS = 3 * DAY;

/** Deletes uploads and work that nobody has touched for days: given up, or left by a crash. */
export async function sweep(services: Services) {
  const problems: unknown[] = [];
  for (const [kind, keepMs] of Object.entries(KEEP_MS)) {
    const folder = join(services.config.DATA_DIR, kind);
    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name);
      const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: Date.now() }));
      if (Date.now() - mtimeMs <= keepMs) continue;
      try {
        if (kind === "work") await forgetUnasked(services, name);
        await rm(path, { recursive: true, force: true });
      } catch (error) {
        problems.push(error);
      }
    }
  }
  if (problems.length) throw new AggregateError(problems, "Some old files could not go yet.");
}
