import { createHmac } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { newId } from "@picassio/core";
import { and, desc, eq } from "drizzle-orm";
import { useAgent } from "request-filtering-agent";
import { z } from "zod";
import type { Database } from "../db/client.ts";
import { webhooks } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import { type Job, type Jobs, PermanentError } from "../jobs/queue.ts";

export const WebhookEvent = z.enum(["export.finished", "run.finished"]);
export type WebhookEvent = z.infer<typeof WebhookEvent>;

export const NewWebhook = z.object({
  url: z.url({ protocol: /^https?$/ }).max(2000),
  events: z.array(WebhookEvent).min(1),
});

const MAX_WEBHOOKS = 10;
const ANSWER_WITHIN_MS = 10_000;

/** Tells people's own servers when slow work has finished. */
export class Webhooks {
  private readonly database: Database;
  private readonly jobs: Jobs;
  private readonly config: Config;

  constructor(database: Database, jobs: Jobs, config: Config) {
    this.database = database;
    this.jobs = jobs;
    this.config = config;
    jobs.handle("webhook.send", ({ job, signal }) => this.deliver(job, signal));
    jobs.onFinish(async (job) => {
      if (!job.type.startsWith("export") || job.status === "cancelled") return;
      const { id: jobId, projectId, status, result, error } = job;
      await this.tell(job.ownerId, "export.finished", `${jobId}:${job.finishedAt?.getTime()}`, {
        ...{ jobId, projectId, status, result, error },
      });
    });
  }

  private get db() {
    return this.database.db;
  }

  /** Made from the server's own key, so there is nothing to store and nothing to leak. */
  private secret(webhookId: string) {
    const key = createHmac("sha256", this.config.ENCRYPTION_KEY).update(`webhook:${webhookId}`);
    return `whsec_${key.digest("base64")}`;
  }

  async create(ownerId: string, input: z.infer<typeof NewWebhook>) {
    if (!this.config.WEBHOOK_ALLOW_PRIVATE && !input.url.startsWith("https:")) {
      throw new AppError(400, "invalid", "Use an address that starts with https://.");
    }
    if ((await this.list(ownerId)).length >= MAX_WEBHOOKS) {
      throw new AppError(
        409,
        "too_many",
        `You can have ${MAX_WEBHOOKS} webhooks. Remove one first.`,
      );
    }
    const [row] = await this.db
      .insert(webhooks)
      .values({ id: newId("whk"), ownerId, url: input.url, events: [...new Set(input.events)] })
      .returning();
    return { ...row!, secret: this.secret(row!.id) };
  }

  list(ownerId: string) {
    return this.db
      .select()
      .from(webhooks)
      .where(eq(webhooks.ownerId, ownerId))
      .orderBy(desc(webhooks.createdAt));
  }

  async remove(webhookId: string, ownerId: string) {
    const [row] = await this.db.delete(webhooks).where(owned(webhookId, ownerId)).returning();
    if (!row) throw notFound("Webhook");
  }

  /** Sends a sample, so that people can try their receiver without waiting for an export. */
  async test(webhookId: string, ownerId: string) {
    const [row] = await this.db.select().from(webhooks).where(owned(webhookId, ownerId));
    if (!row) throw notFound("Webhook");
    await this.queue(row, "test", newId("op"), { message: "It works." });
  }

  /** `eventId` names what happened. The same event is sent to each webhook once. */
  async tell(
    ownerId: string,
    event: WebhookEvent,
    eventId: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    for (const webhook of await this.list(ownerId)) {
      if (webhook.events.includes(event)) await this.queue(webhook, event, eventId, data);
    }
  }

  private queue(
    webhook: typeof webhooks.$inferSelect,
    type: string,
    eventId: string,
    data: Record<string, unknown>,
  ) {
    return this.jobs.enqueue({
      type: "webhook.send",
      ownerId: webhook.ownerId,
      payload: {
        webhookId: webhook.id,
        body: JSON.stringify({ type, createdAt: new Date().toISOString(), data }),
      },
      // Waits 2, 8, 32, 128, and 512 seconds between attempts.
      maxAttempts: 6,
      idempotencyKey: `${webhook.id}:${eventId}`,
    });
  }

  private async deliver(job: Job, signal: AbortSignal) {
    const { webhookId, body } = job.payload as { webhookId: string; body: string };
    const [webhook] = await this.db.select().from(webhooks).where(eq(webhooks.id, webhookId));
    if (!webhook) return undefined;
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
    if (error) throw new Error(error);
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
