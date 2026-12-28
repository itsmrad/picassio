import { newId } from "@picassio/core";
import {
  and,
  count,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { currentKeyId } from "../access/current.ts";
import { startOfMonth } from "../access/service.ts";
import { atYourLimit, usageLimitsOf } from "../access/usage-limits.ts";
import type { Database, Tx } from "../db/client.ts";
import { apiKeys, budgets, jobs, runs, usage, user } from "../db/schema.ts";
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
  /** What a person agreed to in a chat. It counts instead of `runLimitUsd`. */
  budgetId?: string;
  /** The most of it that this server's own key pays. Its owner agreed to nothing. */
  sharedLimitUsd?: number;
  /** When this job dies or is cancelled, money still set aside is given back or counted. */
  jobId?: string;
  /** Which run of the job this is. A run that lost the job to a later one is refused. */
  workerId?: string | null;
}

/** Who sets the limit: a run, a message, or what a person agreed to. Jobs carry it along. */
export type SpendLimit = Pick<
  SpendContext,
  "runId" | "runLimitUsd" | "budgetId" | "sharedLimitUsd"
>;

export interface Reservation {
  /** Keeps the reservation reachable from another process: see `Spending.resume`. */
  id: string;
  /**
   * Call it right before sending the request. Only the first call succeeds, so only one is sent.
   * Refuses when the API key behind it was revoked.
   */
  sent(): Promise<void>;
  /** Without a cost that makes sense, the amount set aside is counted. */
  settle(costUsd: number | undefined, units: Record<string, number>): Promise<void>;
  /** The provider did not charge: the call was refused or never sent. */
  release(): Promise<void>;
  /** The call was cut off after sending, so nobody knows. Counts the most it could cost. */
  writeOff(maxUsd?: number): Promise<void>;
  /** For whoever does not know how far the call got: free if it was never sent, else counted. */
  close(): Promise<void>;
}

