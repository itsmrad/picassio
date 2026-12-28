import { setTimeout } from "node:timers/promises";
import { type AssetRef, findSound, newId, type Sound } from "@picassio/core";
import type { Logger } from "pino";
import { type Asset, Assets } from "../assets/service.ts";
import { AppError, reasonFor } from "../errors.ts";
import type { Generate } from "../generate/service.ts";
import { PermanentError } from "../jobs/queue.ts";
import type { LibrarySound } from "./assemble.ts";
import type { Run, TaskContext, TaskResult } from "./runs.ts";

/** What a step may leave behind: a file, or why there is none. */
export type Ordered = { asset?: AssetRef; failed?: string };
/** While a step is done again: what it made last, and whether only a step it needs was asked for. */
type Again = { before?: Ordered; follows?: boolean };
export const again = ({ task }: TaskContext) => (task.output ?? {}) as Again;

/** Gets the files that the steps of a run need, and pays for each of them once. */
export class Orders {
  private readonly deps: { assets: Assets; generate: Generate; log: Logger };

  constructor(deps: Orders["deps"]) {
    this.deps = deps;
  }

  /**
   * Something that is paid for by the piece. Its id is saved before it is ordered, so that a step
   * that is done again, after a crash or a stop, takes that one and does not order another. One that
   * failed after it may have been charged is ordered again only when the person says so.
   */
  async order(ctx: TaskContext, make: (id: string) => Promise<Asset>): Promise<Asset> {
    const { made, jobId } = (ctx.task.output ?? {}) as { made?: string; jobId?: string };
    const { signal, task } = ctx;
    // A person who continues the run gives the step a new job. A server that starts again does not.
    const renewed = jobId !== task.jobId;
    const { before } = again(ctx);
    // They asked once, so this counts for one order, also when the server starts again meanwhile.
    if (made && renewed) await ctx.keep({ before, made, jobId: task.jobId });
    const earlier =
      made &&
      (await this.deps.generate.pickUp(made, ctx.run.ownerId, {
        again: renewed,
        signal,
      }));
    if (earlier) return this.ready(ctx, earlier);
    const id = newId("ast");
    await ctx.keep({ before, made: id, jobId: task.jobId });
    return this.ready(ctx, await make(id));
  }

  /** A new file is measured and copied in the background. Its length is known only after that. */
  private async ready(ctx: TaskContext, made: Asset): Promise<Asset> {
    let asset = made;
    while (asset.status === "processing") {
      await setTimeout(200, undefined, { signal: ctx.signal });
      asset = await this.deps.assets.get(made.id, ctx.run.ownerId);
    }
    // Trying again would pay again.
    if (asset.status === "failed")
      throw new PermanentError(asset.error || "The new file could not be read.");
    return asset;
  }

  /**
   * A video is still good without these, so a failure is noted instead of stopping the run. What was
   * there before stays.
   */
  async optional(ctx: TaskContext, make: (id: string) => Promise<Asset>): Promise<TaskResult> {
    try {
      return { output: { asset: Assets.ref(await this.order(ctx, make)) } };
    } catch (error) {
      ctx.signal.throwIfAborted();
      // Money is for the person to decide about, and a step that was stopped has no result.
      if (error instanceof AppError && (error.status === 402 || error.code === "stopped"))
        throw error;
      this.deps.log.warn({ err: error, run: ctx.run.id }, "a picture or sound was left out");
      return { output: { ...again(ctx).before, failed: reasonFor(error) } };
    }
  }

  /** A sound that comes with the app. It costs nothing. */
  async fromLibrary(run: Run, sound: Sound): Promise<LibrarySound> {
    const asset = await this.deps.assets.addSound(run.ownerId, sound.id, run.projectId);
    return { asset: Assets.ref(asset), sound };
  }

  named = (run: Run, id: string) => this.fromLibrary(run, findSound(id)!);
}
