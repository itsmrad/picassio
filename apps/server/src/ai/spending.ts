import { newId } from "@picassio/core";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import { usage } from "../db/schema.ts";
import { AppError } from "../errors.ts";

/** Who a call is for, and what it may cost. Passed to everything that spends money. */
export interface SpendContext {
  ownerId: string;
  projectId?: string | null;
  /** Shown in the usage list: "chat", "scene", "style". */
  purpose: string;
  runId?: string;
  /** Most the whole run may spend. Needs `runId`. */
  runLimitUsd?: number;
}

export interface Reservation {
  /** Keeps the reservation reachable from another process: see `Spending.resume`. */
  id: string;
  settle(costUsd: number, units: Record<string, number>): Promise<void>;
  /** The provider did not charge: the call was refused or never sent. */
  release(): Promise<void>;
}

const LOCK = 727002;

export class Spending {
  private readonly database: Database;
  private readonly platformLimit: number;

  constructor(database: Database, config: { PLATFORM_LIMIT_USD: number }) {
    this.database = database;
    this.platformLimit = config.PLATFORM_LIMIT_USD;
  }

  /** Sets money aside before a call. Refuses if it could pass a limit. */
  async reserve(
    context: SpendContext,
    call: { provider: string; model: string; paidBy: "user" | "platform"; maxUsd: number },
  ): Promise<Reservation> {
    const id = newId("tsk");
    const { db } = this.database;
    await db.transaction(async (tx) => {
      // One at a time, or two calls could each see room for only one of them.
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK})`);
      if (call.paidBy === "platform") {
        const spent = await total(
          tx,
          and(eq(usage.provider, call.provider), eq(usage.paidBy, "platform")),
        );
        if (spent + call.maxUsd > this.platformLimit) {
          throw new AppError(
            402,
            "platform_limit",
            `This server's ${call.provider} allowance is used up. Add your own key in Settings to continue.`,
          );
        }
      }
      if (context.runId && context.runLimitUsd !== undefined) {
        const spent = await total(tx, eq(usage.runId, context.runId));
        if (spent + call.maxUsd > context.runLimitUsd) {
          throw new AppError(
            402,
            "run_limit",
            `Stopped at the budget of $${context.runLimitUsd.toFixed(2)}.`,
          );
        }
      }
      await tx.insert(usage).values({
        id,
        ownerId: context.ownerId,
        projectId: context.projectId ?? null,
        runId: context.runId,
        purpose: context.purpose,
        provider: call.provider,
        model: call.model,
        paidBy: call.paidBy,
        status: "reserved",
        costUsd: call.maxUsd,
      });
    });
    return this.resume(id);
  }

  /** Picks up a reservation made earlier, by this process or another. */
  resume(id: string): Reservation {
    const { db } = this.database;
    return {
      id,
      settle: async (costUsd, units) => {
        await db
          .update(usage)
          .set({
            status: "spent",
            costUsd,
            units,
            durationMs: sql`extract(epoch from now() - ${usage.createdAt}) * 1000`,
          })
          .where(eq(usage.id, id));
      },
      release: async () => {
        await db.delete(usage).where(and(eq(usage.id, id), eq(usage.status, "reserved")));
      },
    };
  }

  async runTotal(runId: string) {
    return total(this.database.db, eq(usage.runId, runId));
  }
}

async function total(db: Database["db"] | Tx, where: SQL | undefined): Promise<number> {
  const [row] = await db
    .select({ sum: sql<number>`coalesce(sum(${usage.costUsd}), 0)`.mapWith(Number) })
    .from(usage)
    .where(where);
  return row!.sum;
}
