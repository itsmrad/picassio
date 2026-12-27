import { newId } from "@picassio/core";
import { and, asc, desc, eq, inArray, like } from "drizzle-orm";
import type { Logger } from "pino";
import type { SpendContext, Spending } from "../ai/spending.ts";
import type { Database, Tx } from "../db/client.ts";
import { jobs as jobRows, runs, runTasks } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";
import { type JobContext, type Jobs, type Load, PermanentError } from "../jobs/queue.ts";

/**
 * Runs a graph of tasks on the job queue. The queue retries a task, moves it when a worker dies,
 * and limits how many run on a machine. This class decides what may start next, keeps each result,
 * and stops at the budget. Every change locks the run's row first, so two workers finishing at once
 * cannot start the same task twice.
 */

export type Run = typeof runs.$inferSelect;
export type RunTask = typeof runTasks.$inferSelect;
type Data = Record<string, unknown>;

export interface NewTask {
  key: string;
  kind: string;
  /** Shown to the person: "Scene 7". */
  title: string;
  needs?: string[];
  input?: Data;
}

export interface TaskResult {
  output?: Data;
  /** Tasks to add. They may need each other, or tasks already in the run. */
  spawn?: NewTask[];
  /** Replaces the run's plan. */
  plan?: Data;
  /** Stops the run here until the person continues it. The text tells them what to do. */
  review?: string;
}

export interface TaskContext {
  run: Run;
  task: RunTask;
  signal: AbortSignal;
  progress: JobContext["progress"];
  /** Pass to every paid call, so that it counts towards this run's budget. */
  spend(purpose: string): SpendContext;
  /** Saved results of finished tasks whose key starts with `prefix`, in order. */
  outputs<T>(prefix: string): Promise<Array<{ key: string; output: T }>>;
}
export type TaskHandler = (ctx: TaskContext) => Promise<TaskResult | undefined>;

const JOB_TYPES: Record<Load, string> = { light: "run.task", heavy: "run.heavy" };
const MAX_ATTEMPTS = 4;
const SWEEP_MS = 15_000;

export class Runs {
  private readonly handlers = new Map<string, { handler: TaskHandler; load: Load }>();
  private readonly deps: {
    database: Database;
    events: Events;
    jobs: Jobs;
    spending: Spending;
    log: Logger;
  };
  private sweeper?: NodeJS.Timeout;
  private unsubscribe?: () => void;

  constructor(deps: Runs["deps"]) {
    this.deps = deps;
    for (const load of ["light", "heavy"] as const)
      deps.jobs.handle(JOB_TYPES[load], (ctx) => this.work(ctx), load);
  }

  private get db() {
    return this.deps.database.db;
  }

  handle(kind: string, handler: TaskHandler, load: Load = "light") {
    this.handlers.set(kind, { handler, load });
  }

  /** Watches for jobs that ended without a result. Call in processes that run jobs. */
  start() {
    const ended = ["failed", "cancelled"];
    this.unsubscribe = this.deps.events.subscribe(({ type, data }) => {
      if (type !== "job" || !Object.values(JOB_TYPES).includes(data.type as string)) return;
      if (ended.includes(data.status as string)) this.settle(data.id as string).catch(this.warn);
    });
    // Finds what was missed while no process was listening.
    const sweep = async () => {
      const lost = await this.db
        .select({ id: jobRows.id })
        .from(runTasks)
        .innerJoin(jobRows, eq(jobRows.id, runTasks.jobId))
        .where(
          and(eq(runTasks.status, "started"), inArray(jobRows.status, ["failed", "cancelled"])),
        );
      for (const { id } of lost) await this.settle(id);
    };
    void sweep().catch(this.warn);
    this.sweeper = setInterval(() => sweep().catch(this.warn), SWEEP_MS).unref();
  }

  stop() {
    clearInterval(this.sweeper);
    this.unsubscribe?.();
  }

  private readonly warn = (err: unknown) => this.deps.log.warn({ err }, "could not update a run");

