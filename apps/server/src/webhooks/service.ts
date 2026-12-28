import { createHmac } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { newId } from "@picassio/core";
import { and, desc, eq, isNotNull, like, lt } from "drizzle-orm";
import type { Logger } from "pino";
import { useAgent } from "request-filtering-agent";
import { z } from "zod";
import { type Asker, lockAsker } from "../access/asker.ts";
import { type Database, type Db, lockOwner, type Tx } from "../db/client.ts";
import { jobs, webhooks } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound, PlainError } from "../errors.ts";
import type { Events } from "../events.ts";
import { type Job, Jobs, PermanentError } from "../jobs/queue.ts";
import type { Runs } from "../studio/runs.ts";

export const WebhookEvent = z.enum(["export.finished", "run.finished", "run.waiting"]);
export type WebhookEvent = z.infer<typeof WebhookEvent>;

export const NewWebhook = z.object({
  url: z.url({ protocol: /^https?$/ }).max(2000),
  events: z.array(WebhookEvent).min(1),
});

export const WebhookChange = z.object({ paused: z.boolean() });

const MAX_WEBHOOKS = 10;
const ANSWER_WITHIN_MS = 10_000;
export const KEEP_MESSAGES_DAYS = 30;
/** Of the 16 that are sent at once. */
const PER_PERSON = 2;

/** Tells people's own servers when slow work has finished, or waits for them. */
export class Webhooks {
  private readonly database: Database;
  /** Its own queue, so that a server that never answers keeps no export or import waiting. */
  private readonly sending: Jobs;
  private readonly config: Config;

  constructor(
    database: Database,
    events: Events,
    log: Logger,
    jobs: Jobs,
    runs: Runs,
    config: Config,
  ) {
    this.database = database;
    this.sending = new Jobs(database, events, log);
    this.config = config;
    this.sending.handle("webhook.send", ({ job, signal }) => this.deliver(job, signal), {
      waits: true,
      perPerson: PER_PERSON,
    });
    jobs.onFinish(async (job) => {
      if (!job.type.startsWith("export") || job.status === "cancelled") return;
      const { id: jobId, projectId, status, result, error } = job;
      await this.tell(job.ownerId, "export.finished", `${jobId}:${job.finishedAt?.getTime()}`, {
        ...{ jobId, projectId, status, result, error },
      });
    });
    runs.onStop((run, tx) => {
      const { id: runId, ownerId, projectId, status, message, finishedAt, updatedAt } = run;
      const data = { runId, projectId, status, message };
      return status === "review" || status === "paused"
        ? this.tell(ownerId, "run.waiting", `${runId}:waits:${updatedAt.getTime()}`, data, tx)
        : this.tell(ownerId, "run.finished", `${runId}:${finishedAt?.getTime()}`, data, tx);
    });
  }

  /** Sends webhooks until `stop`. */
  start = () => this.sending.start(1);
  stop = () => this.sending.stop();

  private get db() {
    return this.database.db;
  }

  /** Made from the server's own key, so there is nothing to store and nothing to leak. */
  private secret(webhookId: string) {
    const key = createHmac("sha256", this.config.ENCRYPTION_KEY).update(`webhook:${webhookId}`);
    return `whsec_${key.digest("base64")}`;
  }

