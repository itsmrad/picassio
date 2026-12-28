import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { newId } from "@picassio/core";
import { and, asc, count, desc, eq, inArray, isNull, or, sql, sum } from "drizzle-orm";
import type { Logger } from "pino";
import { causeOf } from "../agent/errors.ts";
import type { Ai } from "../ai/ai.ts";
import type { Assets } from "../assets/service.ts";
import type { Database, Tx } from "../db/client.ts";
import {
  assets as assetTable,
  jobs as jobTable,
  shares,
  styleExamples,
  styles,
  usage,
} from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";
import { type Job, type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import type { Speech } from "../speech/service.ts";
import type { Storage } from "../storage.ts";
import { storable } from "../text.ts";
import { newWork } from "../work.ts";
import { ANALYSER_VERSION, type Analysis, analyse, describe, withRecipe } from "./analyse.ts";
import { combine } from "./combine.ts";
import {
  FIELD_KEYS,
  FIELDS,
  type FieldKey,
  isFreeText,
  type Measure,
  type Measures,
  measure,
  type StyleValues,
} from "./fields.ts";
import { assertMayLearnFrom } from "./gate.ts";
import { importLink, readLink } from "./import-link.ts";
import { LOOK_MODEL, readLook } from "./measure/look.ts";
import { presetValues } from "./presets.ts";
import { guessUsd, lookAtShots, putTogether, type RecipeMaterial } from "./read-recipe.ts";
import { correct, type Recipe, type RecipeChange } from "./recipe.ts";

export type Style = typeof styles.$inferSelect;
export type Example = typeof styleExamples.$inferSelect;

export const MAX_EXAMPLES = 10;
/** The most that describing one video may cost, however often it is tried. */
export const MAX_LOOK_USD = 0.1;
/** The same with a recipe, which looks at every shot and listens to the words. */
export const MAX_RECIPE_USD = 0.8;
/** The length of most short videos, for a link: its real length is known only after the download. */
const USUAL_MS = [10_000, 60_000] as const;
const NO_ANSWER = "The AI model did not answer. Try again in a minute.";
const UNREADABLE = "We could not read this video. Try it again, or use another one.";

class VideoGone extends PermanentError {
  constructor() {
    super("The video is gone. Add it again.");
  }
}

interface Needs {
  config: Config;
  database: Database;
  events: Events;
  jobs: Jobs;
  assets: Assets;
  storage: Storage;
  ffmpeg: Ffmpeg;
  ai: Ai;
  speech: Speech;
  log: Logger;
}

/** What a job for an example carries. */
interface ExampleWork {
  exampleId: string;
  /** Only asks again for what a model did not describe. */
  onlyDescribe?: boolean;
  /** Also reads what kind of video it is, which costs more. */
  recipe?: boolean;
  /** What is spoken in it, when the person said so. */
  language?: string;
  /** Who looks at it, chosen when the person asked. */
  model?: string;
}

type Wants = Pick<ExampleWork, "recipe" | "language">;

/** What the user chose, over what was measured, over the built-in style it started from. */
export function effective(style: Pick<Style, "preset" | "measured" | "chosen">): StyleValues {
  const values: Record<string, unknown> = { ...presetValues(style.preset) };
  for (const key of FIELD_KEYS) {
    const value = key in style.chosen ? style.chosen[key] : style.measured[key]?.value;
    if (value !== undefined) values[key] = value;
  }
  return values as StyleValues;
}

/** Measured with less certainty than this, a value is a guess, and acting on it can do harm. */
const SURE_ENOUGH = 0.45;

/** The values to act on, and those too uncertain for it. What a person chose is never uncertain. */
export function usable(style: Pick<Style, "preset" | "measured" | "chosen">) {
  const preset = presetValues(style.preset);
  const unsure = FIELD_KEYS.filter(
    (key) => !(key in style.chosen) && (style.measured[key]?.confidence ?? 1) < SURE_ENOUGH,
  );
  const measured = { ...style.measured };
  for (const key of unsure) delete measured[key];
  return {
    values: effective({ ...style, measured }),
    guesses: Object.fromEntries(
      unsure
        .filter((key) => preset[key] === undefined)
        .map((key) => [key, style.measured[key]!.value]),
    ) as StyleValues,
  };
}

/**
 * All that leaves an account with a shared style: no moments, notes, or free text, which could show
 * or name what is in the videos. What is certain counts as chosen, because videos that are added to
 * a copy replace everything measured.
 */
export function withoutSources({
  preset,
  measured,
  chosen,
}: Pick<Style, "preset" | "measured" | "chosen">) {
  const kept: Record<string, unknown> = {};
  const guesses: Record<string, Measure> = {};
  for (const key of FIELD_KEYS) {
    if (isFreeText(key)) continue;
    const found = measured[key];
    if (key in chosen) kept[key] = chosen[key];
    else if (found && found.confidence >= SURE_ENOUGH) kept[key] = found.value;
    else if (found) guesses[key] = measure(found.value, found.confidence);
  }
  return { preset, measured: guesses as Measures, chosen: kept as StyleValues };
}

/** Styles and the videos they were learned from. */
export class Styles {
  private readonly needs: Needs;
  private readonly measuring = new Map<string, Promise<void>>();

  constructor(needs: Needs) {
    this.needs = needs;
  }

  private get db() {
    return this.needs.database.db;
  }

  registerJobs() {
    this.needs.jobs.handle("style.example", (context) => this.runExample(context), {
      // Each uses many cores for minutes, and a style can have ten.
      perPerson: 1,
      stopped: (job) => this.stopExample(job),
    });
  }

  list(ownerId: string) {
    return this.db
      .select({
        id: styles.id,
        name: styles.name,
        preset: styles.preset,
        createdAt: styles.createdAt,
        updatedAt: styles.updatedAt,
        examples: count(styleExamples.id),
        /** It has a video to make one like, also while that is being read. */
        recreates: sql<boolean>`coalesce(bool_or(${styleExamples.analysis} ? 'recipe' or ${jobTable.payload} ->> 'recipe' = 'true'), false)`,
      })
      .from(styles)
      .leftJoin(styleExamples, eq(styleExamples.styleId, styles.id))
      .leftJoin(jobTable, eq(jobTable.id, styleExamples.jobId))
      .where(eq(styles.ownerId, ownerId))
      .groupBy(styles.id)
      .orderBy(desc(styles.updatedAt));
  }

  async create(ownerId: string, name: string, preset: string | null = null): Promise<Style> {
    const [style] = await this.db
      .insert(styles)
      .values({ id: newId("sty"), ownerId, name, preset })
      .returning();
    return style!;
  }

  async get(styleId: string, ownerId: string): Promise<Style> {
    const [style] = await this.db
      .select()
      .from(styles)
      .where(and(eq(styles.id, styleId), eq(styles.ownerId, ownerId)));
    if (!style) throw notFound("Style");
    return style;
  }

  /** The style behind a public link, for whoever has the link. */
  async shared(linkId: string) {
    const [style] = await this.db
      .select({
        name: styles.name,
        preset: styles.preset,
        measured: styles.measured,
        chosen: styles.chosen,
      })
      .from(shares)
      .innerJoin(styles, eq(styles.id, shares.styleId))
      .where(eq(shares.id, linkId));
    if (!style) throw notFound("Style");
    return { name: style.name, ...withoutSources(style) };
  }

  /** Gives this person a style of their own that no longer depends on the link. */
  async copyShared(linkId: string, ownerId: string): Promise<Style> {
    const [style] = await this.db
      .insert(styles)
      .values({ id: newId("sty"), ownerId, ...(await this.shared(linkId)) })
      .returning();
    return style!;
  }

  async update(
    styleId: string,
    ownerId: string,
    change: { name?: string; chosen?: Record<string, unknown> },
  ): Promise<Style> {
    const edits = Object.entries(change.chosen ?? {}).map(([key, value]) => {
      if (!Object.hasOwn(FIELDS, key)) {
        throw new AppError(422, "unknown_field", `A style has no field "${key}".`);
      }
      const checked = FIELDS[key as FieldKey].schema.safeParse(value);
      if (!checked.success) {
        const { label } = FIELDS[key as FieldKey];
        throw new AppError(422, "bad_value", `${label}: ${checked.error.issues[0]!.message}.`);
      }
      return [key, checked.data] as const;
    });
    return this.change(styleId, ownerId, (style) => {
      const chosen = { ...style.chosen, ...Object.fromEntries(edits) } as StyleValues;
      return { ...(change.name && { name: change.name }), chosen };
    });
  }

  /** Drops the user's values for these fields, so the measured ones count again. */
  release(styleId: string, ownerId: string, keys: string[]): Promise<Style> {
    return this.change(styleId, ownerId, (style) => ({
      chosen: Object.fromEntries(
        Object.entries(style.chosen).filter(([key]) => !keys.includes(key)),
      ) as StyleValues,
    }));
  }

  private async change(
    styleId: string,
    ownerId: string,
    make: (style: Style, tx: Tx) => Partial<Style> | Promise<Partial<Style>>,
  ): Promise<Style> {
    const changed = await this.db.transaction(async (tx) => {
      const mine = and(eq(styles.id, styleId), eq(styles.ownerId, ownerId));
      const [style] = await tx.select().from(styles).where(mine).for("update");
      if (!style) throw notFound("Style");
      const [row] = await tx
        .update(styles)
        .set(await make(style, tx))
        .where(mine)
        .returning();
      return row!;
    });
    await this.announce(changed);
    return changed;
  }

  async remove(styleId: string, ownerId: string) {
    await this.get(styleId, ownerId);
    for (const example of await this.examples(styleId, ownerId)) {
      await this.removeExample(styleId, example.id, ownerId);
    }
    await this.db.delete(styles).where(and(eq(styles.id, styleId), eq(styles.ownerId, ownerId)));
  }

  // Examples ------------------------------------------------------------------------------------

  examples(styleId: string, ownerId: string): Promise<Example[]> {
    return this.db
      .select()
      .from(styleExamples)
      .where(and(eq(styleExamples.styleId, styleId), eq(styleExamples.ownerId, ownerId)))
      .orderBy(asc(styleExamples.createdAt));
  }

  /** What looking at each example has cost so far. */
  async withCosts(examples: Example[]): Promise<Array<Example & { costUsd: number }>> {
    if (!examples.length) return [];
    const ids = examples.map((e) => e.id);
    const rows = await this.db
      .select({ id: usage.runId, usd: sum(usage.costUsd).mapWith(Number) })
      .from(usage)
      .where(inArray(usage.runId, ids))
      .groupBy(usage.runId);
    const costs = new Map(rows.map(({ id, usd }) => [id, usd]));
    return examples.map((e) => ({ ...e, costUsd: costs.get(e.id) ?? 0 }));
  }

  async example(styleId: string, exampleId: string, ownerId: string): Promise<Example> {
    const [example] = await this.db
      .select()
      .from(styleExamples)
      .where(
        and(
          eq(styleExamples.id, exampleId),
          eq(styleExamples.styleId, styleId),
          eq(styleExamples.ownerId, ownerId),
        ),
      );
    if (!example) throw notFound("Example");
    return example;
  }

  /** The small picture of one shot. It lives in the example's row, so it goes when that goes. */
  async shotPicture(styleId: string, exampleId: string, shotId: string, ownerId: string) {
    const [found] = await this.db
      .select({
        // Picked by the database, because the whole analysis is large and a page asks for each shot.
        jpeg: sql<string | null>`jsonb_path_query_first(
          ${styleExamples.analysis}, '$.shotPictures[*] ? (@.shot == $shot)',
          jsonb_build_object('shot', ${shotId}::text)
        )->>'jpeg'`,
      })
      .from(styleExamples)
      .where(
        and(
          eq(styleExamples.id, exampleId),
          eq(styleExamples.styleId, styleId),
          eq(styleExamples.ownerId, ownerId),
        ),
      );
    if (!found?.jpeg) throw notFound("Picture");
    return Buffer.from(found.jpeg, "base64");
  }

  /** What reading a video with a recipe will probably cost. Asking is free. */
  async estimate(
    ownerId: string,
    { durationMs, shots, language }: { durationMs?: number; shots?: number; language?: string },
  ) {
    const [shortest, longest] = durationMs ? [durationMs, durationMs] : USUAL_MS;
    const model = await this.needs.ai.standIn(ownerId, LOOK_MODEL);
    // A subscription that looks at it costs nothing by the video.
    const looking = (ms: number) =>
      model === LOOK_MODEL ? guessUsd(ms, shots) : { low: 0, high: 0 };
    const hearing = (ms: number) => this.needs.speech.hearingUsd(ownerId, ms, language);
    const low = looking(shortest).low + (await hearing(shortest));
    const high = looking(longest).high + (await hearing(longest));
    const cents = (usd: number) => usd && Math.min(MAX_RECIPE_USD, Math.max(1, usd) / 100);
    return {
      usd: { low: cents(Math.floor(low * 100)), high: cents(Math.ceil(high * 100)) },
      mostUsd: MAX_RECIPE_USD,
      lengthKnown: !!durationMs,
    };
  }

  /** Adds a video to learn from: one uploaded as a reference, or a link. */
  async addExample(
    styleId: string,
    ownerId: string,
    input: ({ assetId: string } | { url: string }) & {
      keep: boolean;
      recipe?: boolean;
      language?: string;
    },
  ): Promise<Example> {
    await this.get(styleId, ownerId);
    let from: Pick<Example, "name" | "sourceUrl" | "assetId">;
    if ("url" in input) {
      const link = readLink(input.url);
      from = { name: `${link.site} video`, sourceUrl: link.url, assetId: null };
    } else {
      const asset = await this.needs.assets.get(input.assetId, ownerId);
      if (asset.kind !== "video")
        throw new AppError(422, "not_a_video", "Choose a video to learn a style from.");
      if (asset.status !== "ready")
        throw new AppError(409, "not_ready", "Wait until this upload has finished.");
      from = { name: asset.name, sourceUrl: null, assetId: asset.id };
    }
    await assertMayLearnFrom({
      ownerId,
      kind: from.sourceUrl ? "link" : "upload",
      url: from.sourceUrl ?? undefined,
    });
    const model = await this.needs.ai.standIn(ownerId, LOOK_MODEL);
    return this.db.transaction(async (tx) => {
      await tx.select({ id: styles.id }).from(styles).where(eq(styles.id, styleId)).for("update");
      const [{ have }] = (await tx
        .select({ have: count() })
        .from(styleExamples)
        .where(eq(styleExamples.styleId, styleId))) as [{ have: number }];
      if (have >= MAX_EXAMPLES) {
        throw new AppError(
          422,
          "too_many",
          `A style can have ${MAX_EXAMPLES} videos. Remove one first.`,
        );
      }
      // Together with its job, because an example without one would wait for ever.
      const id = newId("exm");
      const { recipe, language } = input;
      const payload: ExampleWork = { exampleId: id, recipe, language, model };
      const job = await this.needs.jobs.enqueue(
        { type: "style.example", ownerId, payload: { ...payload } },
        tx,
      );
      const [row] = await tx
        .insert(styleExamples)
        .values({
          ...{ id, ownerId, styleId, jobId: job.id, keep: input.keep, status: "waiting" },
          ...from,
        })
        .returning();
      return row!;
    });
  }

  /** Watches a video again that could not be read, or asks again for a missing description. */
  async retryExample(styleId: string, exampleId: string, ownerId: string): Promise<Example> {
    await this.example(styleId, exampleId, ownerId);
    const model = await this.needs.ai.standIn(ownerId, LOOK_MODEL);
    return this.db.transaction(async (tx) => {
      const mine = eq(styleExamples.id, exampleId);
      const [example] = await tx.select().from(styleExamples).where(mine).for("update");
      const { unseen, unread } = example?.analysis ?? {};
      const onlyDescribe = example?.status === "ready" && !!(unseen || unread);
      const [last] = await tx
        .select({ status: jobTable.status, payload: jobTable.payload })
        .from(jobTable)
        .where(eq(jobTable.id, example?.jobId ?? ""));
      if (onlyDescribe && last && ["queued", "running"].includes(last.status))
        throw new AppError(409, "in_progress", "This video is being described already.");
      if (!onlyDescribe && example?.status !== "failed")
        throw new AppError(409, "not_failed", "This video did not fail.");
      const job = await this.needs.jobs.enqueue(
        {
          type: "style.example",
          ownerId,
          payload: { ...last?.payload, exampleId, onlyDescribe, model },
        },
        tx,
      );
      // What was measured stays in use while the pictures are described.
      const [row] = await tx
        .update(styleExamples)
        .set({ jobId: job.id, ...(!onlyDescribe && { status: "waiting", error: null }) })
        .where(mine)
        .returning();
      return row!;
    });
  }

  /** Puts in what a person corrected in a recipe. */
  async correctRecipe(
    styleId: string,
    exampleId: string,
    ownerId: string,
    change: RecipeChange,
  ): Promise<Recipe> {
    await this.example(styleId, exampleId, ownerId);
    const recipe = await this.db.transaction(async (tx) => {
      const mine = eq(styleExamples.id, exampleId);
      const [example] = await tx.select().from(styleExamples).where(mine).for("update");
      const { analysis } = example ?? {};
      if (!analysis?.recipe) throw notFound("Recipe");
      const { data, error } = correct(analysis.recipe, change);
      if (!data) throw new AppError(422, "bad_value", error.issues[0]!.message);
      await tx
        .update(styleExamples)
        .set({ analysis: storable({ ...analysis, recipe: data }) })
        .where(mine);
      return data;
    });
    await this.announce(await this.get(styleId, ownerId));
    return recipe;
  }

  async removeExample(styleId: string, exampleId: string, ownerId: string) {
    const example = await this.example(styleId, exampleId, ownerId);
    if (example.jobId) await this.needs.jobs.cancel(example.jobId, ownerId).catch(() => {});
    await this.db.delete(styleExamples).where(eq(styleExamples.id, exampleId));
    await this.discardUnused(example.assetId, ownerId);
    await this.recombine(styleId, ownerId);
  }

  private async setExample(exampleId: string, change: Partial<Example>) {
    const [row] = await this.db
      .update(styleExamples)
      .set(change)
      .where(eq(styleExamples.id, exampleId))
      .returning();
    return row;
  }

  /** Learns again from every video that is ready, and from `finished`, which becomes ready now. */
  private async recombine(styleId: string, ownerId: string, finished?: string) {
    await this.change(styleId, ownerId, async (_, tx) => {
      if (finished) {
        await tx
          .update(styleExamples)
          .set({ status: "ready" })
          .where(eq(styleExamples.id, finished));
      }
      const ready = await tx
        .select({
          id: styleExamples.id,
          measures: sql<Measures>`${styleExamples.analysis}->'measures'`,
        })
        .from(styleExamples)
        .where(and(eq(styleExamples.styleId, styleId), eq(styleExamples.status, "ready")))
        .orderBy(asc(styleExamples.createdAt));
      return { measured: combine(ready) };
    });
  }

  private announce(style: Style) {
    return this.needs.events.publish({
      ownerId: style.ownerId,
      projectId: null,
      type: "style",
      data: { id: style.id, name: style.name },
    });
  }

  // The job -------------------------------------------------------------------------------------

  private async runExample({ job, signal, progress }: JobContext) {
    const { log } = this.needs;
    const { exampleId, onlyDescribe, ...wants } = job.payload as unknown as ExampleWork;
    const [example] = await this.db
      .select()
      .from(styleExamples)
      .where(and(eq(styleExamples.id, exampleId), eq(styleExamples.ownerId, job.ownerId)));
    if (example && onlyDescribe) {
      progress(0.1, "Describing the pictures");
      return this.describeExample(example, job, signal);
    }
    if (!example || example.status === "ready") return {};
    await this.setExample(exampleId, { status: "analysing", error: null });
    const work = await newWork(this.needs, "style", job);
    try {
      // An earlier try learned all of this upload and stopped before it was ready. Its video may be
      // gone. Without the look something is missing, so then the video is needed again.
      const { looked, unseen, unread, version } = example.analysis ?? {};
      const current = version === ANALYSER_VERSION && hasRecipe(example.analysis, wants.recipe);
      if (current && looked && !example.sourceUrl && !example.keep) {
        await this.finish(example);
        return { exampleId, styleId: example.styleId };
      }
      progress(0.02, example.sourceUrl ? "Fetching the video" : "Watching the video");
      const video = await this.openVideo(example, work, signal).catch((error) => {
        // Its pictures were kept, so they can still be described.
        if (error instanceof VideoGone && current && (unseen || unread)) return null;
        throw error;
      });
      if (!video) {
        await this.finish(example);
        return { exampleId, styleId: example.styleId };
      }
      const fileHash = await hashFile(video.path);
      // Saved at once, so that a failure later on does not pay for measuring again.
      await this.measureOnce(example, fileHash, wants, () =>
        this.measure(video.path, wants, job, signal, (fraction) =>
          progress(0.1 + 0.85 * fraction, "Watching the video"),
        ),
      );
      const assetId = example.keep ? await this.keepVideo(example, video) : example.assetId;
      await this.setExample(exampleId, { name: video.name, assetId });
      await this.finish({ ...example, assetId });
      return { exampleId, styleId: example.styleId };
    } catch (error) {
      if (!signal.aborted && (error instanceof PermanentError || job.attempts >= job.maxAttempts)) {
        log.warn({ err: error, exampleId }, "style example failed");
        const message = error instanceof PermanentError ? error.message : UNREADABLE;
        await this.setExample(exampleId, { status: "failed", error: message });
      }
      throw error;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  private async describeExample(example: Example, job: Job, signal: AbortSignal) {
    const { id, styleId } = example;
    let { analysis } = example;
    const save = async (better: Analysis) => {
      analysis = storable(better);
      const saved = await this.setExample(id, { analysis });
      if (saved) await this.recombine(styleId, job.ownerId);
    };
    try {
      if (analysis?.unseen) {
        const { jpeg, ...about } = analysis.unseen;
        const sheet = Buffer.from(jpeg, "base64");
        const look = await readLook(
          this.needs.ai,
          lookContext(job),
          sheet,
          about,
          signal,
          lookerOf(job),
        );
        await save(describe(analysis, look));
      }
      if (analysis?.unread)
        await save(withRecipe(analysis, await this.readRecipe(job, analysis.unread, signal)));
    } catch (error) {
      if (signal.aborted) throw error;
      // Asked again only when the person says so, because each time can cost money.
      const cause = causeOf(error);
      throw new PermanentError(cause instanceof AppError ? cause.message : NO_ANSWER);
    }
    return { exampleId: id, styleId };
  }

  private async readRecipe(job: Job, material: RecipeMaterial, signal: AbortSignal) {
    const seen = await lookAtShots(
      this.needs.ai,
      lookContext(job),
      material,
      signal,
      lookerOf(job),
    );
    return putTogether(material.facts, seen);
  }

  /** Deletes the video first, so that "ready" also means that it is gone. */
  private async finish({ id, styleId, ownerId, assetId }: Example) {
    await this.discardUnused(assetId, ownerId);
    // The example can be removed while it is measured.
    const [still] = await this.db.select().from(styleExamples).where(eq(styleExamples.id, id));
    if (still) await this.recombine(styleId, ownerId, id);
  }

  /** Runs when the job ended without finishing, also when it never started. */
  private async stopExample({ id, payload, ownerId, status }: Job) {
    const error = status === "cancelled" ? "Stopped." : UNREADABLE;
    await this.db
      .update(styleExamples)
      .set({ status: "failed", error })
      .where(
        and(
          eq(styleExamples.id, (payload as { exampleId: string }).exampleId),
          eq(styleExamples.ownerId, ownerId),
          // The video may have been tried again by now, with another job.
          eq(styleExamples.jobId, id),
          inArray(styleExamples.status, ["waiting", "analysing"]),
        ),
      );
  }

  /**
   * Looks at the same video only once, also when it was added twice at the same moment.
   * shortcut: only within one server process, until several workers often get the same file.
   */
  private async measureOnce(
    { id, ownerId }: Example,
    fileHash: string,
    wants: Wants,
    measure: () => Promise<Analysis>,
  ): Promise<void> {
    const key = `${ownerId} ${fileHash}`;
    for (let same = this.measuring.get(key); same; same = this.measuring.get(key)) {
      await same.catch(() => {});
    }
    const work = (async () => {
      const analysis =
        (await this.measuredBefore(ownerId, fileHash, wants)) ?? storable(await measure());
      await this.setExample(id, { fileHash, analysis });
    })();
    this.measuring.set(key, work);
    try {
      await work;
    } finally {
      this.measuring.delete(key);
    }
  }

  private async openVideo(example: Example, work: string, signal: AbortSignal) {
    const { config, assets, storage } = this.needs;
    const asset = example.assetId ? await assets.get(example.assetId, example.ownerId) : null;
    // A linked video has no file of its own until it is stored, which can fail halfway.
    if (example.sourceUrl && !asset?.files.original) {
      const { path, title } = await importLink(readLink(example.sourceUrl), {
        program: config.YTDLP_PATH,
        ffmpeg: config.FFMPEG_PATH,
        cookies: config.IMPORT_COOKIES_FILE,
        dir: work,
        signal,
      });
      return { path, name: title };
    }
    if (!asset) throw new VideoGone();
    const uploaded = assets.uploadPath(asset.id);
    if (await stat(uploaded).catch(() => null)) return { path: uploaded, name: asset.name };
    if (!asset.files.original) throw new VideoGone();
    const path = join(work, "video");
    await storage.getFile(asset.files.original, path, signal);
    return { path, name: asset.name };
  }

  private async measuredBefore(ownerId: string, fileHash: string, { recipe, language }: Wants) {
    const [same] = await this.db
      .select({ analysis: styleExamples.analysis })
      .from(styleExamples)
      .where(
        and(
          eq(styleExamples.ownerId, ownerId),
          eq(styleExamples.fileHash, fileHash),
          sql`(${styleExamples.analysis}->>'version')::int = ${ANALYSER_VERSION}`,
          // Without the look, it is worth trying again.
          sql`(${styleExamples.analysis}->>'looked')::boolean`,
          recipe ? sql`${styleExamples.analysis} ? 'recipe'` : undefined,
          // Somebody who names another language wants the words heard again.
          recipe && language
            ? sql`${styleExamples.analysis}->'recipe'->'narrator'->>'language' = ${language}`
            : undefined,
        ),
      )
      .limit(1);
    return same?.analysis ?? null;
  }

  private measure(
    path: string,
    { recipe, language }: Wants,
    job: Job,
    signal: AbortSignal,
    progress: (fraction: number) => void,
  ): Promise<Analysis> {
    const { ffmpeg, ai, speech } = this.needs;
    const context = lookContext(job);
    let spoken = { code: "", guessed: false };
    return analyse(path, {
      ffmpeg,
      signal,
      progress,
      look: (sheet, about) => readLook(ai, context, sheet, about, signal, lookerOf(job)),
      ...(recipe && {
        transcribe: async () => {
          const heard = await speech.hear(context, path, { language, signal });
          spoken = { code: heard.language, guessed: heard.languageGuessed };
          return heard.words;
        },
        language: () => spoken,
        recipe: (material: RecipeMaterial) => this.readRecipe(job, material, signal),
      }),
    });
  }

  /** Moves the video from its temporary place into storage, and returns its asset. */
  private async keepVideo(example: Example, video: { path: string; name: string }) {
    const { assets, storage } = this.needs;
    const existing = example.assetId ? await assets.get(example.assetId, example.ownerId) : null;
    if (existing?.files.original) return existing.id;
    const asset =
      existing ??
      (await assets
        .createIfItFits({
          ownerId: example.ownerId,
          ...{ kind: "video", name: video.name, status: "processing", source: "reference" },
          mime: "video/mp4",
          sizeBytes: (await stat(video.path)).size,
        })
        .catch((error) => {
          throw error instanceof AppError ? new PermanentError(error.message) : error;
        }));
    // Known before anything is stored, so that a failure cannot leave it behind.
    await this.setExample(example.id, { assetId: asset.id });
    const original = `assets/${asset.id}/original`;
    await storage.putFile(original, video.path, asset.mime);
    await assets.update(asset.id, { status: "ready", files: { original } });
    await rm(assets.uploadPath(asset.id), { force: true });
    return asset.id;
  }

  /** Deletes a reference video once every example of it is measured and none keeps it. */
  private async discardUnused(assetId: string | null, ownerId: string) {
    if (!assetId) return;
    const [needed] = await this.db
      .select({ id: styleExamples.id })
      .from(styleExamples)
      .where(
        and(
          eq(styleExamples.assetId, assetId),
          or(eq(styleExamples.keep, true), isNull(styleExamples.analysis)),
        ),
      )
      .limit(1);
    if (needed) return;
    const [asset] = await this.db
      .select()
      .from(assetTable)
      .where(and(eq(assetTable.id, assetId), eq(assetTable.ownerId, ownerId)));
    // A video from the library belongs to the user's projects and stays.
    if (asset?.source === "reference") await this.needs.assets.discardReference(asset);
  }
}

/** The limit counts every try at one video. The money is held for this try's job. */
const lookContext = ({ id: jobId, ownerId, workerId, payload }: Job) => {
  const { exampleId: runId, recipe } = payload as unknown as ExampleWork;
  const runLimitUsd = recipe ? MAX_RECIPE_USD : MAX_LOOK_USD;
  return { ownerId, purpose: "style", runLimitUsd, runId, jobId, workerId };
};

const lookerOf = ({ payload }: Job) => (payload as unknown as ExampleWork).model;

/** Whether nothing about the recipe is missing that only the video could give. */
const hasRecipe = (analysis: Analysis | null, wanted?: boolean) =>
  !wanted || !!(analysis?.recipe || analysis?.unread);

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}
