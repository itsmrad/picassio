import { newId, type TranscriptWord } from "@picassio/core";
import { and, eq, sql } from "drizzle-orm";
import { assets, jobs } from "../src/db/schema.ts";
import type { Services } from "../src/services.ts";

/** Listening to a file takes a paid key or a large model, so a test says when it starts and ends. */
export async function startListening({ database: { db } }: Services, assetId: string) {
  const [asset] = await db.select().from(assets).where(eq(assets.id, assetId));
  const { ownerId, projectId } = asset!;
  const [job] = await db
    .insert(jobs)
    .values({
      ...{ id: newId("tsk"), type: "asset.transcribe", payload: { assetId }, ownerId, projectId },
      // No worker takes it over.
      ...{ status: "running", workerId: "test", leaseUntil: new Date(Date.now() + 3600_000) },
    })
    .returning();
  return job!;
}

export async function endListening(
  { assets: files, database: { db } }: Services,
  assetId: string,
  transcript: { language: string; words: TranscriptWord[] },
) {
  await files.update(assetId, { transcript });
  await db
    .update(jobs)
    .set({ status: "succeeded", finishedAt: new Date() })
    .where(and(eq(jobs.type, "asset.transcribe"), sql`${jobs.payload} ->> 'assetId' = ${assetId}`));
}
