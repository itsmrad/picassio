import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TranscriptWord } from "@picassio/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Ai } from "../ai/ai.ts";
import { wasFree } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import type { SpendContext, Spending } from "../ai/spending.ts";
import type { Asset, Assets } from "../assets/service.ts";
import type { Database } from "../db/client.ts";
import { assets as assetTable, jobs as jobTable } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Generate } from "../generate/service.ts";
import { type Job, type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import { convert } from "../media/convert.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import type { Storage } from "../storage.ts";
import { elevenlabsListener } from "./elevenlabs.ts";
import { openRecording, type Recording } from "./pcm.ts";
import { SARVAM_LANGUAGES, sarvamListener } from "./sarvam.ts";
import type { Listener, Transcript } from "./types.ts";

const LISTENERS: Partial<Record<ProviderId, Listener>> = {
  elevenlabs: elevenlabsListener,
  sarvam: sarvamListener,
};
/** What a transcript job carries. */
interface TranscribeWork {
  assetId: string;
  language?: string;
  runId?: string;
  /** Chosen when it was asked for, so that it cannot move to another key while it waits. */
  provider: ProviderId;
  paidBy: "user" | "platform";
  /** Set just before the sound leaves, so from then on it may have to be paid for. */
  sent?: boolean;
}
const RATE = 16_000;
const LONGEST_MS = 3 * 3600_000;

export class Speech {
  private readonly deps: {
    ai: Ai;
    assets: Assets;
    database: Database;
    ffmpeg: Ffmpeg;
    generate: Generate;
    jobs: Jobs;
    spending: Spending;
    storage: Storage;
  };

  constructor(deps: Speech["deps"]) {
    this.deps = deps;
    deps.jobs.handle("asset.transcribe", (job) => this.runJob(job), {
      waits: true,
      perPerson: 4,
      stopped: (job) => this.jobStopped(job),
    });
  }

  /** Says a text aloud. Returns once the voice is made. For `id`, see `Generate.makeNow`. */
  async say(
    context: SpendContext,
    input: { text: string; voice?: string; model?: string; language?: string; name?: string },
    id?: string,
  ): Promise<{ asset: Asset; words: TranscriptWord[] }> {
    const { text, language, ...rest } = input;
    const request = { kind: "voice" as const, prompt: text, params: { language }, ...rest };
    const asset = await this.deps.generate.makeNow(context, request, id);
    return { asset, words: asset.transcript?.words ?? [] };
  }

  /**
   * Writes down what is said in an asset, with the time of every word. Asked again while that is
   * still going on, it answers with the same job, so that a double click is not paid for twice.
   */
  async transcribe(
    assetId: string,
    ownerId: string,
    options: { language?: string; runId?: string } = {},
  ): Promise<Job> {
    const { assets, database, jobs } = this.deps;
    const asset = await assets.get(assetId, ownerId);
    if (asset.status !== "ready") {
      throw new AppError(409, "not_ready", "Wait until the file is ready, then try again.");
    }
    if (!asset.hasAudio && asset.kind !== "audio") {
      throw new AppError(422, "silent", "This file has no sound.");
    }
    if ((asset.durationMs ?? 0) > LONGEST_MS) {
      throw new AppError(422, "too_long", "Transcripts can cover up to three hours.");
    }
    const { provider } = await this.chooseListener(ownerId, options.language);
    const { paidBy } = await this.deps.ai.keyFor(ownerId, provider);
    return database.db.transaction(async (tx) => {
      // Requests for one file wait for each other here.
      await tx.select().from(assetTable).where(eq(assetTable.id, assetId)).for("update");
      const [going] = await tx
        .select()
        .from(jobTable)
        .where(
          and(
            eq(jobTable.ownerId, ownerId),
            eq(jobTable.type, "asset.transcribe"),
            inArray(jobTable.status, ["queued", "running"]),
            eq(jobTable.cancelRequested, false),
            sql`${jobTable.payload}->>'assetId' = ${assetId}`,
            sql`${jobTable.payload}->>'language' is not distinct from ${options.language ?? null}`,
            sql`${jobTable.payload}->>'runId' is not distinct from ${options.runId ?? null}`,
          ),
        );
      if (going) return going;
      return jobs.enqueue(
        {
          type: "asset.transcribe",
          ownerId,
          projectId: asset.projectId,
          payload: { assetId, ...options, provider, paidBy },
          priority: 5,
          // Shown in the usage list once each, so a crash must not repeat it more than needed.
          maxAttempts: 2,
        },
        tx,
      );
    });
  }

  private async runJob({ job, signal, progress }: JobContext) {
    const payload = job.payload as unknown as TranscribeWork;
    const { assets, ffmpeg, storage } = this.deps;
    // An earlier try stopped while listening. Its answer is lost, but may have to be paid for.
    if (payload.sent) throw new PermanentError("The server stopped while listening. Try again.");
    const asset = await assets.get(payload.assetId, job.ownerId);
    const folder = await mkdtemp(join(tmpdir(), "picassio-listen-"));
    try {
      progress(0.05, "Reading the sound");
      const file = join(folder, "original");
      const key = assets.fileKey(asset, asset.files.proxy ? "proxy" : "original");
      await storage.getFile(key, file, signal);
      const plain = join(folder, "sound");
      const format = ["-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", plain];
      await convert(ffmpeg, ["-i", file, ...format], signal);
      const sound = await openRecording(plain, RATE);
      return await this.listen(job, asset, sound, progress);
    } catch (error) {
      if (error instanceof AppError) throw new PermanentError(error.message, { cause: error });
      throw error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  private async jobStopped(job: Job) {
    await this.deps.spending.closeJobs(job.id);
    // So that "try again" starts afresh.
    if ((job.payload as unknown as TranscribeWork).sent) await this.remember(job, false);
  }

  private async listen(job: Job, asset: Asset, sound: Recording, progress: JobContext["progress"]) {
    const work = job.payload as unknown as TranscribeWork;
    const { language, runId, provider } = work;
    const { ai, assets, spending } = this.deps;
    const { ownerId, id: jobId, workerId } = job;
    const changed = () =>
      new AppError(409, "key_changed", "The key for transcripts changed. Start it again.");
    const listener = LISTENERS[provider];
    // A job from before the provider was written down with it.
    if (!listener) throw changed();
    const { key, paidBy } = await ai.keyFor(ownerId, provider);
    if (paidBy !== work.paidBy) throw changed();
    const seconds = sound.samples / sound.rate;
    const units = { seconds };
    const costUsd = (listener.usdPerMinute * seconds) / 60;
    const reservation = await spending.reserve(
      { ownerId, projectId: asset.projectId, runId, purpose: "transcript", jobId, workerId },
      { provider, model: listener.model, paidBy, maxUsd: costUsd },
    );
    if (!(await this.remember(job, true))) {
      await reservation.release();
      throw new PermanentError("Another worker has taken over.");
    }
    progress(0.3, "Listening");
    let transcript: Transcript;
    try {
      await reservation.sent();
      transcript = await listener.listen(key, sound, { language });
    } catch (error) {
      if (wasFree(error)) {
        await reservation.release();
        await this.remember(job, false);
      }
      // Asking again could be paid for twice, so that is for the person to decide.
      if (error instanceof AppError) throw error;
      throw new PermanentError("The transcript did not arrive. Try again.", { cause: error });
    }
    await reservation.settle(costUsd, units);
    await assets.update(asset.id, { transcript });
    return { assetId: asset.id, language: transcript.language, words: transcript.words.length };
  }

  /**
   * Written down before the sound leaves, so that a later try knows about it. Says false, and writes
   * nothing, when this run has lost the job to a later one.
   */
  private async remember(job: Job, sent: boolean): Promise<boolean> {
    const held = and(
      eq(jobTable.id, job.id),
      eq(jobTable.workerId, job.workerId!),
      eq(jobTable.status, "running"),
    );
    const rows = await this.deps.database.db
      .update(jobTable)
      .set({ payload: { ...job.payload, sent } })
      .where(held)
      .returning();
    if (rows.length) job.payload = { ...job.payload, sent };
    return rows.length > 0;
  }

  /** ElevenLabs, except for Indian languages, which Sarvam knows better. */
  private async chooseListener(ownerId: string, language?: string) {
    const indian = language && language !== "en" && SARVAM_LANGUAGES.includes(language);
    const order: ProviderId[] = indian ? ["sarvam", "elevenlabs"] : ["elevenlabs", "sarvam"];
    for (const provider of order) {
      const wrong = provider === "sarvam" && language && !SARVAM_LANGUAGES.includes(language);
      if (!wrong && (await this.deps.ai.hasKey(ownerId, provider))) {
        return { provider };
      }
    }
    throw new AppError(
      422,
      "no_key",
      "Add a key for ElevenLabs or Sarvam in Settings to make transcripts.",
    );
  }
}
