import { setTimeout } from "node:timers/promises";
import { newId } from "@picassio/core";
import {
  and,
  asc,
  DrizzleQueryError,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  like,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import type { Logger } from "pino";
import { askedHere, currentKeyId } from "../access/current.ts";
import { inFamily, isThere, may, type Right, requireRight } from "../access/project.ts";
import type { SpendContext, Spending } from "../ai/spending.ts";
import { type Database, lockOwner, type Tx } from "../db/client.ts";
import { olderThan, PAGE } from "../db/page.ts";
import { jobs as jobRows, projects, runs, runTasks } from "../db/schema.ts";
import { AppError, databaseCode, notFound, PlainError } from "../errors.ts";
import type { Events } from "../events.ts";
import {
  allUnlessFinished,
  type Job,
  type JobContext,
  type Jobs,
  PermanentError,
} from "../jobs/queue.ts";

/**
 * Runs a graph of tasks on the job queue. The queue retries a task, moves it when a worker dies,
 * and limits how many run on a machine. This class decides what may start next, keeps each result,
 * and stops at the budget. Every change locks the run's row first, so two workers finishing at once
 * cannot start the same task twice.
 */

export type Run = typeof runs.$inferSelect;
export type RunTask = typeof runTasks.$inferSelect;
type Data = Record<string, unknown>;
/** Whoever continues a run answers for what it does from then on. */
const askedNow = () => ({ keyId: currentKeyId() ?? null, askedHere: askedHere() });
/** Whose limit refused a paid call: the codes of the errors with status 402. */
type Limit = "run_limit" | "key_limit" | "platform_limit" | "no_credit";
/** A task without what it was given and what it made, which can be large. */
type TaskState = Omit<RunTask, "input" | "output">;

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
  /** Like `review`, when there are results to look at and no script to approve. */
  pause?: string;
  /** With `review`: this step is not done, and starts again when the person continues. */
  unfinished?: boolean;
  /** Something the person should know when the run is done. */
  note?: string;
}

export interface TaskContext {
  run: Run;
  task: RunTask;
  signal: AbortSignal;
  progress: JobContext["progress"];
  /**
   * Saves something before the step is done, such as what it is about to order. Whoever does this
   * step after a crash, a stop, or a failure finds it in `task.output`. A step that is done again
   * finds what it made last in `task.output.before`: keep that too.
   */
  keep(output: Data): Promise<void>;
  /** Pass to every paid call, so that it counts towards this run's budget. */
  spend(purpose: string): SpendContext;
  /** Saved results of finished tasks whose key starts with `prefix`, in order. */
  outputs<T>(prefix: string): Promise<Array<{ key: string; output: T }>>;
}
export type TaskHandler = (ctx: TaskContext) => Promise<TaskResult | undefined>;
interface Kind {
  handler: TaskHandler;
  heavy?: boolean;
  /** Tasks of this kind need each other only so that few run at once. They use no results. */
  takesTurns?: boolean;
  /**
   * A task where the person looks at results before the rest is made. Once they have continued, doing
   * one of those results again does not ask them again, or remake what came after.
   */
  gate?: boolean;
}

/** Most tasks wait for a provider. Heavy ones use this machine, so fewer run at once. */
const WAITING = "run.task";
const HEAVY = "run.heavy";
const MAX_ATTEMPTS = 4;
const SWEEP_MS = 15_000;
/** Far above what a long video needs. They stop a run that keeps adding work to itself. */
const MAX_TASKS = 1500;
const MAX_DEPTH = 10;
const SAVE_TRIES = 6;
const MAX_RESULT_BYTES = 1_000_000;
/** Of 16 places for steps that wait, so that one person's videos do not hold up everyone's. */
const STEPS_PER_PERSON = 8;
const RUNS_PER_PERSON = 3;
/** Why a run waits for its person when no limit was reached. */
const FIRST_PART = "first_part" as const;
/** Stands in `spawnedBy` for steps that change a finished run. The run stays finished without them. */
const LATER = "later";

export class Runs {
  private readonly stopListeners: ((run: Run, tx: Tx) => Promise<void>)[] = [];
  private readonly handlers = new Map<string, Kind>();
  private readonly deps: {
    database: Database;
    events: Events;
    jobs: Jobs;
    spending: Spending;
    log: Logger;
  };
  private sweeper?: NodeJS.Timeout;

