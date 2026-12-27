import type { Services } from "../services.ts";
import { runExport, sweepWork } from "./export.ts";
import { ingest } from "./ingest.ts";

/** Registers the jobs that work on media files. */
export function registerMediaJobs(services: Services) {
  services.jobs.handle("asset.ingest", (context) => ingest(services, context));
  services.jobs.handle("export", (context) => runExport(services, context));
  void sweepWork(services.config.DATA_DIR).catch((err) =>
    services.log.warn({ err }, "could not clean the work folder"),
  );
}
