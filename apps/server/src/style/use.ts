import { rm } from "node:fs/promises";
import { join } from "node:path";
import { type Transcripts, wordsOf } from "@picassio/core";
import { and, asc, eq } from "drizzle-orm";
import type { Logger } from "pino";
import type { Asset, Assets } from "../assets/service.ts";
import type { Database } from "../db/client.ts";
import { styleUses } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import { type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import { author, type Projects } from "../projects/service.ts";
import type { Storage } from "../storage.ts";
import { newWork } from "../work.ts";
import { analyse } from "./analyse.ts";
import { planStyleInTurns } from "./apply.ts";
import { readCorrections } from "./corrections.ts";
import { distance } from "./distance.ts";
import type { StyleValues } from "./fields.ts";
import { type Footage, measureFootage } from "./footage.ts";
import type { Part } from "./parts.ts";
import { effective, type Styles, usable } from "./service.ts";

interface Needs {
  config: Config;
  database: Database;
  jobs: Jobs;
  projects: Projects;
  assets: Assets;
  storage: Storage;
  ffmpeg: Ffmpeg;
  styles: Styles;
  log: Logger;
}

const AT_ONCE = 3;
/** The parts that depend on how the footage looks and sounds. */
const WATCHES: Part[] = ["shots", "color", "music"];

/** Measuring video takes most of a processor, so nobody runs two at once. */
const ONE = { perPerson: 1 };

/** Puts styles to work: edits a project in one, learns from corrections, compares a finished video. */
export class StyleUse {
  private readonly needs: Needs;

  constructor(needs: Needs) {
    this.needs = needs;
  }

  registerJobs() {
    this.needs.jobs.handle("style.apply", (context) => this.runApply(context), ONE);
    this.needs.jobs.handle("style.compare", (context) => this.runCompare(context), ONE);
  }

  async apply(styleId: string, ownerId: string, input: { projectId: string; parts?: Part[] }) {
    const { styles, projects, jobs } = this.needs;
    const { projectId, parts } = input;
    await Promise.all([styles.get(styleId, ownerId), projects.get(projectId, ownerId)]);
    return jobs.enqueue({
      ...{ type: "style.apply", ownerId, projectId },
      payload: { styleId, parts },
    });
  }

  private async runApply({ job, signal, progress }: JobContext) {
    const { styles, projects } = this.needs;
    const { ownerId } = job;
    const { styleId, parts: only } = job.payload as { styleId: string; parts?: Part[] };
    const projectId = job.projectId!;
    const style = await styles.get(styleId, ownerId);
    const { values, guesses } = usable(style);
    // Another try of this job, after the first one saved its work and stopped.
    const saved = await projects.savedAs(projectId, job.id);
    if (saved !== undefined) {
      const mine = (await this.uses(projectId, ownerId)).find((use) => use.jobId === job.id);
      if (mine) return { styleId, revision: saved, ...mine.report };
    }

    const watches = !only || only.some((part) => WATCHES.includes(part));
    const unread: string[] = [];
    const known = new Map<string, Footage>();
    const transcripts: Transcripts = new Map();

    // The person can go on editing meanwhile. Then the style is planned again for the newer project.
    for (let attempt = 1; ; attempt++) {
      const project = await projects.get(projectId, ownerId);
      // After the project: a style saved in between makes the commit fail, and this is read again.
      const earlier = await this.uses(projectId, ownerId);
      const made = Object.assign({}, ...earlier.map((use) => use.made));
      const looksBefore = earlier.find((use) => use.styleId === styleId)?.looks;
      const assets = await this.needs.assets.getMany(Object.keys(project.doc.assets), ownerId);
      for (const { id, transcript } of assets)
        if (transcript) transcripts.set(id, wordsOf(transcript));
      const missing = assets.filter((a) => watches && a.status === "ready" && !known.has(a.id));
      await this.withFiles(missing, { job, signal }, async (asset, open) => {
        const words = transcripts.get(asset.id) ?? null;
        try {
          const path = await open();
          known.set(asset.id, await measureFootage(this.needs.ffmpeg, path, words, signal));
        } catch (error) {
          if (signal.aborted) throw error;
          this.needs.log.warn({ err: error, assetId: asset.id }, "footage could not be measured");
          known.set(asset.id, { look: null, levelDb: null, beats: [] });
          unread.push(asset.name);
        }
        progress((0.9 * known.size) / assets.length, "Watching your footage");
      });
      const looks = new Map([...known].flatMap(([id, f]) => (f.look ? [[id, f.look]] : [])));
      const plan = await planStyleInTurns(project.doc, values, {
        ...{ transcripts, looks, parts: only, guesses, made },
        levels: new Map(
          [...known].flatMap(([id, f]) => (f.levelDb === null ? [] : [[id, f.levelDb]])),
        ),
        beats: new Map([...known].map(([id, f]) => [id, f.beats])),
      });
      const { ops, parts, notes } = plan;
      if (unread.length) {
        const names = unread.map((name) => `"${name}"`).join(", ");
        notes.push(`Could not be read, so its colours and sound were left alone: ${names}.`);
      }
      const report = { changes: ops.length, parts, notes };
      const use = {
        ...{ values, looks: { ...looksBefore, ...Object.fromEntries(looks) } },
        ...{ made: plan.made, jobId: job.id, report, updatedAt: new Date() },
      };
      // Stopped while it was planned. After the commit it is too late.
      signal.throwIfAborted();
      try {
        const { revision } = await projects.commit({
          ...{ projectId, ownerId, ops, baseRevision: project.revision, commitId: job.id },
          ...{ label: `Style "${style.name}"`, author: author() },
          // By this name it can be undone also after later edits.
          groupId: job.id,
          // Without it, the style's own work would later look like the person's.
          together: (tx) =>
            tx
              .insert(styleUses)
              .values({ projectId, styleId, ownerId, ...use })
              .onConflictDoUpdate({ target: [styleUses.projectId, styleUses.styleId], set: use }),
        });
        return { styleId, revision, ...report };
      } catch (error) {
        // Refused, because the project is no longer the one that was planned for.
        if (!(error instanceof AppError && [409, 422].includes(error.status))) throw error;
        if (attempt === 3) {
          throw new PermanentError("The project kept changing. Try again when you stop editing.");
        }
      }
    }
  }

  private uses(projectId: string, ownerId: string) {
    return this.needs.database.db
      .select()
      .from(styleUses)
      .where(and(eq(styleUses.projectId, projectId), eq(styleUses.ownerId, ownerId)))
      .orderBy(asc(styleUses.updatedAt));
  }

  /** What the person changed by hand since the style was applied, as values the style could take. */
  async corrections(styleId: string, ownerId: string, projectId: string): Promise<StyleValues> {
    const { styles, projects } = this.needs;
    const [, project] = await Promise.all([
      styles.get(styleId, ownerId),
      projects.get(projectId, ownerId),
    ]);
    const use = (await this.uses(projectId, ownerId)).find((u) => u.styleId === styleId);
    if (!use) {
      throw new AppError(409, "not_applied", "Apply this style to the project first.");
    }
    return readCorrections(project.doc, use.values, new Map(Object.entries(use.looks)));
  }

  /** Measures a finished video and says how far it is from the style. */
  async compare(styleId: string, ownerId: string, assetId: string) {
    const { styles, assets, jobs } = this.needs;
    const [, asset] = await Promise.all([
      styles.get(styleId, ownerId),
      assets.get(assetId, ownerId),
    ]);
    if (asset.kind !== "video") throw new AppError(422, "not_a_video", "Choose a video.");
    if (asset.status !== "ready") {
      throw new AppError(409, "not_ready", "Wait until this video is ready.");
    }
    return jobs.enqueue({ type: "style.compare", ownerId, payload: { styleId, assetId } });
  }

  private async runCompare({ job, signal, progress }: JobContext) {
    const { styles, assets, ffmpeg } = this.needs;
    const { styleId, assetId } = job.payload as { styleId: string; assetId: string };
    const style = await styles.get(styleId, job.ownerId);
    const asset = await assets.get(assetId, job.ownerId);
    const words = asset.transcript?.words;
    let result: Awaited<ReturnType<typeof analyse>>;
    await this.withFiles([asset], { job, signal }, async (_, open) => {
      const path = await open();
      result = await analyse(path, {
        ...{ ffmpeg, signal, transcribe: words && (async () => words) },
        progress: (fraction) => progress(fraction, "Watching the video"),
      }).catch((error) => {
        if (signal.aborted) throw error;
        // The error itself names files on the server.
        throw new PermanentError("This video could not be read.", { cause: error });
      });
    });
    const measured = effective({ preset: null, chosen: {}, measured: result!.measures });
    return { styleId, assetId, ...distance(effective(style), measured) };
  }

  /** Hands over each asset's file, a few at a time, and deletes the copies afterwards. */
  private async withFiles(
    assets: Asset[],
    { job, signal }: Pick<JobContext, "job" | "signal">,
    use: (asset: Asset, open: () => Promise<string>) => Promise<void>,
  ) {
    if (!assets.length) return;
    const { storage } = this.needs;
    const work = await newWork(this.needs, "style", job);
    const waiting = [...assets];
    const next = async () => {
      for (let asset = waiting.shift(); asset; asset = waiting.shift()) {
        const key = asset.files.original ?? asset.files.proxy;
        if (!key) continue;
        const path = join(work, asset.id);
        await use(asset, async () => {
          await storage.getFile(key, path, signal);
          return path;
        });
        await rm(path, { force: true });
      }
    };
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, next));
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
}
