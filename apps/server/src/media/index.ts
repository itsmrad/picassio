import type { Services } from "../services.ts";
import { ingest } from "./ingest.ts";

/** Registers the jobs that work on media files. */
export function registerMediaJobs(services: Services) {
  services.jobs.handle("asset.ingest", (context) => ingest(services, context));
}