  constructor(deps: Runs["deps"]) {
    this.deps = deps;
    const work = (ctx: JobContext) => this.work(ctx);
    const stopped = (job: Job) => this.settle(job);
    // A step gets its job only once the steps it needs are done, so none holds a place while it waits
    // for another. Keep it so: a step that waited for a second one could wait for ever.
    deps.jobs.handle(WAITING, work, { waits: true, perPerson: STEPS_PER_PERSON, stopped });
    deps.jobs.handle(HEAVY, work, { perPerson: 1, stopped });
  }

  private get db() {
    return this.deps.database.db;
  }

  /** Called when a run succeeds, fails, or starts to wait for its person, in that transaction. */
  onStop(listener: (run: Run, tx: Tx) => Promise<void>) {
    this.stopListeners.push(listener);
  }

  handle(kind: string, handler: TaskHandler, options: Omit<Kind, "handler"> = {}) {
    this.handlers.set(kind, { handler, ...options });
  }

  /** Regularly looks for jobs that ended while the process that should notice was dying. */
  start() {
    const sweep = async () => {
      const lost = await this.db
        .select({ id: jobRows.id, status: jobRows.status, error: jobRows.error })
        .from(runTasks)
        .innerJoin(jobRows, eq(jobRows.id, runTasks.jobId))
        .where(
          and(eq(runTasks.status, "started"), inArray(jobRows.status, ["failed", "cancelled"])),
        );
      for (const job of lost) await this.settle(job);
      await this.deps.spending.closeJobs();
    };
    void sweep().catch(this.warn);
    this.sweeper = setInterval(() => sweep().catch(this.warn), SWEEP_MS).unref();
  }

  stop() {
    clearInterval(this.sweeper);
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
    if (row.maxParallel < 1)
      throw new AppError(422, "invalid", "At least one step must be allowed to run at a time.");
    // All or nothing: a run without started tasks would wait forever.
    const [run] = await this.db.transaction(async (tx) => {
      await requireRight(tx, row.ownerId, row.projectId, "edit");
      const { id } = projects;
      const [project] = await tx
        .select({ id })
        .from(projects)
        .where(and(eq(id, row.projectId), isThere(id)));
      if (!project) throw notFound("Project");
      const made = await tx
        .insert(runs)
        .values({ id: newId("run"), keyId: currentKeyId(), askedHere: askedHere(), ...row })
        .onConflictDoNothing()
        .returning();
      if (made[0]) {
        await this.checkRoom(tx, made[0]);
        await this.add(tx, made[0].id, [], tasks);
        await this.changeIn(tx, made[0].id, async () => ({}));
      }
      return made;
    });
    if (run) return run;
    const existing = await this.startedWith(row.ownerId, row.idempotencyKey!);
    if (existing!.projectId !== row.projectId)
      throw new AppError(409, "key_used", "This idempotency key belongs to another project's run.");
    return existing!;
  }

