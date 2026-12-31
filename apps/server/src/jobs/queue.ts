import { randomUUID } from "node:crypto";
import { newId } from "@picassio/core";
import { and, desc, eq, inArray, isNull, lt, not, notLike, or, type SQL, sql } from "drizzle-orm";
import type { Logger } from "pino";
import { lockAsker } from "../access/asker.ts";
import { actAs, askedHere, currentAsker, currentKeyId } from "../access/current.ts";
import { inFamily, may, requireRight } from "../access/project.ts";
import type { Database, Db, Tx } from "../db/client.ts";
import { olderThan, PAGE } from "../db/page.ts";
import { jobs, workers } from "../db/schema.ts";
import { AppError, notFound, PlainError, reasonFor } from "../errors.ts";
import type { Events } from "../events.ts";

export type Job = typeof jobs.$inferSelect;

export interface JobContext {
  job: Job;
  /** Aborted when the user cancels, the worker shuts down, or the lease is lost. */
  signal: AbortSignal;
  /** 0 to 1. Cheap to call often: writes are limited to a few per second. */
  progress(fraction: number, message?: string): void;
}
/**
 * What a handler returns when the rest of the work is for the handler of another type. The job stays
 * the same one, with its owner, and waits for its turn among the jobs of that type.
 */
export class GoOnAs {
  readonly type: string;
  /** Added to the payload. */
  readonly payload: Record<string, unknown>;
  constructor(type: string, payload: Record<string, unknown> = {}) {
    this.type = type;
    this.payload = payload;
  }
}
export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown> | GoOnAs | undefined>;
export interface HandlerOptions {
  /** The handler mostly waits for an outside service, so many can run at once. */
  waits?: boolean;
  /**
   * The handler waits for jobs that it starts. These have places of their own, because in the
   * places of those jobs they would wait for each other.
   */
  waitsForJobs?: boolean;
  /** So many run at once, in places of their own, so that they never wait for jobs of another type. */
  places?: number;
  /** It takes most of the machine, so these run one at a time, beside the other jobs. */
  alone?: boolean;
  /** These wait for each other in the handler, so they have places of their own too. */
  inLine?: boolean;
  /** How many of one person's jobs run at once, so that slow ones do not hold up other people. */
  perPerson?: number;
  /** These can take an hour, so a worker keeps its last place free for shorter jobs. */
  long?: boolean;
  /**
   * Runs when a job fails for good or is cancelled, even if its handler never started. Others see
   * the new status only afterwards, so use the job given here, not the row in the database.
   */
  stopped?: (job: Job) => Promise<void>;
}

export interface EnqueueInput {
  type: string;
  ownerId: string;
  projectId?: string | null;
  /** The API key that pays. Without it, the one behind this request or job. */
  keyId?: string | null;
  /** Without it, as this request or job. */
  askedHere?: boolean;
  payload: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
  idempotencyKey?: string;
}

/** The file that a job works on, when it is about one. */
const assetOf = ({ payload: { assetId } }: Job) => (typeof assetId === "string" ? { assetId } : {});

/** Throw this from a handler when trying again cannot help. */
export class PermanentError extends PlainError {
  override name = "PermanentError";
}

/** Whether it may work another time. What failed before its last try would only fail again. */
export const canRetry = ({ status, attempts, maxAttempts }: Job) =>
  status === "failed" && attempts >= maxAttempts;

/** Which jobs a lane runs. */
type Takes = (handler: HandlerOptions, type: string) => boolean;

const LEASE_MS = 30_000;
const ALIVE_MS = 20_000;
const POLL_MS = 1000;
const MAX_WAITING_JOBS = 16;
/** Waits between tries to save the end of a job, far shorter than what is left of its lease. */
const END_WAITS_MS = [250, 500, 1000, 2000];
/** People whose last turn a worker remembers. */
const MAX_SERVED = 1000;
const CHANNEL = "picassio_jobs";
/** Beginnings of the types that use no AI service. All others may spend money. */
const FREE = [
  "asset.ingest",
  "asset.link",
  "asset.stock",
  "asset.transcribe.local",
  "export",
  "film.",
  "smart.",
  "webhook.",
];
const UNFINISHED = inArray(jobs.status, ["queued", "running"]);
/** By the database's clock, which also decides when a lease has ended or a job is due. */
const fromNow = (ms: number) => sql`now() + ${ms} * interval '1 millisecond'`;
const lease = fromNow(LEASE_MS);

