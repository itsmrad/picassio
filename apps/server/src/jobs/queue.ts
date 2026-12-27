import { randomUUID } from "node:crypto";
import { newId } from "@picassio/core";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Logger } from "pino";
import type { Database } from "../db/client.ts";
import { jobs } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";

export type Job = typeof jobs.$inferSelect;

export interface JobContext {
  job: Job;
  /** Aborted when the user cancels, the worker shuts down, or the lease is lost. */
  signal: AbortSignal;
  /** 0 to 1. Cheap to call often: writes are limited to a few per second. */
  progress(fraction: number, message?: string): void;
}
export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown> | undefined>;
export interface HandlerOptions {
  /** The handler mostly waits for an outside service, so many can run at once. */
  waits?: boolean;
  /** It takes most of the machine, so these run one at a time, beside the other jobs. */
  alone?: boolean;
  /** Runs when a job fails for good or is cancelled, even if its handler never started. */
  stopped?: (job: Job) => Promise<void>;
}

export interface EnqueueInput {
  type: string;
  ownerId: string;
  projectId?: string | null;
  payload: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
  idempotencyKey?: string;
}

/** Throw this from a handler when trying again cannot help. */
export class PermanentError extends Error {
  override name = "PermanentError";
}

const LEASE_MS = 30_000;
const POLL_MS = 1000;
const MAX_WAITING_JOBS = 16;
const CHANNEL = "picassio_jobs";

export class Jobs {
  private readonly database: Database;
  private readonly events: Events;
  private readonly log: Logger;
  private readonly handlers = new Map<string, HandlerOptions & { run: JobHandler }>();
  private readonly running = new Map<string, AbortController>();
  private readonly workerId = randomUUID();
  private closing = false;
  private readonly idle = new Set<() => void>();

  constructor(database: Database, events: Events, log: Logger) {
    this.database = database;
    this.events = events;
    this.log = log;
  }

  private get db() {
    return this.database.db;
  }

  handle(type: string, run: JobHandler, options: HandlerOptions = {}) {
    this.handlers.set(type, { run, ...options });
  }

