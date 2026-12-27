import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, statfs } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gt, sql } from "drizzle-orm";
import { workers } from "./db/schema.ts";
import type { Services } from "./services.ts";

const run = promisify(execFile);
/** A worker says it is alive every 20 seconds. */
const WORKER_SILENT_MS = 60_000;
/** Anyone may ask, so one answer serves everyone for this long. */
const REUSE_MS = 5000;
const MIN_FREE_BYTES = 1024 ** 3;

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
  /** Uploads and work in progress use this disk, also when finished files are kept elsewhere. */
  const checkDisk = async () => {
    const folder = join(config.DATA_DIR, "uploads");
    await mkdir(folder, { recursive: true });
    await access(folder, constants.W_OK);
    const { bavail, bsize } = await statfs(folder);
    if (bavail * bsize < MIN_FREE_BYTES) throw new Error("Less than 1 GB of disk is free.");
  };
  const look = async () => {
    const [databaseOk, storageOk, workerOk, ffmpegOk] = await Promise.all([
      passes("database", () => database.db.execute(sql`select 1`)),
      passes("storage", () => Promise.all([storage.check(), checkDisk()])),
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
  let last: { at: number; answer: ReturnType<typeof look> } | undefined;
  return () => {
    if (!last || Date.now() - last.at >= REUSE_MS) last = { at: Date.now(), answer: look() };
    return last.answer;
  };
}