  async create(input: {
    ownerId: string;
    projectId: string;
    input: Data;
    budgetUsd: number;
    maxParallel: number;
    tasks: NewTask[];
    idempotencyKey?: string;
  }): Promise<Run> {
    const { tasks, ...row } = input;
    const [run] = await this.db.transaction(async (tx) => {
      const made = await tx
        .insert(runs)
        .values({ id: newId("run"), ...row })
        .onConflictDoNothing()
        .returning();
      if (made[0]) await this.add(tx, made[0].id, [], tasks);
      return made;
    });
    if (run) {
      await this.change(run.id, async () => ({}));
      return run;
    }
    const [existing] = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.ownerId, row.ownerId), eq(runs.idempotencyKey, row.idempotencyKey!)));
    return existing!;
  }

  private async owned(runId: string, ownerId: string): Promise<Run> {
    const [run] = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.ownerId, ownerId)));
    if (!run) throw notFound("Run");
    return run;
  }

  /** Everything a page needs to show a run. Results are left out: see `task`. */
  async get(runId: string, ownerId: string) {
    const run = await this.owned(runId, ownerId);
    const [tasks, spentUsd] = await Promise.all([
      this.db
        .select({
          key: runTasks.key,
          kind: runTasks.kind,
          title: runTasks.title,
          needs: runTasks.needs,
          status: runTasks.status,
          error: runTasks.error,
          jobId: runTasks.jobId,
          progress: jobRows.progress,
          message: jobRows.message,
          attempts: jobRows.attempts,
          startedAt: runTasks.startedAt,
          finishedAt: runTasks.finishedAt,
        })
        .from(runTasks)
        .leftJoin(jobRows, eq(jobRows.id, runTasks.jobId))
        .where(eq(runTasks.runId, runId))
        .orderBy(asc(runTasks.position)),
      this.deps.spending.runTotal(runId),
    ]);
    return { ...run, spentUsd, tasks };
  }

  async task(runId: string, ownerId: string, key: string): Promise<RunTask> {
    await this.owned(runId, ownerId);
    const [task] = await this.db
      .select()
      .from(runTasks)
      .where(and(eq(runTasks.runId, runId), eq(runTasks.key, key)));
    if (!task) throw notFound("Task");
    return task;
  }

  list(ownerId: string, projectId: string) {
    return this.db
      .select({
        id: runs.id,
        status: runs.status,
        message: runs.message,
        budgetUsd: runs.budgetUsd,
        createdAt: runs.createdAt,
        finishedAt: runs.finishedAt,
      })
      .from(runs)
      .where(and(eq(runs.ownerId, ownerId), eq(runs.projectId, projectId)))
      .orderBy(desc(runs.createdAt))
      .limit(100);
  }

  /** Stops the work and keeps finished results, so `resume` can continue later. */
  async cancel(runId: string, ownerId: string) {
    await this.owned(runId, ownerId);
    const stopped: string[] = [];
    await this.change(runId, async (tx, run, tasks) => {
      if (["succeeded", "failed", "cancelled"].includes(run.status))
        throw new AppError(409, "finished", "This run has already finished.");
      stopped.push(...tasks.flatMap((t) => (t.status === "started" ? [t.jobId!] : [])));
      await tx
        .update(runTasks)
        .set({ status: "pending", jobId: null })
        .where(and(eq(runTasks.runId, runId), eq(runTasks.status, "started")));
      return { patch: { status: "cancelled", message: "Stopped. Finished steps are kept." } };
    });
    // A job that ended a moment ago cannot be cancelled, and need not be.
    await Promise.allSettled(stopped.map((id) => this.deps.jobs.cancel(id, ownerId)));
    return this.get(runId, ownerId);
  }

  /** Continues after a review, a spending limit, a failure, or a cancellation. */
  async resume(runId: string, ownerId: string, options: { budgetUsd?: number } = {}) {
    await this.owned(runId, ownerId);
    await this.change(runId, async (tx, run) => {
      if (run.status === "active") throw new AppError(409, "active", "This run is already going.");
      if (run.status === "succeeded")
        throw new AppError(409, "finished", "This run has already finished.");
      await this.checkBudget(tx, run, options.budgetUsd);
      await tx
        .update(runTasks)
        .set({ status: "pending", jobId: null, error: null })
        .where(and(eq(runTasks.runId, runId), eq(runTasks.status, "failed")));
      return { patch: { ...REOPENED, ...options } };
    });
    return this.get(runId, ownerId);
  }

  /**
   * Does chosen tasks again, and whatever used their results. Everything else keeps its result.
   * Tasks that a chosen task added are removed: it will add them again.
   */
  async redo(
    runId: string,
    ownerId: string,
    options: { tasks: Array<{ key: string; input?: Data }>; budgetUsd?: number; plan?: Data },
  ) {
    await this.owned(runId, ownerId);
    await this.change(runId, async (tx, run, tasks) => {
      if (run.status === "active")
        throw new AppError(409, "active", "Wait for this run to finish, or stop it first.");
      await this.checkBudget(tx, run, options.budgetUsd);
      for (const { key, input } of options.tasks) {
        const task = tasks.find((t) => t.key === key);
        if (!task) throw notFound(`Task ${key}`);
        if (input) {
          await tx
            .update(runTasks)
            .set({ input: { ...task.input, ...input } })
            .where(and(eq(runTasks.runId, runId), eq(runTasks.key, key)));
        }
      }
      const { again, gone } = affected(
        tasks,
        options.tasks.map((t) => t.key),
      );
      const among = (keys: string[]) => and(eq(runTasks.runId, runId), inArray(runTasks.key, keys));
      if (gone.length) await tx.delete(runTasks).where(among(gone));
      if (again.length)
        await tx
          .update(runTasks)
          .set({ status: "pending", jobId: null, error: null, finishedAt: null })
          .where(among(again));
      const { budgetUsd, plan } = options;
      return { patch: { ...REOPENED, ...(budgetUsd && { budgetUsd }), ...(plan && { plan }) } };
    });
    return this.get(runId, ownerId);
  }

  /** Saves the person's edits to the script and scenes. */
  async savePlan(runId: string, ownerId: string, plan: Data) {
    await this.owned(runId, ownerId);
    await this.change(runId, async (_tx, run) => {
      if (run.status === "active")
        throw new AppError(409, "active", "Wait for this run to finish, or stop it first.");
      return { patch: { plan } };
    });
    return this.get(runId, ownerId);
  }

  private async checkBudget(tx: Tx, run: Run, budgetUsd = run.budgetUsd) {
    const spent = await this.deps.spending.runTotal(run.id, tx);
    if (budgetUsd > spent) return;
    throw new AppError(
      422,
      "budget_too_low",
      `This run has used $${spent.toFixed(2)}. Set a budget above that to continue.`,
    );
  }

  // ---------------------------------------------------------------------------------------------

  private tasksOf(tx: Tx, runId: string) {
    return tx
      .select()
      .from(runTasks)
      .where(eq(runTasks.runId, runId))
      .orderBy(asc(runTasks.position));
  }

  private async add(tx: Tx, runId: string, existing: RunTask[], add: NewTask[], by?: string) {
    if (!add.length) return;
    const known = new Set([...existing, ...add].map((t) => t.key));
    for (const task of add)
      for (const need of task.needs ?? [])
        if (!known.has(need))
          throw new PermanentError(`${task.key} needs ${need}, which is missing.`);
    const from = Math.max(-1, ...existing.map((t) => t.position)) + 1;
    await tx.insert(runTasks).values(
      add.map((task, i) => ({
        runId,
        needs: [],
        input: {},
        ...task,
        position: from + i,
        spawnedBy: by ?? null,
      })),
    );
  }

  /**
   * The only way a run changes. Locks it, makes the edit, starts what can start, and tells
   * browsers. `hold` leaves waiting tasks for the next change to start.
   */
  private async change(
    runId: string,
    edit: (tx: Tx, run: Run, tasks: RunTask[]) => Promise<{ patch?: Partial<Run>; hold?: boolean }>,
  ) {
    await this.db.transaction(async (tx) => {
      const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).for("update");
      if (!run) return;
      const before = await this.tasksOf(tx, runId);
      const { patch, hold } = await edit(tx, run, before);
      const edited = { ...run, ...patch };
      const next = hold ? {} : await this.advance(tx, edited);
      const [after] = await tx
        .update(runs)
        .set({ ...patch, ...next, updatedAt: new Date() })
        .where(eq(runs.id, runId))
        .returning();
      await this.announce(tx, after!, before);
    });
  }

  /** Starts every task that is ready, up to the run's limit, or ends the run. */
  private async advance(tx: Tx, run: Run): Promise<Partial<Run>> {
    if (run.status !== "active") return {};
    const tasks = await this.tasksOf(tx, run.id);
    const started = tasks.filter((t) => t.status === "started").length;
    const failed = tasks.find((t) => t.status === "failed");
    if (failed) {
      if (started) return {};
      return {
        status: "failed",
        message: `${failed.title} did not work: ${failed.error}`,
        finishedAt: new Date(),
      };
    }
    const done = new Set(tasks.filter((t) => t.status === "succeeded").map((t) => t.key));
    if (done.size === tasks.length)
      return { status: "succeeded", message: null, finishedAt: new Date() };
    const ready = tasks
      .filter((t) => t.status === "pending" && t.needs.every((key) => done.has(key)))
      .slice(0, Math.max(0, run.maxParallel - started));
    for (const task of ready) {
      const load = this.handlers.get(task.kind)?.load ?? "light";
      const job = await this.deps.jobs.enqueue(
        {
          type: JOB_TYPES[load],
          ownerId: run.ownerId,
          projectId: run.projectId,
          payload: { runId: run.id, key: task.key, title: task.title },
          maxAttempts: MAX_ATTEMPTS,
        },
        tx,
      );
      await tx
        .update(runTasks)
        .set({ status: "started", jobId: job.id, startedAt: new Date() })
        .where(and(eq(runTasks.runId, run.id), eq(runTasks.key, task.key)));
    }
    return {};
  }

  private async announce(tx: Tx, run: Run, before: RunTask[]) {
    const old = new Map(before.map((t) => [t.key, t]));
    const tasks = await this.tasksOf(tx, run.id);
    await this.deps.events.publish(
      {
        ownerId: run.ownerId,
        projectId: run.projectId,
        type: "run",
        data: {
          id: run.id,
          status: run.status,
          message: run.message,
          budgetUsd: run.budgetUsd,
          spentUsd: await this.deps.spending.runTotal(run.id, tx),
          total: tasks.length,
          done: tasks.filter((t) => t.status === "succeeded").length,
          changed: tasks
            .filter((t) => old.get(t.key)?.status !== t.status)
            .map(({ key, kind, title, status, error, jobId }) => ({
              key,
              kind,
              title,
              status,
              error,
              jobId,
            })),
        },
      },
      tx,
    );
  }

  /** The task a job is for, unless the task was finished, cancelled, or given to another job. */
  private async current(jobId: string, db: Database["db"] | Tx = this.db) {
    const [task] = await db
      .select()
      .from(runTasks)
      .where(and(eq(runTasks.jobId, jobId), eq(runTasks.status, "started")));
    return task;
  }

  private async work({ job, signal, progress }: JobContext): Promise<Data | undefined> {
    const task = await this.current(job.id);
    if (!task) return;
    const [run] = await this.db.select().from(runs).where(eq(runs.id, task.runId));
    const handler = this.handlers.get(task.kind)?.handler;
    if (!handler) throw new PermanentError(`Nothing here can do "${task.kind}".`);
    let result: TaskResult | undefined;
    try {
      result = await handler({
        run: run!,
        task,
        signal,
        progress,
        spend: (purpose) => ({
          ownerId: run!.ownerId,
          projectId: run!.projectId,
          purpose,
          runId: run!.id,
          runLimitUsd: run!.budgetUsd,
        }),
        outputs: <T>(prefix: string) => this.outputs<T>(run!.id, prefix),
      });
    } catch (error) {
      const known = appErrorIn(error);
      if (known?.status === 402) {
        await this.outOfMoney(job.id, task.runId, known);
        return { waitingForBudget: true };
      }
      if (known && known.status < 429) throw new PermanentError(known.message);
      throw error;
    }
    await this.complete(job.id, task.runId, result ?? {});
    return {};
  }

  private async outputs<T>(runId: string, prefix: string) {
    const rows = await this.db
      .select({ key: runTasks.key, output: runTasks.output })
      .from(runTasks)
      .where(
        and(
          eq(runTasks.runId, runId),
          like(runTasks.key, `${prefix.replace(/[\\%_]/g, "\\$&")}%`),
          eq(runTasks.status, "succeeded"),
        ),
      )
      .orderBy(asc(runTasks.position));
    return rows.map((r) => ({ key: r.key, output: r.output as T }));
  }

  private complete(jobId: string, runId: string, result: TaskResult) {
    return this.change(runId, async (tx, _run, tasks) => {
      const task = await this.current(jobId, tx);
      if (!task) return {};
      await this.add(tx, runId, tasks, result.spawn ?? [], task.key);
      await tx
        .update(runTasks)
        .set({ status: "succeeded", output: result.output ?? {}, finishedAt: new Date() })
        .where(and(eq(runTasks.runId, runId), eq(runTasks.key, task.key)));
      return {
        patch: {
          ...(result.plan && { plan: result.plan }),
          ...(result.review && { status: "review" as const, message: result.review }),
        },
      };
    });
  }

  /**
   * Calls in progress set aside the most they could cost. So while others are running, a refused
   * task waits for them to give money back, and only the last one pauses the run.
   */
  private outOfMoney(jobId: string, runId: string, error: AppError) {
    return this.change(runId, async (tx, _run, tasks) => {
      const task = await this.current(jobId, tx);
      if (!task) return {};
      await tx
        .update(runTasks)
        .set({ status: "pending", jobId: null })
        .where(and(eq(runTasks.runId, runId), eq(runTasks.key, task.key)));
      const others = tasks.some((t) => t.status === "started" && t.key !== task.key);
      if (others) return { hold: true };
      return { patch: { status: "paused", message: error.message } };
    });
  }

  /** Records that a task's job failed for good, or that someone cancelled just that job. */
  private async settle(jobId: string) {
    const lost = await this.current(jobId);
    if (!lost) return;
    const [job] = await this.db.select().from(jobRows).where(eq(jobRows.id, jobId));
    await this.change(lost.runId, async (tx) => {
      const task = await this.current(jobId, tx);
      if (!task || !job) return {};
      const error =
        job.status === "cancelled" ? "It was stopped." : (job.error ?? "Unknown error.");
      await tx
        .update(runTasks)
        .set({ status: "failed", error, finishedAt: new Date() })
        .where(and(eq(runTasks.runId, task.runId), eq(runTasks.key, task.key)));
      return {};
    });
  }
}

const REOPENED = { status: "active", message: null, finishedAt: null } as const;

/** Tasks to do again when `keys` change, and tasks to remove because their parent adds them again. */
export function affected(
  tasks: Pick<RunTask, "key" | "needs" | "spawnedBy">[],
  keys: string[],
): { again: string[]; gone: string[] } {
  const again = new Set(keys);
  const gone = new Set<string>();
  for (let grew = true; grew; ) {
    const size = again.size + gone.size;
    for (const task of tasks) {
      const parent = task.spawnedBy;
      if (parent && (again.has(parent) || gone.has(parent))) gone.add(task.key);
      else if (task.needs.some((key) => again.has(key) || gone.has(key))) again.add(task.key);
    }
    grew = again.size + gone.size > size;
  }
  return { again: [...again].filter((key) => !gone.has(key)), gone: [...gone] };
}

/** The AI SDK wraps errors thrown while a request is being prepared. */
function appErrorIn(error: unknown): AppError | undefined {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; depth++) {
    if (e instanceof AppError) return e;
    e = "lastError" in e ? e.lastError : e.cause;
  }
  return undefined;
}