/** Calls that share a limit wait for each other until the end of the transaction. */
const lock = (tx: Tx, limitOf: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(727003, hashtext(${limitOf}))`);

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
    call: {
      provider: string;
      model: string;
      paidBy: "user" | "platform";
      maxUsd: number;
      /** For what is free, and still takes much of this server. */
      mostPerDay?: number;
    },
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
      if (context.jobId) await checkJob(tx, context.jobId, context.workerId);
      await checkOwner(tx, context.ownerId);
      // One at a time, or two calls could each see room for only one of them. A run and a key belong
      // to one person, and the server's own limit to a provider. Always in this order.
      await lock(tx, context.ownerId);
      if (call.paidBy === "platform") {
        await lock(tx, call.provider);
        const spent = await total(tx, onServerKey(call.provider));
        if (!fits(spent, call.maxUsd, this.platformLimit)) {
          throw new AppError(
            402,
            "platform_limit",
            `This server's ${call.provider} allowance is used up. Add your own key in Settings to continue.`,
          );
        }
      }
      if (call.mostPerDay !== undefined) {
        const mine = and(eq(usage.ownerId, context.ownerId), eq(usage.provider, call.provider));
        const lately = gte(usage.createdAt, sql`now() - interval '1 day'`);
        if ((await tx.$count(usage, and(mine, lately))) >= call.mostPerDay) {
          const message = `You can make ${call.mostPerDay} free pictures in 24 hours. Try again later, or choose another model.`;
          throw new AppError(429, "daily_limit", message);
        }
      }
      if (keyId) await checkKey(tx, keyId, call.maxUsd);
      if (call.paidBy === "user") await checkMonth(tx, context.ownerId, call.maxUsd);
      const limit = run?.budgetUsd ?? context.runLimitUsd;
      const ofWork = context.budgetId
        ? eq(usage.budgetId, context.budgetId)
        : context.runId
          ? and(eq(usage.runId, context.runId), isNull(usage.budgetId))
          : undefined;
      if (context.budgetId) {
        const { budgetId, ownerId } = context;
        const [agreed] = await tx
          .select({ limitUsd: budgets.limitUsd })
          .from(budgets)
          .where(and(eq(budgets.id, budgetId), eq(budgets.ownerId, ownerId)))
          .for("share");
        await checkLimit(tx, ofWork!, call.maxUsd, agreed?.limitUsd ?? 0);
      } else if (ofWork && limit !== undefined) {
        await checkLimit(tx, ofWork, call.maxUsd, limit);
      }
      if (ofWork && call.paidBy === "platform" && context.sharedLimitUsd !== undefined) {
        const ours = and(ofWork, eq(usage.paidBy, "platform"));
        if (!fits(await total(tx, ours), call.maxUsd, context.sharedLimitUsd)) {
          const text = `This server pays at most $${context.sharedLimitUsd.toFixed(2)} for this. Add your own key in Settings.`;
          throw new AppError(402, "platform_limit", text);
        }
      }
      await tx.insert(usage).values({
        id,
        ownerId: context.ownerId,
        projectId: context.projectId ?? null,
        runId: context.runId,
        budgetId: context.budgetId,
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
        // It may have waited in the queue since the money was set aside.
        const keyStillGood = db
          .select()
          .from(apiKeys)
          .where(and(eq(apiKeys.id, usage.keyId), isNull(apiKeys.revokedAt)));
        const allowed = or(isNull(usage.keyId), exists(keyStillGood));
        const rows = await db
          .update(usage)
          .set({ status: "sent" })
          .where(and(eq(usage.id, id), eq(usage.status, "reserved"), allowed))
          .returning();
        if (!rows.length) {
          const message = "This was stopped, so its money is no longer set aside. Try again.";
          throw new AppError(409, "stopped", message);
        }
      },
      settle: async (costUsd, units) => {
        await db
          .update(usage)
          .set({
            status: "spent",
            // A broken answer can give any number, and one that is not a number would end every limit.
            costUsd: Number.isFinite(costUsd) && costUsd! >= 0 ? costUsd : undefined,
            units,
            durationMs: sql`extract(epoch from now() - ${usage.createdAt}) * 1000`,
          })
          .where(eq(usage.id, id));
      },
      release: async () => {
        await db.delete(usage).where(open);
      },
      writeOff: async (maxUsd) => {
        await db.update(usage).set({ status: "unknown", costUsd: maxUsd }).where(open);
      },
      close: () => this.close(eq(usage.id, id)),
    };
  }

  /**
   * Clears up after a job that lost its worker: money for calls that were never sent is free again,
   * and the rest counts as spent. Without `jobId`, it does so for every job that has ended, and for
   * calls older than a day that have no job.
   */
  async closeJobs(jobId?: string) {
    const { db } = this.database;
    const ended = inArray(jobs.status, ["succeeded", "failed", "cancelled"]);
    // Looks up the job of each open call. A list of all jobs that ended would only grow.
    const over = exists(
      db
        .select()
        .from(jobs)
        .where(and(eq(jobs.id, usage.jobId), ended)),
    );
    const itsJob = db.select().from(jobs).where(eq(jobs.id, usage.jobId));
    const forgotten = and(lt(usage.createdAt, sql`now() - interval '1 day'`), notExists(itsJob));
    await this.close(jobId ? eq(usage.jobId, jobId) : or(over, forgotten));
  }

  private async close(mine: SQL | undefined) {
    const { db } = this.database;
    await db.delete(usage).where(and(mine, eq(usage.status, "reserved")));
    await db
      .update(usage)
      .set({ status: "unknown" })
      .where(and(mine, eq(usage.status, "sent")));
  }

  /** In tenths, so that nobody can read what others spent. Rounded down: 1 means nothing is left. */
  async allowance(provider: string) {
    const spent = await total(this.database.db, onServerKey(provider));
    const limitUsd = this.platformLimit;
    const used = spent < limitUsd ? spent / limitUsd : 1;
    return { limitUsd, usedShare: Math.floor(used * 10) / 10 };
  }

  budgetTotal(budgetId: string) {
    return total(this.database.db, eq(usage.budgetId, budgetId));
  }

  /** Whether calls are under way whose real price is not known yet. */
  async isWaiting(budgetId: string): Promise<boolean> {
    const open = inArray(usage.status, ["reserved", "sent"]);
    return (await this.database.db.$count(usage, and(eq(usage.budgetId, budgetId), open))) > 0;
  }

  /** How many of each kind were ordered from what a person agreed to. */
  async countOf(budgetId: string): Promise<Record<string, number>> {
    const rows = await this.database.db
      .select({ purpose: usage.purpose, count: count() })
      .from(usage)
      .where(eq(usage.budgetId, budgetId))
      .groupBy(usage.purpose);
    return Object.fromEntries(rows.map((row) => [row.purpose, row.count]));
  }

  async runTotal(runId: string, db: Database["db"] | Tx = this.database.db) {
    return total(db, eq(usage.runId, runId));
  }
}

