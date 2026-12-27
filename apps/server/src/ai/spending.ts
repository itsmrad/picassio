import { newId } from "@picassio/core";
import { and, eq, gte, inArray, type SQL, sql } from "drizzle-orm";
import { currentKeyId } from "../access/current.ts";
import { startOfMonth } from "../access/service.ts";
import type { Database, Tx } from "../db/client.ts";
import { apiKeys, jobs, runs, usage } from "../db/schema.ts";
import { AppError } from "../errors.ts";

/** Who a call is for, and what it may cost. Passed to everything that spends money. */
export interface SpendContext {
  ownerId: string;
  projectId?: string | null;
  /** Shown in the usage list: "chat", "scene", "style". */
  purpose: string;
  /** Counts towards this run's budget, as saved at the moment of the call. */
  runId?: string;
  /** The limit for a `runId` that has no saved budget. */
  runLimitUsd?: number;
  /**
   * The job that makes the call. It must be running and not cancelled. When it ends or dies, money
   * still set aside is given back or counted.
   */
  jobId?: string;
}

export interface Reservation {
  /** Keeps the reservation reachable from another process: see `Spending.resume`. */
  id: string;
  /** Call it right before sending the request. Throws if the money is no longer set aside. */
  sent(): Promise<void>;
  settle(costUsd: number, units: Record<string, number>): Promise<void>;
  /** The provider did not charge: the call was refused or never sent. */
  release(): Promise<void>;
  /** The call was cut off after sending, so nobody knows. Counts the most it could cost. */
  writeOff(): Promise<void>;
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
    const keyId = currentKeyId();
    await this.database.db.transaction(async (tx) => {
      // Locked, so that a budget that is being lowered cannot be missed.
      const [run] = context.runId
        ? await tx
            .select({ budgetUsd: runs.budgetUsd })
            .from(runs)
            .where(eq(runs.id, context.runId))
            .for("share")
        : [];
      if (context.jobId) await checkJob(tx, context.jobId);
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
      const limit = run?.budgetUsd ?? context.runLimitUsd;
      if (context.runId && limit !== undefined) {
        const ofRun = eq(usage.runId, context.runId);
        if ((await total(tx, ofRun)) + call.maxUsd > limit) {
          const unknown = await total(tx, and(ofRun, eq(usage.status, "unknown")));
          const why = unknown
            ? ` This counts $${unknown.toFixed(2)} for calls that were cut off and may have been charged.`
            : "";
          throw new AppError(
            402,
            "run_limit",
            `Stopped at the budget of $${limit.toFixed(2)}.${why}`,
          );
        }
      }
      await tx.insert(usage).values({
        id,
        ownerId: context.ownerId,
        projectId: context.projectId ?? null,
        runId: context.runId,
        jobId: context.jobId,
        keyId,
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
    const open = and(eq(usage.id, id), inArray(usage.status, ["reserved", "sent"]));
    return {
      id,
      sent: async () => {
        const rows = await db.update(usage).set({ status: "sent" }).where(open).returning();
        if (!rows.length) throw new Error("The money for this call is no longer set aside.");
      },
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
        await db.delete(usage).where(open);
      },
      writeOff: async () => {
        await db.update(usage).set({ status: "unknown" }).where(open);
      },
    };
  }

  /**
   * Clears up after a job that lost its worker: money for calls that were never sent is free again,
   * and the rest counts as spent. Without `jobId`, it does so for every job that has ended.
   */
  async closeJobs(jobId?: string) {
    const { db } = this.database;
    const over = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(inArray(jobs.status, ["succeeded", "failed", "cancelled"]));
    const mine = jobId ? eq(usage.jobId, jobId) : inArray(usage.jobId, over);
    await db.delete(usage).where(and(mine, eq(usage.status, "reserved")));
    await db
      .update(usage)
      .set({ status: "unknown" })
      .where(and(mine, eq(usage.status, "sent")));
  }

  async runTotal(runId: string, db: Database["db"] | Tx = this.database.db) {
    return total(db, eq(usage.runId, runId));
  }
}

/**
 * A stopped job may not go on paying. Its row is locked, so a job that ends now does so after this,
 * and then finds the money to give back.
 */
async function checkJob(tx: Tx, jobId: string) {
  const [job] = await tx
    .select({ status: jobs.status, cancelRequested: jobs.cancelRequested })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .for("share");
  if (job?.status !== "running" || job.cancelRequested) {
    throw new AppError(409, "stopped", "This work was stopped.");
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

/** Counts every call until it is known that it was not sent, however old it is. */
async function total(db: Database["db"] | Tx, where: SQL | undefined): Promise<number> {
  const [row] = await db
    .select({ sum: sql<number>`coalesce(sum(${usage.costUsd}), 0)`.mapWith(Number) })
    .from(usage)
    .where(where);
  return row!.sum;
}