  async create(asker: Asker, input: z.infer<typeof NewWebhook>) {
    const ownerId = asker.userId;
    if (!this.config.WEBHOOK_ALLOW_PRIVATE && !input.url.startsWith("https:")) {
      throw new AppError(400, "invalid", "Use an address that starts with https://.");
    }
    const row = await this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      if ((await tx.$count(webhooks, eq(webhooks.ownerId, ownerId))) >= MAX_WEBHOOKS) {
        throw new AppError(
          409,
          "too_many",
          `You can have ${MAX_WEBHOOKS} webhooks. Remove one first.`,
        );
      }
      const [added] = await tx
        .insert(webhooks)
        .values({ id: newId("whk"), ownerId, url: input.url, events: [...new Set(input.events)] })
        .returning();
      return added!;
    });
    return { ...row, secret: this.secret(row.id) };
  }

  list(ownerId: string, db: Db | Tx = this.db) {
    return db
      .select()
      .from(webhooks)
      .where(eq(webhooks.ownerId, ownerId))
      .orderBy(desc(webhooks.createdAt));
  }

  async pauseAll(ownerId: string) {
    await this.db.transaction(async (tx) => {
      // Waits for a webhook that is being made, see `lockAsker`.
      await lockOwner(tx, ownerId);
      await tx.update(webhooks).set({ paused: true }).where(eq(webhooks.ownerId, ownerId));
    });
  }

  /**
   * While paused, only tests are sent. Nothing new is queued, and a message that was already
   * waiting fails, so that it can be sent again by hand later.
   */
  async update(webhookId: string, asker: Asker, change: z.infer<typeof WebhookChange>) {
    const [row] = await this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      return tx.update(webhooks).set(change).where(owned(webhookId, asker.userId)).returning();
    });
    if (!row) throw notFound("Webhook");
    return row;
  }

  private async get(webhookId: string, ownerId: string) {
    const [row] = await this.db.select().from(webhooks).where(owned(webhookId, ownerId));
    if (!row) throw notFound("Webhook");
    return row;
  }

  /** The last 20 messages, newest first. */
  async deliveries(webhookId: string, ownerId: string) {
    await this.get(webhookId, ownerId);
    const rows = await this.db
      .select()
      .from(jobs)
      .where(sentTo(webhookId, ownerId))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(20);
    return rows.map(({ id, status, payload, error, createdAt, finishedAt }) => ({
      id,
      event: JSON.parse(payload.body as string).type as WebhookEvent | "test",
      status: status === "succeeded" ? "sent" : finishedAt ? "failed" : "waiting",
      error: status === "succeeded" ? null : error,
      createdAt,
      finishedAt,
    }));
  }

  /** Messages that ended a while ago, sent or not. */
  async removeOld() {
    const since = new Date(Date.now() - KEEP_MESSAGES_DAYS * 24 * 3600_000);
    await this.db
      .delete(jobs)
      .where(and(eq(jobs.type, "webhook.send"), lt(jobs.finishedAt, since)));
  }

  async retry(webhookId: string, deliveryId: string, ownerId: string) {
    await this.get(webhookId, ownerId);
    const [row] = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.id, deliveryId), sentTo(webhookId, ownerId)));
    if (!row) throw notFound("Message");
    await this.sending.retry(deliveryId, ownerId);
  }

  async remove(webhookId: string, ownerId: string) {
    const [row] = await this.db.delete(webhooks).where(owned(webhookId, ownerId)).returning();
    if (!row) throw notFound("Webhook");
  }

  /**
   * Sends a sample, so that people can try their receiver without waiting for an export. The name
   * of a test holds the one before it, so asking again while it waits does not send another.
   */
  async test(webhookId: string, ownerId: string) {
    const row = await this.get(webhookId, ownerId);
    const [last] = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.ownerId, ownerId),
          like(jobs.idempotencyKey, `${webhookId}:test:%`),
          isNotNull(jobs.finishedAt),
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(1);
    await this.queue(row, "test", `test:${last?.id ?? ""}`, { message: "It works." });
  }

  /** `eventId` names what happened. The same event is sent to each webhook once. */
  async tell(
    ownerId: string,
    event: WebhookEvent,
    eventId: string,
    data: Record<string, unknown>,
    tx?: Tx,
  ): Promise<void> {
    for (const webhook of await this.list(ownerId, tx)) {
      if (webhook.events.includes(event) && !webhook.paused)
        await this.queue(webhook, event, eventId, data, tx);
    }
  }

  private queue(
    webhook: typeof webhooks.$inferSelect,
    type: string,
    eventId: string,
    data: Record<string, unknown>,
    tx?: Tx,
  ) {
    return this.sending.enqueue(
      {
        type: "webhook.send",
        ownerId: webhook.ownerId,
        payload: {
          webhookId: webhook.id,
          body: JSON.stringify({ type, createdAt: new Date().toISOString(), data }),
        },
        // Waits 2, 8, 32, 128, and 512 seconds between attempts. A person waits for a test.
        maxAttempts: type === "test" ? 1 : 6,
        idempotencyKey: `${webhook.id}:${eventId}`,
      },
      tx,
    );
  }

  private async deliver(job: Job, signal: AbortSignal) {
    const { webhookId, body } = job.payload as { webhookId: string; body: string };
    const [webhook] = await this.db.select().from(webhooks).where(eq(webhooks.id, webhookId));
    if (!webhook) return undefined;
    // Queued before the pause. A test says nothing about the person's work.
    if (webhook.paused && JSON.parse(body).type !== "test") {
      throw new PermanentError("This webhook is paused.");
    }
    const seconds = Math.floor(Date.now() / 1000);
    const key = Buffer.from(this.secret(webhookId).slice("whsec_".length), "base64");
    const signature = createHmac("sha256", key).update(`${job.id}.${seconds}.${body}`);
    let error: string | null = null;
    try {
      const status = await this.post(webhook.url, body, signal, {
        "webhook-id": job.id,
        "webhook-timestamp": String(seconds),
        "webhook-signature": `v1,${signature.digest("base64")}`,
      });
      if (status < 200 || status > 299) error = `Your server answered ${status}.`;
    } catch (cause) {
      signal.throwIfAborted();
      error = /not allowed/.test((cause as Error).message)
        ? "This address is in a private network."
        : "Your server did not answer.";
    }
    await this.db
      .update(webhooks)
      .set({ lastSentAt: new Date(), lastError: error })
      .where(eq(webhooks.id, webhookId));
    if (error?.includes("private")) throw new PermanentError(error);
    if (error) throw new PlainError(error);
    return undefined;
  }

  /**
   * The agent checks each address after the name is looked up, at the moment of connecting, so a
   * name cannot point inside our network. Redirects are not followed, and the answer is not read.
   */
  private post(url: string, body: string, signal: AbortSignal, headers: Record<string, string>) {
    const allow = this.config.WEBHOOK_ALLOW_PRIVATE;
    const send = url.startsWith("https:") ? httpsRequest : httpRequest;
    return new Promise<number>((resolve, reject) => {
      const request = send(
        url,
        {
          method: "POST",
          agent: useAgent(url, { allowPrivateIPAddress: allow, allowMetaIPAddress: allow }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_WITHIN_MS)]),
          headers: {
            ...headers,
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            "user-agent": "Picassio-Webhook",
          },
        },
        (response) => {
          response.destroy();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", reject);
      request.end(body);
    });
  }
}

const owned = (webhookId: string, ownerId: string) =>
  and(eq(webhooks.id, webhookId), eq(webhooks.ownerId, ownerId));

const sentTo = (webhookId: string, ownerId: string) =>
  and(
    eq(jobs.ownerId, ownerId),
    eq(jobs.type, "webhook.send"),
    like(jobs.idempotencyKey, `${webhookId}:%`),
  );
