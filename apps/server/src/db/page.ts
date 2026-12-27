import { and, eq, type SQL, sql } from "drizzle-orm";
import { AppError } from "../errors.ts";
import type { Db } from "./client.ts";
import type { assets, jobs, runs } from "./schema.ts";

/** Most rows in one answer. */
export const PAGE = { assets: 500, jobs: 100, runs: 100, history: 200, changes: 500 };

/** Rows that come after `before` in a list that starts with the newest. */
export async function olderThan(
  db: Db,
  table: typeof assets | typeof jobs | typeof runs,
  ownerId: string,
  before: string | undefined,
): Promise<SQL | undefined> {
  if (!before) return undefined;
  const last = and(eq(table.id, before), eq(table.ownerId, ownerId));
  if (!(await db.$count(table, last)))
    throw new AppError(400, "invalid", "before must be the id of the last one you have.");
  return sql`(${table.createdAt}, ${table.id}) < (select ${table.createdAt}, ${table.id} from ${table} where ${last})`;
}
