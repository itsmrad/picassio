import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Services } from "../services.ts";
import { exportStopped, forgetSnapshots, runExport } from "./export.ts";
import { findChip } from "./hardware.ts";
import { ingest, ingestStopped } from "./ingest.ts";

/** Registers the jobs that work on media files. */
export function registerMediaJobs(services: Services) {
  const { jobs, config, log, ffmpeg } = services;
  const chip = config.HARDWARE_ENCODING ? findChip(ffmpeg) : Promise.resolve(null);
  chip.then((encoder) => log.info({ encoder }, "hardware video encoder"));
  jobs.handle("asset.ingest", (context) => ingest(services, context), {
    stopped: (job) => ingestStopped(services, job),
  });
  jobs.handle("export", (context) => runExport(services, context, chip), {
    stopped: (job) => exportStopped(services, job),
  });
  const tidy = () => {
    const old = new Date(Date.now() - KEEP_MS);
    for (const clean of [sweep(config.DATA_DIR), forgetSnapshots(services, old)]) {
      clean.catch((err) => log.warn({ err }, "sweep failed"));
    }
  };
  tidy();
  setInterval(tidy, 3600_000).unref();
}

const KEEP_MS = 3 * 24 * 3600_000;

/** Deletes uploads and work that nobody has touched for days: given up, or left by a crash. */
async function sweep(dataDir: string) {
  for (const folder of ["uploads", "work"].map((name) => join(dataDir, name))) {
    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name);
      const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: Date.now() }));
      if (Date.now() - mtimeMs > KEEP_MS) await rm(path, { recursive: true, force: true });
    }
  }
}
