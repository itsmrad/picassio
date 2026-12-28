import { sql } from "drizzle-orm";
import type { EnqueueInput } from "../jobs/queue.ts";
import type { Services } from "../services.ts";

/** Makes a project of one clip. Changes nothing but projects, so it takes the same permission as an edit. */
export const MAKE = "smart.highlight";

/**
 * Starts a job, or answers with the one that is already doing the same, so a double click is free.
 * What is in `more` does not make it another one.
 */
export function startOnce(
  { database, jobs }: Pick<Services, "database" | "jobs">,
  input: EnqueueInput,
  more: Record<string, unknown> = {},
) {
  const same = JSON.stringify([input.type, input.ownerId, input.payload]);
  return database.db.transaction(async (tx) => {
    // The same requests wait for each other here.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${same}, 0))`);
    const payload = { ...input.payload, ...more };
    const going = await jobs.unfinished(input, tx);
    // In another project it is for others to see, and counts towards that one.
    if (going?.projectId === (input.projectId ?? null)) return going;
    return jobs.enqueue({ ...input, payload }, tx);
  });
}
