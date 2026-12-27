import { newId } from "@picassio/core";
import { and, eq, gte, type SQL, sql } from "drizzle-orm";
import { currentKeyId } from "../access/current.ts";
import { startOfMonth } from "../access/service.ts";
import type { Database, Tx } from "../db/client.ts";
import { apiKeys, usage } from "../db/schema.ts";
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
    const started = Date.now();
    const { db } = this.database;
    const keyId = currentKeyId();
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
      if (keyId) await checkKey(tx, keyId, call.maxUsd);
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
        keyId,
        purpose: context.purpose,
        provider: call.provider,
        model: call.model,
        paidBy: call.paidBy,
        status: "reserved",
        costUsd: call.maxUsd,
      });
    });
    return {
      settle: async (costUsd, units) => {
        await db
          .update(usage)
          .set({ status: "spent", costUsd, units, durationMs: Date.now() - started })
          .where(eq(usage.id, id));
      },
      release: async () => {
        await db.delete(usage).where(eq(usage.id, id));
      },
    };
  }

  async runTotal(runId: string) {
    return total(this.database.db, eq(usage.runId, runId));
  }
}

/** Checked here too, so that no route or job can spend for a key that may not. */
async function checkKey(tx: Tx, keyId: string, maxUsd: number) {
  const [key] = await tx.select().from(apiKeys).where(eq(apiKeys.id, keyId));
  if (!key || key.revokedAt) {
    throw new AppError(403, "invalid_key", "The API key behind this work was revoked.");
  }
  if (key.expiresAt && key.expiresAt <= new Date()) {
    throw new AppError(403, "expired_key", "The API key behind this work has expired.");
  }
  if (!key.scopes.includes("generate")) {
    throw new AppError(403, "missing_scope", 'This API key needs the "generate" scope.');
  }
  if (key.monthlyLimitUsd === null) return;
  const spent = await total(tx, and(eq(usage.keyId, keyId), gte(usage.createdAt, startOfMonth())));
  if (spent + maxUsd > key.monthlyLimitUsd) {
    throw new AppError(
      402,
      "key_limit",
      `This API key has reached its limit of $${key.monthlyLimitUsd.toFixed(2)} a month.`,
    );
  }
}

async function total(db: Database["db"] | Tx, where: SQL | undefined): Promise<number> {
  const [row] = await db
    .select({ sum: sql<number>`coalesce(sum(${usage.costUsd}), 0)`.mapWith(Number) })
    .from(usage)
    .where(where);
  return row!.sum;
}
