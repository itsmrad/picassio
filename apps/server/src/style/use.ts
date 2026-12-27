import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Transcripts } from "@picassio/core";
import { and, eq } from "drizzle-orm";
import type { Asset, Assets } from "../assets/service.ts";
import type { Database } from "../db/client.ts";
import { styleUses } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import { type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import type { Projects } from "../projects/service.ts";
import type { Storage } from "../storage.ts";
import { analyse } from "./analyse.ts";
import { planStyle } from "./apply.ts";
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
}

const AT_ONCE = 3;

/** Puts styles to work: edits a project in one, learns from corrections, compares a finished video. */
export class StyleUse {
  private readonly needs: Needs;

  constructor(needs: Needs) {
    this.needs = needs;
  }

  registerJobs() {
    this.needs.jobs.handle("style.apply", (context) => this.runApply(context));
    this.needs.jobs.handle("style.compare", (context) => this.runCompare(context));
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
    const { styles, projects, database } = this.needs;
    const { ownerId } = job;
    const { styleId, parts: only } = job.payload as { styleId: string; parts?: Part[] };
    const projectId = job.projectId!;
    const style = await styles.get(styleId, ownerId);
    const { values, guesses } = usable(style);
    const known = new Map<string, Footage>();
    const transcripts: Transcripts = new Map();

    // The person can go on editing meanwhile. Then the style is planned again for the newer project.
    for (let attempt = 1; ; attempt++) {
      const project = await projects.get(projectId, ownerId);
      const assets = await this.needs.assets.getMany(Object.keys(project.doc.assets), ownerId);
      for (const { id, transcript } of assets)
        if (transcript) transcripts.set(id, transcript.words);
      const missing = assets.filter((a) => a.status === "ready" && !known.has(a.id));
      await this.withFiles(missing, signal, async (asset, path) => {
        const words = transcripts.get(asset.id) ?? null;
        known.set(asset.id, await measureFootage(this.needs.ffmpeg, path, words, signal));
        progress((0.9 * known.size) / assets.length, "Watching your footage");
      });
      const looks = new Map([...known].flatMap(([id, f]) => (f.look ? [[id, f.look]] : [])));
      const { ops, notes, parts } = planStyle(project.doc, values, {
        ...{ transcripts, looks, parts: only, guesses },
        levels: new Map(
          [...known].flatMap(([id, f]) => (f.levelDb === null ? [] : [[id, f.levelDb]])),
        ),
        beats: new Map([...known].map(([id, f]) => [id, f.beats])),
      });
      try {
        const { revision } = await projects.commit({
          ...{ projectId, ownerId, ops, baseRevision: project.revision },
          ...{ label: `Style "${style.name}"`, author: "user" },
        });
        const use = { values, looks: Object.fromEntries(looks), updatedAt: new Date() };
        await database.db
          .insert(styleUses)
          .values({ projectId, styleId, ownerId, ...use })
          .onConflictDoUpdate({ target: [styleUses.projectId, styleUses.styleId], set: use });
        return { styleId, revision, changes: ops.length, parts, notes };
      } catch (error) {
        // Refused, because the project is no longer the one that was planned for.
        if (!(error instanceof AppError && [409, 422].includes(error.status))) throw error;
        if (attempt === 3) {
          throw new PermanentError("The project kept changing. Try again when you stop editing.");
        }
      }
    }
  }

  /** What the person changed by hand since the style was applied, as values the style could take. */
  async corrections(styleId: string, ownerId: string, projectId: string): Promise<StyleValues> {
    const { styles, projects, database } = this.needs;
    const [, project] = await Promise.all([
      styles.get(styleId, ownerId),
      projects.get(projectId, ownerId),
    ]);
    const [use] = await database.db
      .select()
      .from(styleUses)
      .where(
        and(
          eq(styleUses.styleId, styleId),
          eq(styleUses.projectId, projectId),
          eq(styleUses.ownerId, ownerId),
        ),
      );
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
    await this.withFiles([asset], signal, async (_, path) => {
      result = await analyse(path, {
        ...{ ffmpeg, signal, transcribe: words && (async () => words) },
        progress: (fraction) => progress(fraction, "Watching the video"),
      });
    });
    const measured = effective({ preset: null, chosen: {}, measured: result!.measures });
    return { styleId, assetId, ...distance(effective(style), measured) };
  }

  /** Hands over each asset's file, a few at a time, and deletes the copies afterwards. */
  private async withFiles(
    assets: Asset[],
    signal: AbortSignal,
    use: (asset: Asset, path: string) => Promise<void>,
  ) {
    const { config, storage } = this.needs;
    await mkdir(join(config.DATA_DIR, "work"), { recursive: true });
    const work = await mkdtemp(join(config.DATA_DIR, "work", "style-"));
    const waiting = [...assets];
    const next = async () => {
      for (let asset = waiting.shift(); asset; asset = waiting.shift()) {
        const key = asset.files.original ?? asset.files.proxy;
        if (!key) continue;
        const path = join(work, asset.id);
        await storage.getFile(key, path, signal);
        await use(asset, path);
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
