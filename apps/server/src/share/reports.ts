import { randomUUID } from "node:crypto";
import { asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { assets, reports } from "../db/schema.ts";

/** Anyone with a link can report it, so a video keeps no more than this. */
const MOST_REPORTS = 20;

/** In a query with `assets`: somebody reported this video, and it was not kept. */
export const hidden = sql`(
  exists (select 1 from reports r where r.asset_id = ${assets.id})
  and not exists (select 1 from reports r where r.asset_id = ${assets.id} and r.decision = 'kept')
)`;

export async function addReport(
  db: Db,
  report: Pick<typeof reports.$inferSelect, "ownerId" | "assetId" | "shareId" | "title" | "reason">,
) {
  const before = await db.$count(reports, eq(reports.assetId, report.assetId));
  if (before < MOST_REPORTS) await db.insert(reports).values({ id: randomUUID(), ...report });
}

/** Reports nobody has decided on, oldest first, with the video's file while there is one. */
export const waitingReports = (db: Db) =>
  db
    .select({ report: reports, files: assets.files })
    .from(reports)
    .leftJoin(assets, eq(assets.id, reports.assetId))
    .where(isNull(reports.decision))
    .orderBy(asc(reports.createdAt));

/** Shows a video again, or hides it for good. False when no report names this link. */
export async function decide(db: Db, shareId: string, decision: "kept" | "removed") {
  const [named] = await db.select().from(reports).where(eq(reports.shareId, shareId)).limit(1);
  if (!named) return false;
  await db.update(reports).set({ decision }).where(eq(reports.assetId, named.assetId));
  return true;
}
