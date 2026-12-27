import { and, eq, type SQL, sql } from "drizzle-orm";
import type { assets, jobs, runs } from "./schema.ts";

/** Most rows in one answer. */
export const PAGE = { assets: 500, jobs: 100, runs: 100, history: 200, changes: 500 };

/** Rows that come after `before` in a list that starts with the newest. */
export function olderThan(
  table: typeof assets | typeof jobs | typeof runs,
  ownerId: string,
  before: string | undefined,
): SQL | undefined {
  if (!before) return undefined;
  const last = and(eq(table.id, before), eq(table.ownerId, ownerId));
  return sql`(${table.createdAt}, ${table.id}) < (select ${table.createdAt}, ${table.id} from ${table} where ${last})`;
}