  async enqueue(input: EnqueueInput): Promise<Job> {
    const [created] = await this.db
      .insert(jobs)
      .values({ id: newId("tsk"), ...input })
      .onConflictDoNothing()
      .returning();
    if (created) {
      await this.announce(created);
      await this.database.notify(CHANNEL, "new");
      return created;
    }
    const [existing] = await this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.ownerId, input.ownerId), eq(jobs.idempotencyKey, input.idempotencyKey!)));
    return existing!;
  }

  async get(jobId: string, ownerId: string): Promise<Job> {
    const [job] = await this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), eq(jobs.ownerId, ownerId)));
    if (!job) throw notFound("Job");
    return job;
  }

  list(ownerId: string, projectId: string, type?: string) {
    return this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.ownerId, ownerId),
          eq(jobs.projectId, projectId),
          type ? eq(jobs.type, type) : undefined,
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(100);
  }

  async cancel(jobId: string, ownerId: string): Promise<Job> {
    await this.get(jobId, ownerId);
    // A job nobody has started ends right here. Taken first, so that no worker starts it meanwhile.
    const [waiting] = await this.db
      .update(jobs)
      .set({ cancelRequested: true, status: "running", ...this.lease() })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, "queued")))
      .returning();
    if (waiting) {
      await this.finish(waiting, { status: "cancelled" });
      return this.get(jobId, ownerId);
    }
    const [job] = await this.db
      .update(jobs)
      .set({ cancelRequested: true })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, "running")))
      .returning();
    if (!job) throw new AppError(409, "finished", "This job has already finished.");
    await this.announce(job);
    await this.database.notify(CHANNEL, `cancel:${jobId}`);
    return job;
  }

  async retry(jobId: string, ownerId: string): Promise<Job> {
    await this.get(jobId, ownerId);
    const [job] = await this.db
      .update(jobs)
      .set({
        status: "queued",
        attempts: 0,
        error: null,
        progress: 0,
        message: null,
        cancelRequested: false,
        runAt: new Date(),
        finishedAt: null,
      })
      .where(and(eq(jobs.id, jobId), sql`${jobs.status} in ('failed', 'cancelled')`))
      .returning();
    if (!job)
      throw new AppError(409, "not_failed", "Only failed or cancelled jobs can be retried.");
    await this.announce(job);
    await this.database.notify(CHANNEL, "new");
    return job;
  }

  private announce(job: Job) {
    const { id, type, status, progress, message, error, result } = job;
    return this.events.publish({
      ownerId: job.ownerId,
      projectId: job.projectId,
      type: "job",
      data: { id, type, status, progress, message, error, result },
    });
  }

  /** Runs jobs until `stop`. Handlers must be registered first. */
  async start(concurrency: number) {
    await this.database.listen(CHANNEL, (message) => {
      if (message.startsWith("cancel:")) this.running.get(message.slice(7))?.abort("cancelled");
      else this.wakeAll();
    });
    void this.lane((handler) => !handler.waits && !handler.alone, concurrency);
    void this.lane((handler) => !!handler.waits, MAX_WAITING_JOBS);
    void this.lane((handler) => !!handler.alone, 1);
  }

  async stop() {
    this.closing = true;
    this.wakeAll();
    for (const controller of this.running.values()) controller.abort("shutdown");
    const deadline = Date.now() + 10_000;
    while (this.running.size && Date.now() < deadline) await sleep(50);
  }

  /** Takes jobs of one sort and runs up to `limit` of them at a time. */
  private async lane(takes: (handler: HandlerOptions) => boolean, limit: number) {
    let active = 0;
    while (!this.closing) {
      try {
        const job = active < limit ? await this.claim(takes) : null;
        if (!job) {
          await this.pause();
          continue;
        }
        active++;
        void this.run(job)
          .catch((error) => this.log.error({ err: error }, "could not finish job"))
          .finally(() => {
            active--;
            this.wakeAll();
          });
      } catch (error) {
        this.log.error({ err: error }, "job loop error");
        await sleep(POLL_MS);
      }
    }
  }

  private wakeAll() {
    for (const wake of this.idle) wake();
  }

  /** Waits for a new job, or for the next poll, which finds retries and expired leases. */
  private pause() {
    return new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.idle.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, POLL_MS);
      this.idle.add(wake);
    });
  }

  /** Takes the next job that is due, or one whose worker stopped renewing its lease. */
  private async claim(takes: (handler: HandlerOptions) => boolean): Promise<Job | null> {
    const types = [...this.handlers].filter(([, h]) => takes(h)).map(([t]) => t);
    if (!types.length) return null;
    const list = sql.join(
      types.map((t) => sql`${t}`),
      sql`, `,
    );
    const [job] = await this.db
      .update(jobs)
      .set({
        status: "running",
        workerId: this.workerId,
        attempts: sql`${jobs.attempts} + 1`,
        leaseUntil: new Date(Date.now() + LEASE_MS),
        startedAt: sql`coalesce(${jobs.startedAt}, now())`,
      })
      .where(
        eq(
          jobs.id,
          sql`(select id from jobs
               where type in (${list})
                 and ((status = 'queued' and run_at <= now()) or (status = 'running' and lease_until < now()))
               order by priority desc, run_at
               limit 1 for update skip locked)`,
        ),
      )
      .returning();
    return job ?? null;
  }

  private async run(job: Job) {
    const log = this.log.child({ job: job.id, type: job.type, attempt: job.attempts });
    if (job.cancelRequested) return this.finish(job, { status: "cancelled" });
    if (job.attempts > job.maxAttempts) {
      return this.finish(job, {
        status: "failed",
        error: "The worker stopped too many times while running this.",
      });
    }
    const controller = new AbortController();
    this.running.set(job.id, controller);
    await this.announce(job);

    let pending: { progress: number; message?: string } | null = null;
    let lastRenewal = Date.now();
    const beat = setInterval(async () => {
      const due = Date.now() - lastRenewal > LEASE_MS / 3;
      if (!pending && !due) return;
      const update = pending;
      pending = null;
      lastRenewal = Date.now();
      try {
        const [row] = await this.db
          .update(jobs)
          .set({ leaseUntil: new Date(Date.now() + LEASE_MS), ...update })
          .where(
            and(eq(jobs.id, job.id), eq(jobs.workerId, this.workerId), eq(jobs.status, "running")),
          )
          .returning();
        if (!row) controller.abort("lost");
        else if (row.cancelRequested) controller.abort("cancelled");
        else if (update) {
          await this.events.live({
            ownerId: job.ownerId,
            projectId: job.projectId,
            type: "job",
            data: { id: job.id, type: job.type, status: "running", ...update },
          });
        }
      } catch (error) {
        log.warn({ err: error }, "could not renew job lease");
      }
    }, 400);

    const started = Date.now();
    try {
      const result = await this.handlers.get(job.type)!.run({
        job,
        signal: controller.signal,
        progress: (progress, message) => {
          pending = { progress: Math.min(1, Math.max(0, progress)), ...(message && { message }) };
        },
      });
      clearInterval(beat);
      await this.finish(job, { status: "succeeded", progress: 1, result: result ?? {} });
      log.info({ ms: Date.now() - started }, "job done");
    } catch (error) {
      clearInterval(beat);
      const reason = controller.signal.reason;
      if (reason === "lost") return;
      if (reason === "cancelled") return await this.finish(job, { status: "cancelled" });
      if (reason === "shutdown") {
        // Not the job's fault: hand it back without using up an attempt.
        await this.finish(job, { status: "queued", attempts: job.attempts - 1, leaseUntil: null });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      const again = !(error instanceof PermanentError) && job.attempts < job.maxAttempts;
      log.warn({ err: error, again }, "job failed");
      await this.finish(
        job,
        again
          ? {
              status: "queued",
              error: message,
              runAt: new Date(Date.now() + 2000 * 4 ** (job.attempts - 1)),
            }
          : { status: "failed", error: message },
      );
    } finally {
      clearInterval(beat);
      this.running.delete(job.id);
    }
  }

  private async finish(job: Job, change: Partial<Job>) {
    const final = change.status !== "queued";
    const mine = and(
      eq(jobs.id, job.id),
      eq(jobs.workerId, this.workerId),
      eq(jobs.status, "running"),
    );
    if (change.status === "failed" || change.status === "cancelled") {
      // Clean up before anyone can see that it ended, or a quick retry would start in the middle.
      const [held] = await this.db.update(jobs).set(this.lease()).where(mine).returning();
      if (!held) return;
      await this.stopped({ ...held, ...change });
    }
    const [row] = await this.db
      .update(jobs)
      .set({ ...change, ...(final && { finishedAt: new Date(), leaseUntil: null }) })
      .where(mine)
      .returning();
    if (row) await this.announce(row);
  }

  private lease() {
    return { workerId: this.workerId, leaseUntil: new Date(Date.now() + LEASE_MS) };
  }

  private async stopped(job: Job) {
    try {
      await this.handlers.get(job.type)?.stopped?.(job);
    } catch (error) {
      this.log.error({ err: error, job: job.id }, "could not clean up after job");
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
