import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { fetchLink, LINK_JOB, linkStopped } from "../assets/from-link.ts";
import type { Services } from "../services.ts";
import { exportStopped, forgetSnapshots, runExport } from "./export.ts";
import { ingest, ingestStopped } from "./ingest.ts";

/** Registers the jobs that work on media files. */
export function registerMediaJobs(services: Services) {
  const { jobs, config, log } = services;
  jobs.handle("asset.ingest", (context) => ingest(services, context), {
    // A long film takes many minutes, and other people's files wait in the same queue.
    perPerson: 2,
    stopped: (job) => ingestStopped(services, job),
  });
  jobs.handle(LINK_JOB, (context) => fetchLink(services, context), {
    ...{ waits: true, perPerson: 2 },
    stopped: (job) => linkStopped(services, job),
  });
  jobs.handle("export", (context) => runExport(services, context), {
    // Each uses many cores, and imports wait in the same queue.
    ...{ perPerson: 1, long: true },
    stopped: (job) => exportStopped(services, job),
  });
  const tidy = () => {
    const old = new Date(Date.now() - KEEP_SNAPSHOTS_MS);
    for (const clean of [sweep(config.DATA_DIR), forgetSnapshots(services, old)]) {
      clean.catch((err) => log.warn({ err }, "sweep failed"));
    }
  };
  tidy();
  setInterval(tidy, 3600_000).unref();
}

const DAY = 24 * 3600_000;
/** Work is large, and only saves time for another try. Without an upload there is no other try. */
const KEEP_MS = { uploads: 3 * DAY, work: DAY };
const KEEP_SNAPSHOTS_MS = 3 * DAY;

/** Deletes uploads and work that nobody has touched for days: given up, or left by a crash. */
async function sweep(dataDir: string) {
  for (const [kind, keepMs] of Object.entries(KEEP_MS)) {
    const folder = join(dataDir, kind);
    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name);
      const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: Date.now() }));
      if (Date.now() - mtimeMs > keepMs) await rm(path, { recursive: true, force: true });
    }
  }
}