async function checkLimit(tx: Tx, which: SQL, maxUsd: number, limitUsd: number) {
  if (fits(await total(tx, which), maxUsd, limitUsd)) return;
  const unknown = await total(tx, and(which, eq(usage.status, "unknown")));
  const why = unknown
    ? ` This counts $${unknown.toFixed(2)} for calls that were cut off and may have been charged.`
    : "";
  throw new AppError(402, "run_limit", `Stopped at the budget of $${limitUsd.toFixed(2)}.${why}`);
}

/** Written so that a sum that is not a number never fits. */
const fits = (spent: number, maxUsd: number, limitUsd: number) => spent + maxUsd <= limitUsd;

const onServerKey = (provider: string) =>
  and(eq(usage.provider, provider), eq(usage.paidBy, "platform"));

/** A step may miss that it was stopped, and its run may already have started another in its place. */
export async function checkJob(tx: Tx, jobId: string, workerId?: string | null) {
  const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).for("share");
  const lost = workerId && job?.workerId !== workerId;
  if (job?.status !== "running" || job.cancelRequested || lost)
    throw new AppError(409, "stopped", "This step was stopped.");
}

/** Their own keys went with their account, so what is still going on would be paid by this server. */
async function checkOwner(tx: Tx, ownerId: string) {
  if (!(await tx.$count(user, and(eq(user.id, ownerId), isNull(user.deletedAt)))))
    throw new AppError(409, "stopped", "This account was deleted.");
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
  if (!fits(spent, maxUsd, key.monthlyLimitUsd)) {
    throw new AppError(
      402,
      "key_limit",
      `This API key has reached its limit of $${key.monthlyLimitUsd.toFixed(2)} a month.`,
    );
  }
}

/** What a person lets their own keys cost in a month, in the chat, the studio, and everywhere else. */
async function checkMonth(tx: Tx, ownerId: string, maxUsd: number) {
  const { perMonth } = (await usageLimitsOf(tx, ownerId)).money;
  if (perMonth === null) return;
  const mine = and(eq(usage.ownerId, ownerId), eq(usage.paidBy, "user"));
  const spent = await total(tx, and(mine, gte(usage.createdAt, startOfMonth())));
  if (!fits(spent, maxUsd, perMonth)) throw atYourLimit(`$${perMonth.toFixed(2)} a month`, 402);
}

/** Counts every call until it is known that it was not sent, however old it is. */
async function total(db: Database["db"] | Tx, where: SQL | undefined): Promise<number> {
  const [row] = await db
    .select({ sum: sql<number>`coalesce(sum(${usage.costUsd}), 0)`.mapWith(Number) })
    .from(usage)
    .where(where);
  return row!.sum;
}
