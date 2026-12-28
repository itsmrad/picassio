import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { assets, reports } from "../db/schema.ts";

/** Anyone with a link can report it, so no more than this wait for a decision on one video. */
const MOST_REPORTS = 20;

/** In a query with `assets`: somebody reported this video, and it was not kept. */
export const hidden = sql`(
  exists (select 1 from reports r where r.asset_id = ${assets.id})
  and not exists (select 1 from reports r where r.asset_id = ${assets.id} and r.decision = 'kept')
)`;

export const isHidden = async (db: Db, assetId: string) =>
  (await db.$count(assets, and(eq(assets.id, assetId), hidden))) > 0;

/** False when too many are waiting, and this one was not saved. */
export async function addReport(
  db: Db,
  report: Pick<typeof reports.$inferSelect, "ownerId" | "assetId" | "shareId" | "title" | "reason">,
) {
  const waiting = and(eq(reports.assetId, report.assetId), isNull(reports.decision));
  if ((await db.$count(reports, waiting)) >= MOST_REPORTS) return false;
  await db.insert(reports).values({ id: randomUUID(), ...report });
  return true;
}

/** Reports nobody has decided on, oldest first, with the video's file while there is one. */
export const waitingReports = (db: Db) =>
  db
    .select({ report: reports, files: assets.files })
    .from(reports)
    .leftJoin(assets, eq(assets.id, reports.assetId))
    .where(isNull(reports.decision))
    .orderBy(asc(reports.createdAt));

/** Strangers write these, and must not be able to add or hide lines in a terminal. */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Bidi_Control}]+/gu, " ");

/** Shows a video again, or hides it for good. False when no report names this link. */
export async function decide(db: Db, shareId: string, decision: "kept" | "removed") {
  const [named] = await db.select().from(reports).where(eq(reports.shareId, shareId)).limit(1);
  if (!named) return false;
  await db.update(reports).set({ decision }).where(eq(reports.assetId, named.assetId));
  return true;
}
