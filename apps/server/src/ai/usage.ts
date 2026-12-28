import { and, desc, eq, gte, type SQL, sql } from "drizzle-orm";
import { may } from "../access/project.ts";
import type { Database } from "../db/client.ts";
import { projects, usage } from "../db/schema.ts";
import { shownUsage } from "../shown.ts";

/** What a person's AI calls cost: in total, and by provider, project, and run. */
export async function usageReport(
  { db }: Database,
  ownerId: string,
  filter: { days: number; projectId?: string },
) {
  const where = and(
    eq(usage.ownerId, ownerId),
    gte(usage.createdAt, new Date(Date.now() - filter.days * 86_400_000)),
    filter.projectId ? eq(usage.projectId, filter.projectId) : undefined,
  );
  // Money for calls that are still running is set aside, and only part of it may be spent.
  const setAside = sql`${usage.status} in ('reserved', 'sent')`;
  const usd =
    sql<number>`coalesce(sum(${usage.costUsd}) filter (where not ${setAside}), 0)`.mapWith(Number);
  const setAsideUsd =
    sql<number>`coalesce(sum(${usage.costUsd}) filter (where ${setAside}), 0)`.mapWith(Number);
  // Cut off, so they count as much as they could have cost.
  const unknown = eq(usage.status, "unknown");
  const calls = sql<number>`count(*)`.mapWith(Number);
  const unpricedCalls =
    sql<number>`count(*) filter (where ${usage.units} ->> 'unpriced' = '1')`.mapWith(Number);
  const mine = (paidBy: string): SQL<number> =>
    sql<number>`coalesce(sum(${usage.costUsd}) filter (where ${usage.paidBy} = ${paidBy} and not ${setAside}), 0)`.mapWith(
      Number,
    );
  const [[total], byProvider, byProject, byRun, recent] = await Promise.all([
    db
      .select({
        usd,
        setAsideUsd,
        calls,
        ownKeysUsd: mine("user"),
        serverKeysUsd: mine("platform"),
        unknownUsd:
          sql<number>`coalesce(sum(${usage.costUsd}) filter (where ${unknown}), 0)`.mapWith(Number),
        unknownCalls: sql<number>`count(*) filter (where ${unknown})`.mapWith(Number),
        unpricedCalls,
      })
      .from(usage)
      .where(where),
    db
      .select({ provider: usage.provider, usd, calls, unpricedCalls })
      .from(usage)
      .where(where)
      .groupBy(usage.provider)
      .orderBy(desc(usd)),
    db
      .select({ projectId: usage.projectId, name: projects.name, usd, calls, unpricedCalls })
      .from(usage)
      // Without the name of a project that they cannot see any more.
      .leftJoin(projects, and(eq(projects.id, usage.projectId), may(ownerId, "read", projects.id)))
      .where(where)
      .groupBy(usage.projectId, projects.name)
      .orderBy(desc(usd))
      .limit(100),
    db
      .select({
        runId: usage.runId,
        purpose: sql<string>`min(${usage.purpose})`,
        startedAt: sql<Date>`min(${usage.createdAt})`.mapWith(usage.createdAt),
        usd,
        calls,
      })
      .from(usage)
      .where(and(where, sql`${usage.runId} is not null`))
      .groupBy(usage.runId)
      .orderBy(desc(sql`min(${usage.createdAt})`))
      .limit(50),
    db.select().from(usage).where(where).orderBy(desc(usage.createdAt)).limit(100),
  ]);
  return {
    total: total!,
    byProvider,
    byProject,
    byRun,
    recent: recent.map(shownUsage),
  };
}