/** Also finds the kinds below it: "asset.transcribe" finds "asset.transcribe.local". */
export const ofKind = (type: string) =>
  or(eq(jobs.type, type), sql`starts_with(${jobs.type}, ${`${type}.`})`)!;

/**
 * In a project and its episodes: all but the import of files, which stay there when the person who
 * added them leaves.
 */
const workIn = (projectId: string) =>
  and(inFamily(jobs.projectId, projectId), not(ofKind("asset.ingest")));

/** One's own work, but not what was done in a project that one cannot see any more. */
const mayReadJob = (userId: string) =>
  and(eq(jobs.ownerId, userId), or(isNull(jobs.projectId), may(userId, "read", jobs.projectId)));

export class Jobs {
  private readonly database: Database;
  private readonly events: Events;
  private readonly log: Logger;
  private readonly handlers = new Map<string, HandlerOptions & { run: JobHandler }>();
  private readonly finishListeners: ((job: Job) => Promise<void>)[] = [];
  /** With the job each one is for. A job can be here twice, when its first run lost the lease. */
  private readonly running = new Map<AbortController, Job>();
  private lanes: Promise<void>[] = [];
  private closing = false;
  /** This process among the `workers`. Each run of a job has an id of its own. */
  private readonly id = randomUUID();
  private alive: NodeJS.Timeout | undefined;
  private readonly idle = new Set<() => void>();
  /** Counts wake-ups, so that one arriving while a lane looks for work is not lost. */
  private wakes = 0;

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

  /** Called once a job has ended for good. */
  onFinish(listener: (job: Job) => Promise<void>) {
    this.finishListeners.push(listener);
  }

