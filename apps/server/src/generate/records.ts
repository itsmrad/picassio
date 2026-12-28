import { newId } from "@picassio/core";
import { and, eq, ne } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { generationRecords } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { FinalRequest } from "./request.ts";

/** We said no, to keep people from being imitated. A missing key or a wrong size is not that. */
const REFUSALS = ["real_person", "not_checked", "voice_not_verified", "voice_not_listed"];

type Row = typeof generationRecords.$inferInsert;

const asked = ({ kind, model, prompt, voice, params }: FinalRequest) => ({
  ...{ kind, model, prompt, voice },
  lyrics: params.lyrics,
});

/** Waits for a check, and writes down when it refuses. */
export async function recordRefusal(
  db: Db,
  ownerId: string,
  request: FinalRequest,
  check: Promise<void>,
) {
  try {
    await check;
  } catch (error) {
    if (error instanceof AppError && REFUSALS.includes(error.code)) {
      const why = { outcome: "refused", reason: `${error.code}: ${error.message}` } as const;
      await db
        .insert(generationRecords)
        .values({ id: newId("rec"), ownerId, ...asked(request), ...why });
    }
    throw error;
  }
}

/** Written before a request leaves, so that nothing is made without a record. */
export async function recordSending(
  db: Db,
  request: FinalRequest,
  about: Pick<Row, "id" | "ownerId" | "assetId" | "givenSha256">,
) {
  const outcome = "sent";
  await db
    .insert(generationRecords)
    .values({ ...about, ...asked(request), outcome })
    // The server stopped before it was sent, and this is the same try.
    .onConflictDoUpdate({ target: generationRecords.id, set: { outcome, reason: null } });
}

export async function recordResult(
  db: Db | Tx,
  id: string,
  result: Partial<Pick<Row, "outcome" | "reason" | "madeSha256" | "requestId">>,
) {
  // A worker that lost the job can fail after another has finished it.
  const open = ne(generationRecords.outcome, "made");
  await db
    .update(generationRecords)
    .set(result)
    .where(and(eq(generationRecords.id, id), open));
}