  /** The run that an earlier request with this key made. */
  async startedWith(ownerId: string, idempotencyKey: string): Promise<Run | undefined> {
    const [run] = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.ownerId, ownerId), eq(runs.idempotencyKey, idempotencyKey)));
    return run;
  }

  /** A run is for the person who started it, because it spends their money. */
  private async owned(runId: string, ownerId: string, right: Right = "read"): Promise<Run> {
    const [run] = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.ownerId, ownerId)));
    if (!run) throw notFound("Run");
    await requireRight(this.db, ownerId, run.projectId, right);
    return run;
  }

  /** Everything a page needs to show a run. Results are left out: see `task`. */
  async get(runId: string, ownerId: string, right: Right = "read") {
    const run = await this.owned(runId, ownerId, right);
    const [tasks, spentUsd, pausedBy] = await Promise.all([
      this.db
        .select({
          key: runTasks.key,
          kind: runTasks.kind,
          title: runTasks.title,
          needs: runTasks.needs,
          scenes: SCENES,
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
      run.status === "paused" && !run.reviewSteps.length ? this.limitThatPaused(runId) : null,
    ]);
    const looks = run.status === "paused" && run.reviewSteps.length > 0;
    return { ...run, spentUsd, pausedBy: looks ? FIRST_PART : pausedBy, tasks };
  }

  /** The step that was refused last is the one that paused the run. */
  private async limitThatPaused(runId: string) {
    const [refused] = await this.db
      .select({ limit: sql<Limit | null>`${runTasks.output}->>'limit'` })
      .from(runTasks)
      .where(and(eq(runTasks.runId, runId), eq(runTasks.status, "refused")))
      .orderBy(desc(runTasks.finishedAt))
      .limit(1);
    return refused?.limit ?? null;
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

  /** Newest first. */
  async list(ownerId: string, projectId: string, before?: string) {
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
      .where(
        and(
          eq(runs.ownerId, ownerId),
          eq(runs.projectId, projectId),
          may(ownerId, "read", projectId),
          await olderThan(this.db, runs, eq(runs.ownerId, ownerId), before),
        ),
      )
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(PAGE.runs);
  }

  /** Stops the work and keeps finished results, so `resume` can continue later. */
  async cancel(runId: string, ownerId: string) {
    await this.owned(runId, ownerId);
    await this.end(runId);
    return this.get(runId, ownerId);
  }

  private async end(runId: string) {
    const stopped: string[] = [];
    await this.change(runId, async (tx, run, tasks) => {
      if (["succeeded", "failed", "cancelled"].includes(run.status))
        throw new AppError(409, "finished", "This run has already finished.");
      stopped.push(...tasks.flatMap((t) => (t.status === "started" ? [t.jobId!] : [])));
      await tx
        .update(runTasks)
        .set({ status: "pending", jobId: null })
        .where(and(eq(runTasks.runId, runId), eq(runTasks.status, "started")));
      // Here too, so that no step goes on paying if this server dies before it stops them below.
      if (stopped.length)
        await tx.update(jobRows).set({ cancelRequested: true }).where(inArray(jobRows.id, stopped));
      if (tasks.some(isLater))
        return {
          ...(await this.dropLater(tx, runId, "Stopped. The video is as it was.")),
          stopped: true,
        };
      return {
        patch: {
          status: "cancelled",
          message: "Stopped. Finished steps are kept.",
        },
      };
    });
    // A job that ended a moment ago cannot be cancelled, and need not be.
    await Promise.allSettled(stopped.map((id) => this.deps.jobs.cancelById(id)));
  }

  /** Stops every run that has steps in progress, in one project with its episodes or in all of them. */
  async cancelAll(ownerId: string, projectId?: string) {
    const rows = await this.db
      .selectDistinct({ id: runs.id })
      .from(runs)
      .innerJoin(runTasks, eq(runTasks.runId, runs.id))
      .where(
        and(
          eq(runs.ownerId, ownerId),
          projectId ? inFamily(runs.projectId, projectId) : undefined,
          eq(runTasks.status, "started"),
        ),
      );
    await allUnlessFinished(rows.map(({ id }) => this.end(id)));
  }

  /**
   * Continues after a review, a spending limit, a failure, or a cancellation. After a review,
   * `version` is the plan the person read, so that nobody approves one they have not seen. `input` is
   * added to what the steps that are left are given.
   */
  async resume(
    runId: string,
    ownerId: string,
    { version, budgetUsd, input }: { version?: number; budgetUsd?: number; input?: Data } = {},
  ) {
    await this.owned(runId, ownerId, "edit");
    await this.change(runId, async (tx, run, tasks) => {
      if (run.status === "active") throw new AppError(409, "active", "This run is already going.");
      if (run.status === "succeeded")
        throw new AppError(409, "finished", "This run has already finished.");
      const newest = run.plan?.version;
      const toRead = run.reviewSteps.some((key) => !this.isGate(tasks, key));
      if (toRead && newest !== undefined && version === undefined) {
        if (run.status === "review")
          throw new AppError(422, "version_needed", "Send the version of the script you read.");
        // It was stopped before the person had read it.
        return { patch: { status: "review", message: READ_FIRST, finishedAt: null } };
      }
      if (version !== undefined && version !== newest)
        throw new AppError(409, "changed_meanwhile", "The script changed. Load it again.");
      await this.checkBudget(tx, run, budgetUsd);
      await tx
        .update(runTasks)
        .set({ status: "pending", jobId: null, error: null })
        .where(and(eq(runTasks.runId, runId), inArray(runTasks.status, ["failed", "refused"])));
      if (input)
        await tx
          .update(runTasks)
          .set({ input: withMore(input) })
          .where(unfinished(runId));
      return {
        patch: { ...REOPENED, ...askedNow(), ...(budgetUsd && { budgetUsd }) },
      };
    });
    return this.get(runId, ownerId);
  }

  /**
   * Does chosen tasks again, and whatever used their results. Everything else keeps its result.
   * Tasks that a chosen task added are removed: it will add them again. While the person is reading
   * a result, the run keeps waiting for them unless that result is made again. `input` is added to
   * what the chosen tasks are given.
   */
  async redo(
    runId: string,
    ownerId: string,
    options: { tasks: string[]; budgetUsd?: number; input?: Data },
  ) {
    await this.owned(runId, ownerId, "edit");
    const { budgetUsd, input } = options;
    await this.change(runId, async (tx, run, tasks) => {
      // A run that waits for its person can still have steps in progress.
      if (run.status === "active" || tasks.some((t) => t.status === "started"))
        throw new AppError(409, "active", "Wait for the steps in progress, or stop the run first.");
      await this.checkBudget(tx, run, budgetUsd);
      for (const key of options.tasks)
        if (!tasks.some((t) => t.key === key)) throw notFound(`Task ${key}`);
      const uses = tasks.map((task) => {
        const { takesTurns, gate } = this.handlers.get(task.kind) ?? {};
        const passed = task.status === "succeeded" && !run.reviewSteps.includes(task.key);
        if (gate && passed) return { ...task, needs: [] };
        if (!takesTurns) return task;
        const turns = tasks.filter((t) => t.kind === task.kind).map((t) => t.key);
        return { ...task, needs: task.needs.filter((key) => !turns.includes(key)) };
      });
      const { again, gone } = affected(uses, options.tasks);
      const unfinished = tasks.filter((t) => t.status === "failed" || t.status === "refused");
      const reset = [...again, ...unfinished.map((t) => t.key)];
      const among = (keys: string[]) => and(eq(runTasks.runId, runId), inArray(runTasks.key, keys));
      await tx
        .update(runTasks)
        .set({ status: "pending", jobId: null, error: null, finishedAt: null })
        .where(among(reset));
      // A file from before moves aside, so that a step does not take it for the new one, and still has
      // it when the new one fails. What was said about it was for that one time.
      const { output, key } = runTasks;
      const before = sql`case when ${output}->'asset' is null then ${output}->'before' else ${output} end`;
      const follows = notInArray(key, options.tasks);
      await tx
        .update(runTasks)
        .set({
          output: sql`case when ${before} is null then null
            else jsonb_build_object('before', ${before}, 'follows', ${follows}) end`,
          input: sql`${runTasks.input} - 'note'`,
        })
        .where(among(again));
      if (input)
        await tx
          .update(runTasks)
          .set({ input: withMore(input) })
          .where(among(options.tasks));
      if (gone.length) await tx.delete(runTasks).where(among(gone));
      // The person has still not read it, so the steps wait until they continue the run.
      const reviewSteps = run.reviewSteps.filter((key) => ![...reset, ...gone].includes(key));
      return {
        patch: {
          ...(reviewSteps.length
            ? {
                status: reviewSteps.every((key) => this.isGate(tasks, key))
                  ? ("paused" as const)
                  : ("review" as const),
                reviewSteps,
              }
            : REOPENED),
          ...askedNow(),
          ...(budgetUsd && { budgetUsd }),
        },
      };
    });
    return this.get(runId, ownerId);
  }

  /**
   * Adds steps to a run that has done its work, such as making one scene again. Steps that did not
   * finish are left out. If the new ones do not work, the run is as finished as before.
   */
  async extend(
    runId: string,
    ownerId: string,
    options: { tasks: NewTask[]; budgetUsd?: number; plan?: Data },
  ) {
    await this.owned(runId, ownerId, "edit");
    await this.change(runId, async (tx, run, tasks) => {
      if (!["succeeded", "failed", "cancelled"].includes(run.status))
        throw new AppError(409, "not_finished", "Wait until this run has finished, or stop it.");
      const { budgetUsd, plan } = options;
      await this.checkBudget(tx, run, budgetUsd);
      await tx.delete(runTasks).where(unfinished(runId));
      const kept = tasks.filter((t) => t.status === "succeeded");
      await this.add(tx, runId, kept, options.tasks, LATER);
      return {
        patch: {
          ...REOPENED,
          ...askedNow(),
          ...(budgetUsd && { budgetUsd }),
          ...(plan && { plan }),
        },
      };
    });
    return this.get(runId, ownerId);
  }

  /** Ends a change to a finished run. What was paid for is kept for the next one. */
  private async dropLater(
    tx: Tx,
    runId: string,
    message: string,
  ): Promise<{ patch: Partial<Run> }> {
    await tx.delete(runTasks).where(unfinished(runId));
    return { patch: { status: "succeeded", message, finishedAt: new Date() } };
  }

  /** Saves the person's edits to the script and scenes. `edit` gets the newest version. */
  async savePlan(runId: string, ownerId: string, edit: (now: Data | null) => Data) {
    await this.owned(runId, ownerId, "edit");
    await this.change(runId, async (_tx, run) => {
      // Results that wait to be looked at can still change what the rest is made from.
      if (run.status !== "review" && !(run.status === "paused" && run.reviewSteps.length))
        throw new AppError(409, "not_in_review", "The script can be changed while the run waits.");
      // The message was about the script as it was written.
      return { patch: { plan: edit(run.plan), message: null } };
    });
    return this.get(runId, ownerId);
  }

  private isGate = (tasks: Pick<RunTask, "key" | "kind">[], key: string) =>
    !!this.handlers.get(tasks.find((t) => t.key === key)?.kind ?? "")?.gate;

  private async checkRoom(tx: Tx, { id, ownerId }: Run) {
    // One at a time, or two starts could each see room for only one.
    await lockOwner(tx, ownerId);
    const others = and(eq(runs.ownerId, ownerId), eq(runs.status, "active"), ne(runs.id, id));
    if ((await tx.$count(runs, others)) < RUNS_PER_PERSON) return;
    throw new AppError(
      429,
      "too_many_runs",
      "You are making three videos already. Wait until one is finished, or stop one.",
    );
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

  private tasksOf(tx: Tx, runId: string): Promise<TaskState[]> {
    const { input, output, ...state } = getTableColumns(runTasks);
    return tx
      .select(state)
      .from(runTasks)
      .where(eq(runTasks.runId, runId))
      .orderBy(asc(runTasks.position));
  }

  private async add(tx: Tx, runId: string, existing: TaskState[], add: NewTask[], by?: string) {
    if (!add.length) return;
    const known = new Set(existing.map((t) => t.key));
    for (const { key } of add) {
      if (known.has(key)) throw new PermanentError(`There are two steps called ${key}.`);
      known.add(key);
    }
    for (const { key, needs = [] } of add)
      for (const need of needs)
        if (!known.has(need)) throw new PermanentError(`${key} needs ${need}, which is missing.`);
    if (known.size > MAX_TASKS)
      throw new PermanentError(`A run can have at most ${MAX_TASKS} steps.`);
    if (by && depthOf(existing, by) >= MAX_DEPTH)
      throw new PermanentError("Steps keep adding more steps, so the run was stopped.");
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
   * browsers. `stopped` says that the person ended it, so `onStop` is not called.
   */
  private async change(
    runId: string,
    edit: (
      tx: Tx,
      run: Run,
      tasks: TaskState[],
    ) => Promise<{ patch?: Partial<Run>; stopped?: boolean }>,
  ) {
    await this.db.transaction((tx) => this.changeIn(tx, runId, edit));
  }

  private async changeIn(tx: Tx, runId: string, edit: Parameters<Runs["change"]>[1]) {
    const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).for("update");
    if (!run) return;
    const before = await this.tasksOf(tx, runId);
    const { patch, stopped } = await edit(tx, run, before);
    if (patch?.status === "active" && run.status !== "active") await this.checkRoom(tx, run);
    const next = await this.advance(tx, { ...run, ...patch });
    const [after] = await tx
      .update(runs)
      .set({ ...patch, ...next, updatedAt: new Date() })
      .where(eq(runs.id, runId))
      .returning();
    await this.announce(tx, after!, before);
    const { status } = after!;
    const tell = !stopped && status !== "active" && status !== "cancelled";
    if (tell && status !== run.status)
      for (const listener of this.stopListeners) await listener(after!, tx);
  }

  /** Starts every task that is ready, up to the run's limit, or ends the run. */
  private async advance(tx: Tx, run: Run): Promise<Partial<Run>> {
    if (run.status !== "active") return {};
    const tasks = await this.tasksOf(tx, run.id);
    const started = tasks.filter((t) => t.status === "started").length;
    const failed = tasks.find((t) => t.status === "failed");
    if (failed) {
      if (started) return {};
      const message = `${failed.title} did not work: ${failed.error}`;
      if (isLater(failed)) return (await this.dropLater(tx, run.id, message)).patch;
      return { status: "failed", message, finishedAt: new Date() };
    }
    const done = new Set(tasks.filter((t) => t.status === "succeeded").map((t) => t.key));
    if (done.size === tasks.length) return { status: "succeeded", finishedAt: new Date() };
    const room = Math.max(0, run.maxParallel - started);
    let ready = tasks
      .filter((t) => t.status === "pending" && t.needs.every((key) => done.has(key)))
      .slice(0, room);
    // One at a time, because each repeats the calls it made before it was refused.
    if (!started && !ready.length) ready = tasks.filter((t) => t.status === "refused").slice(0, 1);
    if (!started && !ready.length) {
      const stuck = tasks.filter((t) => t.status === "pending").map((t) => t.title);
      return {
        status: "failed",
        message: `These steps wait for something that will never finish: ${stuck.slice(0, 5).join(", ")}.`,
        finishedAt: new Date(),
      };
    }
    for (const task of ready) {
      const job = await this.deps.jobs.enqueue(
        {
          type: this.handlers.get(task.kind)?.heavy ? HEAVY : WAITING,
          ownerId: run.ownerId,
          projectId: run.projectId,
          keyId: run.keyId,
          askedHere: run.askedHere,
          payload: { runId: run.id, key: task.key, title: task.title },
          maxAttempts: MAX_ATTEMPTS,
        },
        tx,
      );
      await tx
        .update(runTasks)
        .set({ status: "started", jobId: job.id, startedAt: NOW, finishedAt: null })
        .where(and(eq(runTasks.runId, run.id), eq(runTasks.key, task.key)));
    }
    return {};
  }

  private async announce(tx: Tx, run: Run, before: TaskState[]) {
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
    // The worker that had this job before may have died in the middle of a call.
    if (job.attempts > 1) await this.deps.spending.closeJobs(job.id);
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
        keep: (output) => this.keep(job, output),
        spend: (purpose) => ({
          ownerId: run!.ownerId,
          projectId: run!.projectId,
          purpose,
          runId: run!.id,
          jobId: job.id,
          workerId: job.workerId,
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
      throw withoutSql(known ?? error);
    }
    await this.save(signal, () => this.complete(job.id, task.runId, clean(result ?? {})));
    return {};
  }

  private async keep(job: Job, output: Data) {
    const mine = this.db
      .select()
      .from(jobRows)
      .where(and(eq(jobRows.id, job.id), eq(jobRows.workerId, job.workerId!)));
    const kept = await this.db
      .update(runTasks)
      .set({ output })
      .where(and(eq(runTasks.jobId, job.id), eq(runTasks.status, "started"), exists(mine)))
      .returning({ key: runTasks.key });
    if (!kept.length) throw new AppError(409, "stopped", "This step was stopped.");
  }

  /** Keeps trying while the database cannot be reached, because the work behind it was paid for. */
  private async save(signal: AbortSignal, store: () => Promise<void>) {
    for (let tries = 1; ; tries++) {
      try {
        return await store();
      } catch (error) {
        if (error instanceof AppError || error instanceof PermanentError) throw error;
        // Class 22 is bad data, 23 a broken rule, 42 a mistake in our own query.
        if (/^(22|23|42)/.test(databaseCode(error) ?? ""))
          throw new PermanentError("The result of this step could not be saved.", { cause: error });
        if (tries >= SAVE_TRIES) throw withoutSql(error);
        this.warn(error);
        await setTimeout(250 * 2 ** tries, undefined, { signal });
      }
    }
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
    return this.change(runId, async (tx, run, tasks) => {
      const task = await this.current(jobId, tx);
      if (!task) return {};
      await this.add(tx, runId, tasks, result.spawn ?? [], task.key);
      await tx
        .update(runTasks)
        .set(
          result.unfinished
            ? { status: "pending", jobId: null }
            : { status: "succeeded", output: result.output ?? {}, finishedAt: NOW },
        )
        .where(and(eq(runTasks.runId, runId), eq(runTasks.key, task.key)));
      return {
        patch: {
          ...(result.plan && { plan: result.plan }),
          ...(result.note && { message: result.note }),
          ...(result.pause && {
            status: "paused" as const,
            message: result.pause,
            reviewSteps: [...run.reviewSteps, task.key],
          }),
          ...(result.review && {
            status: "review" as const,
            message: result.review,
            reviewSteps: [...run.reviewSteps, task.key],
          }),
        },
      };
    });
  }

  /**
   * Calls in progress set aside the most they could cost. So while others are running, a refused
   * task waits until they have given money back, and only one that runs alone pauses the run.
   */
  private outOfMoney(jobId: string, runId: string, error: AppError) {
    return this.change(runId, async (tx, run, tasks) => {
      const task = await this.current(jobId, tx);
      if (!task) return {};
      await tx
        .update(runTasks)
        .set({
          status: "refused",
          jobId: null,
          output: { limit: error.code, before: task.output?.before },
          finishedAt: NOW,
        })
        .where(and(eq(runTasks.runId, runId), eq(runTasks.key, task.key)));
      // Money that others held when it was refused may be back by now.
      const others = tasks.some(
        (t) =>
          t.key !== task.key &&
          (t.status === "started" || (t.finishedAt && t.finishedAt >= task.startedAt!)),
      );
      // A run that waits for its person keeps waiting: they have not read the plan yet.
      if (others || run.status !== "active") return {};
      return { patch: { status: "paused", message: error.message } };
    });
  }

  /** Records that a task's job failed for good, or that someone cancelled just that job. */
  private async settle(job: Pick<Job, "id" | "status" | "error">) {
    await this.deps.spending.closeJobs(job.id);
    const lost = await this.current(job.id);
    if (!lost) return;
    await this.change(lost.runId, async (tx) => {
      const task = await this.current(job.id, tx);
      if (!task) return {};
      const error =
        job.status === "cancelled" ? "It was stopped." : (job.error ?? "Unknown error.");
      await tx
        .update(runTasks)
        .set({ status: "failed", error, finishedAt: NOW })
        .where(and(eq(runTasks.runId, task.runId), eq(runTasks.key, task.key)));
      return {};
    });
  }
}

const isLater = (task: Pick<RunTask, "spawnedBy" | "status">) =>
  task.spawnedBy === LATER && task.status !== "succeeded";

const withMore = (input: Data) => sql`${runTasks.input} || ${JSON.stringify(input)}::jsonb`;

const unfinished = (runId: string) =>
  and(eq(runTasks.runId, runId), ne(runTasks.status, "succeeded"));

const READ_FIRST = "Read the script and change what you like. Then continue.";

/** How many tasks had to add tasks before this one existed. */
function depthOf(tasks: TaskState[], key: string): number {
  const parents = new Map(tasks.map((t) => [t.key, t.spawnedBy]));
  let depth = 0;
  for (let at = parents.get(key); at; at = parents.get(at)) depth++;
  return depth;
}

/** Leaves out characters that the database cannot store, and refuses results that are too large. */
function clean(result: TaskResult): TaskResult {
  const text = JSON.stringify(result);
  if (Buffer.byteLength(text) > MAX_RESULT_BYTES)
    throw new PermanentError("The result of this step is too large to keep.");
  return JSON.parse(text, (_, value) =>
    typeof value === "string" ? value.replace(/\0|\p{Surrogate}/gu, "") : value,
  );
}

/** Errors from the database quote the query, which tells a person nothing. */
const withoutSql = (error: unknown) =>
  error instanceof DrizzleQueryError
    ? new PlainError("The database could not be reached. Try again.", { cause: error })
    : error;

/** The scenes a task is about, so that a page can show its progress next to them. */
const SCENES = sql<string[]>`coalesce(${runTasks.input}->'scenes',
  case when ${runTasks.input}->'scene' is null then '[]'::jsonb
  else jsonb_build_array(${runTasks.input}->'scene') end)`;

/** Steps are compared by time, and the clocks of two servers differ. */
const NOW = sql`clock_timestamp()`;
const REOPENED = {
  status: "active",
  message: null,
  finishedAt: null,
  reviewSteps: [] as string[],
} satisfies Partial<Run>;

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
export function appErrorIn(error: unknown): AppError | undefined {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; depth++) {
    if (e instanceof AppError) return e;
    e = "lastError" in e ? e.lastError : e.cause;
  }
  return undefined;
}
