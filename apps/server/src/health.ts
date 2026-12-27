import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gt, sql } from "drizzle-orm";
import { workers } from "./db/schema.ts";
import type { Services } from "./services.ts";

const run = promisify(execFile);
/** A worker says it is alive every 20 seconds. */
const WORKER_SILENT_MS = 60_000;

/** What this server depends on, for whatever starts, stops, or watches it. */
export function createHealth({ config, database, storage, log }: Services) {
  const passes = async (name: string, check: () => Promise<unknown>) => {
    try {
      const late = new Promise((_, reject) => {
        setTimeout(() => reject(new Error("No answer in 5 seconds.")), 5000).unref();
      });
      return (await Promise.race([check(), late])) !== false;
    } catch (err) {
      log.warn({ err, check: name }, "not ready");
      return false;
    }
  };
  return async () => {
    const [databaseOk, storageOk, workerOk, ffmpegOk] = await Promise.all([
      passes("database", () => database.db.execute(sql`select 1`)),
      passes("storage", () => storage.check()),
      passes("worker", async () => {
        const recent = gt(workers.seenAt, new Date(Date.now() - WORKER_SILENT_MS));
        return (await database.db.$count(workers, recent)) > 0;
      }),
      passes("ffmpeg", () => run(config.FFMPEG_PATH, ["-version"])),
    ]);
    // A web-only process can serve people while the workers are away.
    const alone = config.ROLE === "web";
    return {
      ok: databaseOk && storageOk && (alone || (workerOk && ffmpegOk)),
      database: databaseOk,
      storage: storageOk,
      worker: workerOk,
      ...(!alone && { ffmpeg: ffmpegOk }),
    };
  };
}