  /** Inside a transaction, the job exists only if the transaction commits. */
  async enqueue(input: EnqueueInput, tx?: Tx): Promise<Job> {
    if (!tx) return this.db.transaction((tx) => this.enqueue(input, tx));
    await this.checkAsker(input.type, tx);
    if (input.projectId) await requireRight(tx, input.ownerId, input.projectId, "edit");
    const [created] = await tx
      .insert(jobs)
      .values({ id: newId("tsk"), keyId: currentKeyId(), askedHere: askedHere(), ...input })
      .onConflictDoNothing()
      .returning();
    if (created) {
      await this.announce(created, tx);
      await tx.execute(sql`select pg_notify(${CHANNEL}, 'new')`);
      return created;
    }
    const [existing] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.ownerId, input.ownerId), eq(jobs.idempotencyKey, input.idempotencyKey!)));
    return existing!;
  }

  /** A job of this kind that has not ended, with at least this in its payload. */
  async unfinished(
    { type, ownerId, payload }: Pick<EnqueueInput, "type" | "ownerId" | "payload">,
    tx: Db | Tx = this.db,
  ): Promise<Job | undefined> {
    const [job] = await tx
      .select()
      .from(jobs)
      .where(
        and(
          ...[eq(jobs.ownerId, ownerId), ofKind(type), eq(jobs.cancelRequested, false)],
          inArray(jobs.status, ["queued", "running"]),
          sql`${jobs.payload} @> ${JSON.stringify(payload)}::jsonb`,
        ),
      )
      .limit(1);
    return job;
  }

  /** So that a request held open during a password reset cannot start to spend after it. */
  private async checkAsker(type: string, tx: Tx) {
    const asker = currentAsker();
    if (asker && !FREE.some((free) => type.startsWith(free))) await lockAsker(tx, asker);
  }

  async get(jobId: string, ownerId: string): Promise<Job> {
    const [job] = await this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, jobId), mayReadJob(ownerId)));
    if (!job) throw notFound("Job");
    return job;
  }

  /** A person's newest jobs of one kind, in any project. */
  newest(ownerId: string, type: string, limit: number): Promise<Job[]> {
    return this.db
      .select()
      .from(jobs)
      .where(and(mayReadJob(ownerId), eq(jobs.type, type)))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(limit);
  }

  /** Ids of the jobs whose idempotency key begins like this. */
  async withKeys(ownerId: string, beginning: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(eq(jobs.ownerId, ownerId), sql`starts_with(${jobs.idempotencyKey}, ${beginning})`),
      );
    return rows.map(({ id }) => id);
  }

  async list(ownerId: string, projectId: string, type?: string, before?: string) {
    return this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.ownerId, ownerId),
          eq(jobs.projectId, projectId),
          may(ownerId, "read", projectId),
          type ? ofKind(type) : undefined,
          await olderThan(this.db, jobs, eq(jobs.ownerId, ownerId), before),
        ),
      )
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(PAGE.jobs);
  }

  /** The newest work on one file, in one project or whichever it was asked for in. */
  async ofAsset(
    ownerId: string,
    assetId: string,
    { type, projectId }: { type?: string; projectId?: string | null },
  ) {
    return this.db
      .select()
      .from(jobs)
      .where(
        and(
          mayReadJob(ownerId),
          sql`${jobs.payload} ->> 'assetId' = ${assetId}`,
          projectId ? eq(jobs.projectId, projectId) : undefined,
          type ? ofKind(type) : undefined,
        ),
      )
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(PAGE.jobs);
  }

  async cancel(jobId: string, ownerId: string): Promise<Job> {
    return this.end(await this.get(jobId, ownerId));
  }

  /** For work that whoever started it may not see any more. */
  async cancelById(jobId: string) {
    const [job] = await this.db.select().from(jobs).where(eq(jobs.id, jobId));
    if (job) await this.end(job);
  }

  private async end({ id: jobId, type }: Pick<Job, "id" | "type">): Promise<Job> {
    // A job nobody has started ends right here, if this process can clean up after it. Taken first,
    // so that no worker starts it meanwhile.
    if (this.handlers.has(type)) {
      const [waiting] = await this.db
        .update(jobs)
        .set({
          cancelRequested: true,
          status: "running",
          workerId: randomUUID(),
          leaseUntil: lease,
        })
        .where(and(eq(jobs.id, jobId), eq(jobs.status, "queued")))
        .returning();
      if (waiting) {
        await this.finish(waiting, { status: "cancelled" });
        const [ended] = await this.db.select().from(jobs).where(eq(jobs.id, jobId));
        return ended!;
      }
    }
    // The worker that has it, or the next one that is free, ends it.
    const [job] = await this.db
      .update(jobs)
      .set({ cancelRequested: true, runAt: sql`now()` })
      .where(and(eq(jobs.id, jobId), inArray(jobs.status, ["queued", "running"])))
      .returning();
    if (!job) throw new AppError(409, "finished", "This job has already finished.");
    await this.announce(job);
    await this.database.notify(CHANNEL, `cancel:${jobId}`);
    return job;
  }

  /** Cancels all of a person's work that may spend money. */
  async cancelPaid(ownerId: string) {
    await this.cancelAll(ownerId, ...FREE.map((free) => notLike(jobs.type, `${free}%`)));
  }

  /** Cancels a person's work in a project that they may not edit any more. */
  async cancelIn(projectId: string, ownerId: string) {
    await this.cancelAll(ownerId, workIn(projectId));
  }

  /** The same, for the transaction that removes them: no worker goes on, whatever happens next. */
  async markCancelled(projectId: string, ownerId: string, tx: Tx) {
    await tx
      .update(jobs)
      .set({ cancelRequested: true })
      .where(and(eq(jobs.ownerId, ownerId), UNFINISHED, workIn(projectId)));
  }

  /**
   * Cancels this work of a person together with whatever else the transaction saves. From then on no
   * worker begins it, and the one that has it is told.
   */
  async cancelWith(tx: Tx, ownerId: string, which: SQL | undefined): Promise<Job[]> {
    const rows = await tx
      .update(jobs)
      .set({ cancelRequested: true, runAt: sql`now()` })
      .where(and(eq(jobs.ownerId, ownerId), UNFINISHED, which))
      .returning();
    for (const { id } of rows)
      await tx.execute(sql`select pg_notify(${CHANNEL}, ${`cancel:${id}`})`);
    return rows;
  }

  async isCancelled(jobId: string, tx: Tx): Promise<boolean> {
    const isIt = and(eq(jobs.id, jobId), eq(jobs.cancelRequested, true));
    return (await tx.$count(jobs, isIt)) > 0;
  }

  /** Cancels all of a person's work, or what of it is `which`. */
  async cancelAll(ownerId: string, ...which: (SQL | undefined)[]) {
    const rows = await this.db
      .select({ id: jobs.id, type: jobs.type })
      .from(jobs)
      .where(and(eq(jobs.ownerId, ownerId), UNFINISHED, ...which));
    await allUnlessFinished(rows.map((job) => this.end(job)));
  }

  async retry(jobId: string, ownerId: string): Promise<Job> {
    const { type, projectId } = await this.get(jobId, ownerId);
    const [job] = await this.db.transaction(async (tx) => {
      await this.checkAsker(type, tx);
      if (projectId) await requireRight(tx, ownerId, projectId, "edit");
      return tx
        .update(jobs)
        .set({
          status: "queued",
          keyId: currentKeyId() ?? null,
          askedHere: askedHere(),
          attempts: 0,
          error: null,
          progress: 0,
          message: null,
          cancelRequested: false,
          runAt: sql`now()`,
          finishedAt: null,
        })
        .where(and(eq(jobs.id, jobId), sql`${jobs.status} in ('failed', 'cancelled')`))
        .returning();
    });
    if (!job)
      throw new AppError(409, "not_failed", "Only failed or cancelled jobs can be retried.");
    await this.announce(job);
    await this.database.notify(CHANNEL, "new");
    return job;
  }

  private announce(job: Job, tx?: Db | Tx) {
    const { id, type, status, progress, message, error, result } = job;
    return this.events.publish(
      {
        ownerId: job.ownerId,
        projectId: job.projectId,
        type: "job",
        data: { id, type, status, progress, message, error, result, ...assetOf(job) },
      },
      tx,
    );
  }

  /** Runs jobs until `stop`. Handlers must be registered first. */
  async start(concurrency: number) {
    await this.database.listen(CHANNEL, (message) => {
      if (message.startsWith("cancel:")) {
        for (const [controller, { id }] of this.running) {
          if (id === message.slice(7)) controller.abort("cancelled");
        }
      }
      this.wakeAll();
    });
    await this.sayAlive();
    this.alive = setInterval(
      () => this.sayAlive().catch((err) => this.log.warn({ err }, "could not say alive")),
      ALIVE_MS,
    );
    this.lanes = [
      this.lane(
        (handler) =>
          !handler.waits &&
          !handler.waitsForJobs &&
          !handler.alone &&
          !handler.inLine &&
          !handler.places &&
          (!handler.long || this.roomForLong(concurrency)),
        concurrency,
      ),
      this.lane((handler) => !!handler.waits, MAX_WAITING_JOBS),
      this.lane((handler) => !!handler.waitsForJobs, MAX_WAITING_JOBS),
      this.lane((handler) => !!handler.alone, 1),
      this.lane((handler) => !!handler.inLine, MAX_WAITING_JOBS),
      ...[...this.handlers].flatMap(([own, { places }]) =>
        places ? this.lane((_, type) => type === own, places) : [],
      ),
    ];
  }

  private async sayAlive() {
    const seenAt = new Date();
    await this.db
      .insert(workers)
      .values({ id: this.id, seenAt })
      .onConflictDoUpdate({ target: workers.id, set: { seenAt } });
    await this.db.delete(workers).where(lt(workers.seenAt, new Date(Date.now() - 3600_000)));
  }

  async stop() {
    clearInterval(this.alive);
    this.closing = true;
    this.wakeAll();
    for (const controller of this.running.keys()) controller.abort("shutdown");
    let looking = true;
    void Promise.all(this.lanes).then(() => {
      looking = false;
    });
    const deadline = Date.now() + 10_000;
    do await sleep(20);
    while ((looking || this.running.size) && Date.now() < deadline);
    if (this.alive) await this.db.delete(workers).where(eq(workers.id, this.id));
  }

  /** Takes jobs of one sort and runs up to `limit` of them at a time. */
  private async lane(takes: Takes, limit: number) {
    let active = 0;
    /** Whose jobs this lane took, the latest last. */
    let served: string[] = [];
    while (!this.closing) {
      const seen = this.wakes;
      try {
        const job = active < limit ? await this.claim(takes, served) : null;
        if (!job) {
          if (seen === this.wakes) await this.pause();
          continue;
        }
        served = [...served.filter((id) => id !== job.ownerId), job.ownerId].slice(-MAX_SERVED);
        if (this.closing) {
          await this.handBack(job);
          break;
        }
        active++;
        const controller = new AbortController();
        this.running.set(controller, job);
        void this.run(job, controller)
          .catch((error) => this.log.error({ err: error }, "could not finish job"))
          .finally(() => {
            this.running.delete(controller);
            active--;
            this.wakeAll();
          });
      } catch (error) {
        this.log.error({ err: error }, "job loop error");
        await sleep(POLL_MS);
      }
    }
  }

  private roomForLong(limit: number): boolean {
    const long = [...this.running.values()].filter((job) => this.handlers.get(job.type)?.long);
    return long.length < Math.max(1, limit - 1);
  }

  private wakeAll() {
    this.wakes++;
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

  /**
   * Takes the next job that is due, or one whose worker stopped renewing its lease. People
   * take turns: whoever was served longest ago goes first, so that 500 files of one person hold up
   * nobody. shortcut: each worker keeps its own turns, share them if there are ever many workers.
   */
  private async claim(takes: Takes, served: string[], skipped: string[] = []): Promise<Job | null> {
    const types = [...this.handlers].filter(([t, h]) => takes(h, t)).map(([t]) => t);
    if (!types.length) return null;
    const list = sql.join(
      types.map((t) => sql`${t}`),
      sql`, `,
    );
    const busy = [...this.handlers].flatMap(([type, { perPerson }]) =>
      perPerson && types.includes(type)
        ? // Found once, not for each waiting job: one person can have thousands.
          sql` and (type <> ${type} or owner_id not in (select owner_id from jobs
                 where type = ${type} and status = 'running' and lease_until >= now()
                 group by owner_id having count(*) >= ${perPerson}))`
        : [],
    );
    const next = sql`(select id from jobs
               left join unnest(${sql.param(served)}::text[]) with ordinality as turn(person, place)
                 on turn.person = owner_id
               where type in (${list}) and owner_id <> all(${sql.param(skipped)}::text[])
                 and ((status = 'queued' and run_at <= now()) or (status = 'running' and lease_until < now()))${sql.join(busy)}
               order by priority desc, coalesce(turn.place, 0), run_at
               limit 1 for update of jobs skip locked)`;
    if (!busy.length) return this.take(next, this.db);
    let full: string | undefined;
    const job = await this.db
      .transaction(async (tx) => {
        const taken = await this.take(next, tx);
        if (!taken || (await this.hasPlace(taken, tx))) return taken;
        full = taken.ownerId;
        return tx.rollback();
      })
      .catch((error) => {
        if (full === undefined) throw error;
        return null;
      });
    return full === undefined ? job : this.claim(takes, served, [...skipped, full]);
  }

  /**
   * Two workers that look at the same moment do not see each other's job, and both would take the
   * last place of a person. The second one goes on to other people. It does not wait for the first,
   * which may hang.
   */
  private async hasPlace({ type, ownerId }: Job, tx: Tx): Promise<boolean> {
    const most = this.handlers.get(type)?.perPerson;
    if (!most) return true;
    const key = `claim:${type}:${ownerId}`;
    const [lock] = await tx
      .select({ free: sql<boolean>`free` })
      .from(sql`pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) as free`);
    if (!lock!.free) return false;
    // A statement of its own, so that it sees what was saved before the lock was free.
    const running = await tx.$count(
      jobs,
      and(
        ...[eq(jobs.type, type), eq(jobs.ownerId, ownerId), eq(jobs.status, "running")],
        sql`${jobs.leaseUntil} >= now()`,
      ),
    );
    return running <= most;
  }

  private async take(next: SQL, db: Db | Tx): Promise<Job | null> {
    const [job] = await db
      .update(jobs)
      .set({
        status: "running",
        // New for every run, so that a run that lost its lease cannot pass for the one after it.
        workerId: randomUUID(),
        attempts: sql`${jobs.attempts} + 1`,
        leaseUntil: lease,
        startedAt: sql`coalesce(${jobs.startedAt}, now())`,
      })
      .where(eq(jobs.id, next))
      .returning();
    return job ?? null;
  }

  private async run(job: Job, controller: AbortController) {
    const log = this.log.child({ job: job.id, type: job.type, attempt: job.attempts });
    if (job.cancelRequested) return this.finish(job, { status: "cancelled" });
    if (job.attempts > job.maxAttempts) {
      return this.finish(job, {
        status: "failed",
        error: "The worker stopped too many times while running this.",
      });
    }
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
          .set({ leaseUntil: lease, ...update })
          .where(this.held(job))
          .returning();
        if (!row) controller.abort("lost");
        else if (row.cancelRequested) controller.abort("cancelled");
        else if (update) {
          await this.events.live({
            ownerId: job.ownerId,
            projectId: job.projectId,
            type: "job",
            data: { id: job.id, type: job.type, status: "running", ...update, ...assetOf(job) },
          });
        }
      } catch (error) {
        log.warn({ err: error }, "could not renew job lease");
      }
    }, 400);

    const started = Date.now();
    let result: Awaited<ReturnType<JobHandler>>;
    try {
      await this.announce(job);
      controller.signal.throwIfAborted();
      const work = () =>
        this.handlers.get(job.type)!.run({
          job,
          signal: controller.signal,
          progress: (progress, message) => {
            pending = { progress: Math.min(1, Math.max(0, progress)), ...(message && { message }) };
          },
        });
      result = await actAs(job.keyId, work, job.askedHere);
    } catch (error) {
      clearInterval(beat);
      const reason = controller.signal.reason;
      if (reason === "lost") return;
      if (reason === "cancelled") return await this.finish(job, { status: "cancelled" });
      if (reason === "shutdown") return await this.handBack(job);
      const message = reasonFor(error);
      const again = !(error instanceof PermanentError) && job.attempts < job.maxAttempts;
      log.warn({ err: error, again }, "job failed");
      if (again) {
        const wait = 2000 * 4 ** (job.attempts - 1);
        await this.finish(job, { status: "queued", error: message }, wait);
      } else await this.finish(job, { status: "failed", error: message });
      return;
    } finally {
      clearInterval(beat);
    }
    if (result instanceof GoOnAs) {
      const { type, payload } = result;
      const next = { type, payload: { ...job.payload, ...payload }, attempts: 0 };
      return await this.finish(job, { status: "queued", ...next }, 0);
    }
    // Outside the try, because work that is done and paid for has not failed when this does.
    await this.finish(job, {
      status: "succeeded",
      progress: 1,
      error: null,
      result: result ?? {},
    });
    log.info({ ms: Date.now() - started }, "job done");
  }

  /** The worker is stopping. That is not the job's fault, so it does not use up an attempt. */
  private handBack(job: Job) {
    return this.finish(job, { status: "queued", attempts: job.attempts - 1, leaseUntil: null });
  }

  /** True in the database while this run, and no later one, has the job. */
  private held(job: Job) {
    return and(eq(jobs.id, job.id), eq(jobs.workerId, job.workerId!), eq(jobs.status, "running"));
  }

  private async finish(job: Job, change: Partial<Job>, waitMs?: number) {
    const final = change.status !== "queued";
    if (change.status === "failed" || change.status === "cancelled") {
      // Clean up before anyone can see that it ended, or a quick retry would start in the middle.
      const [mine] = await this.db
        .update(jobs)
        .set({ leaseUntil: lease })
        .where(this.held(job))
        .returning();
      if (!mine) return;
      const isClean = await this.stopped({ ...mine, ...change });
      // The next worker does it when the lease has ended, as if this one had died. A job that failed
      // is not left like this, because that worker would run it again.
      const canWait = change.status === "cancelled" && mine.attempts < mine.maxAttempts;
      if (!isClean && canWait) return;
    }
    const save = async (tx: Db | Tx) => {
      const [saved] = await tx
        .update(jobs)
        .set({
          ...change,
          ...(final && { finishedAt: sql`now()`, leaseUntil: null }),
          ...(waitMs !== undefined && { runAt: fromNow(waitMs) }),
        })
        .where(this.held(job))
        .returning();
      return saved;
    };
    const row = await this.saveAndTell(save);
    if (!row || !final) return;
    // shortcut: a worker that dies right here never calls these, write them in the same
    // transaction when a missed webhook matters.
    for (const listener of this.finishListeners) {
      await listener(row).catch((err) => this.log.error({ err, job: row.id }, "after a job"));
    }
  }

  /**
   * Saves together with the news, or a page that is not told of the end would show the job running
   * for ever. Without the news when that keeps failing, because work that is paid for must not run
   * again for it.
   */
  private async saveAndTell(save: (tx: Db | Tx) => Promise<Job | undefined>) {
    for (const wait of END_WAITS_MS) {
      try {
        return await this.db.transaction(async (tx) => {
          const saved = await save(tx);
          if (saved) await this.announce(saved, tx);
          return saved;
        });
      } catch (error) {
        this.log.warn({ err: error }, "could not save and announce a job, trying again");
        await sleep(wait);
      }
    }
    return save(this.db);
  }

  /** False when it may work another time. */
  private async stopped(job: Job): Promise<boolean> {
    try {
      await this.handlers.get(job.type)?.stopped?.(job);
      return true;
    } catch (error) {
      this.log.error({ err: error, job: job.id }, "could not clean up after job");
      return error instanceof AppError;
    }
  }
}

/** Waits for all, and passes over what had ended before it could be cancelled. */
export async function allUnlessFinished(cancelling: Promise<unknown>[]) {
  for (const done of await Promise.allSettled(cancelling)) {
    if (done.status === "fulfilled") continue;
    const { reason } = done;
    if (!(reason instanceof AppError && reason.code === "finished")) throw reason;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
