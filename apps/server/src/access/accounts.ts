import { and, eq, gt, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  account,
  apiKeys,
  assets,
  jobs,
  projects,
  providerKeys,
  session,
  shares,
  styles,
  usage,
  user,
  verification,
  webhooks,
} from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { keptSince } from "../keep.ts";
import { eraseExport } from "../media/export.ts";
import type { Services } from "../services.ts";
import { removeWork } from "../work.ts";
import { type Asker, lockAsker } from "./asker.ts";

/** For people without a password: how long after signing in they can delete their account. */
const FRESH_MS = 10 * 60_000;

/**
 * Deletes accounts. The person is out at once: `close` ends everything that lets anyone in and takes
 * their name off. The rest can take a while, because work has to stop before its files can go, so
 * `finishAll` does it, again and again until nothing is left. Then the row in `user` goes, and
 * Postgres deletes every row that belongs to it.
 */
export class Accounts {
  private readonly services: Pick<
    Services,
    "config" | "database" | "storage" | "log" | "runs" | "jobs" | "assets"
  >;
  private finishing?: Promise<void>;

  constructor(services: Accounts["services"]) {
    this.services = services;
  }

  private get db() {
    return this.services.database.db;
  }

  /** What would go, and how the person proves that it is them. */
  async summary(asker: Asker) {
    const { db } = this;
    const ownerId = asker.userId;
    const media = and(
      ...[eq(assets.ownerId, ownerId), isNull(assets.deletedAt), ne(assets.source, "reference")],
    );
    const made = eq(assets.source, "export");
    const kept = or(isNull(projects.deletedAt), gt(projects.deletedAt, keptSince()));
    const [projectCount, files, exported, styleCount, links, keys, hooks, services, hasPassword] =
      await Promise.all([
        db.$count(projects, and(eq(projects.ownerId, ownerId), kept)),
        db.$count(assets, and(media, ne(assets.source, "export"))),
        db.$count(assets, and(media, made)),
        db.$count(styles, eq(styles.ownerId, ownerId)),
        db.$count(shares, eq(shares.ownerId, ownerId)),
        db.$count(apiKeys, and(eq(apiKeys.ownerId, ownerId), isNull(apiKeys.revokedAt))),
        db.$count(webhooks, eq(webhooks.ownerId, ownerId)),
        db.$count(providerKeys, eq(providerKeys.ownerId, ownerId)),
        this.hasPassword(ownerId),
      ]);
    return {
      ...{ projects: projectCount, files, exports: exported, styles: styleCount },
      ...{ links, apiKeys: keys, webhooks: hooks, providerKeys: services },
      proof: hasPassword ? "password" : (await this.isFresh(asker)) ? "email" : "sign-in",
    } as const;
  }

  private async hasPassword(userId: string) {
    return !!(await this.db.$count(
      account,
      and(eq(account.userId, userId), isNotNull(account.password)),
    ));
  }

  private async isEmail(userId: string, typed: string) {
    const [person] = await this.db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, userId));
    return person?.email.toLowerCase() === typed.trim().toLowerCase();
  }

  private async isFresh(asker: Asker) {
    if (!("sessionId" in asker)) return false;
    const since = new Date(Date.now() - FRESH_MS);
    return !!(await this.db.$count(
      session,
      and(eq(session.id, asker.sessionId), gt(session.createdAt, since)),
    ));
  }

  /** `isPassword` throws unless it is theirs. People without one type their email address instead. */
  async close(asker: Asker, typedEmail: string, isPassword: () => Promise<unknown>) {
    const { userId } = asker;
    if (await this.hasPassword(userId)) await isPassword();
    else if (!(await this.isFresh(asker)))
      throw new AppError(403, "sign_in_again", "Sign in again, then delete your account.");
    else if (!(await this.isEmail(userId, typedEmail)))
      throw new AppError(403, "wrong_email", "This is not your email address.");
    await this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      // Links first: a comment through one locks it, then the person.
      await tx.delete(shares).where(eq(shares.ownerId, userId));
      // Without the address, they can use it for a new account at once.
      const nobody = { name: "", email: `${userId}@deleted.invalid`, emailVerified: false };
      await tx
        .update(user)
        .set({ ...nobody, image: null, deletedAt: new Date() })
        .where(eq(user.id, userId));
      await tx.delete(session).where(eq(session.userId, userId));
      await tx.delete(account).where(eq(account.userId, userId));
      await tx.delete(verification).where(eq(verification.value, userId));
      for (const table of [apiKeys, webhooks, providerKeys])
        await tx.delete(table).where(eq(table.ownerId, userId));
    });
    // Here too, because the round below may be busy with somebody else's files for a long time.
    await this.stopWork(userId).catch((err) =>
      this.services.log.warn({ err, user: userId }, "could not stop the work of a deleted account"),
    );
    void this.finishAll();
  }

  private async stopWork(userId: string) {
    // Runs first, or they would start the next step when one is cancelled.
    await this.services.runs.cancelAll(userId);
    await this.services.jobs.cancelAll(userId);
  }

  /** Goes on with every account that is being deleted. */
  finishAll(): Promise<void> {
    this.finishing ??= this.finishEach().finally(() => {
      this.finishing = undefined;
    });
    return this.finishing;
  }

  private async finishEach() {
    const { log } = this.services;
    try {
      const closed = await this.db
        .select({ id: user.id })
        .from(user)
        .where(isNotNull(user.deletedAt));
      for (const { id } of closed) {
        await this.finish(id).catch((err) =>
          log.warn({ err, user: id }, "could not delete an account yet"),
        );
      }
    } catch (err) {
      log.warn({ err }, "could not look for deleted accounts");
    }
  }

  private async finish(userId: string) {
    const media = this.services.assets;
    await this.stopWork(userId);
    const running = and(eq(jobs.status, "running"), gt(jobs.leaseUntil, sql`now()`));
    // Queued by a request that was under way. It would start while its files are being deleted.
    const starting = and(eq(jobs.status, "queued"), eq(jobs.cancelRequested, false));
    const working = and(eq(jobs.ownerId, userId), or(running, starting));
    // It may still store files. The next round comes when it has stopped, or lost its worker.
    if (await this.db.$count(jobs, working)) return;
    const files = eq(assets.ownerId, userId);
    for (const asset of await this.db.select().from(assets).where(files)) await media.erase(asset);
    const exported = and(eq(jobs.ownerId, userId), eq(jobs.type, "export"));
    for (const job of await this.db.select().from(jobs).where(exported))
      await eraseExport(this.services, job);
    await removeWork(this.services.config.DATA_DIR, userId);

    await this.db.transaction(async (tx) => {
      // From here on nothing can be added. A request that was under way may have done so until now.
      await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
      const left = [tx.$count(assets, files), tx.$count(jobs, or(working, exported))];
      if ((await Promise.all(left)).some(Boolean)) return;
      const mine = eq(usage.ownerId, userId);
      await tx
        .delete(usage)
        .where(and(mine, or(eq(usage.paidBy, "user"), eq(usage.status, "reserved"))));
      // What the server paid counts towards PLATFORM_LIMIT_USD, or a new account would mean new money.
      await tx
        .update(usage)
        .set({ status: "unknown" })
        .where(and(mine, eq(usage.status, "sent")));
      await tx
        .update(usage)
        .set({ ownerId: null, projectId: null, runId: null, jobId: null, keyId: null })
        .where(mine);
      await tx.delete(user).where(eq(user.id, userId));
    });
  }
}
