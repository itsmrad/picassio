import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { fetchLink, LINK_JOB, linkStopped } from "../assets/from-link.ts";
import { FILM_JOB, filmScene, filmStopped } from "../scenes/film.ts";
import type { Services } from "../services.ts";
import { filmShots, SHOTS_JOB, shotsStopped } from "../shots/film.ts";
import { exportStopped, forgetSnapshots, forgetUnasked, runExport } from "./export.ts";
import { findChip } from "./hardware.ts";
import { ingest, ingestStopped } from "./ingest.ts";

/** Registers the jobs that work on media files. */
export function registerMediaJobs(services: Services) {
  const { jobs, config, log, ffmpeg } = services;
  const chip = findChip(ffmpeg, config.HARDWARE_ENCODING);
  chip.then((encoder) => log.info({ encoder }, "hardware video encoder"));
  jobs.handle("asset.ingest", (context) => ingest(services, context), {
    // A long film takes many minutes, and other people's files wait in the same queue.
    perPerson: 2,
    stopped: (job) => ingestStopped(services, job),
  });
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
  jobs.handle(SHOTS_JOB, (context) => filmShots(services, context), {
    ...{ perPerson: 1, alone: true, long: true },
    stopped: (job) => shotsStopped(services, job),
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
