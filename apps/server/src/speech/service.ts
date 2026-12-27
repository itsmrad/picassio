import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ai } from "../ai/ai.ts";
import type { ProviderError } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import type { SpendContext, Spending } from "../ai/spending.ts";
import type { Asset, Assets } from "../assets/service.ts";
import type { TranscriptWord } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import { ffmpeg } from "../ffmpeg.ts";
import type { Generate } from "../generate/service.ts";
import { type Job, type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import type { Storage } from "../storage.ts";
import { elevenlabsListener } from "./elevenlabs.ts";
import { fromBytes, lengthMs } from "./pcm.ts";
import { SARVAM_LANGUAGES, sarvamListener } from "./sarvam.ts";
import type { Listener } from "./types.ts";

const LISTENERS: Partial<Record<ProviderId, Listener>> = {
  elevenlabs: elevenlabsListener,
  sarvam: sarvamListener,
};
const RATE = 16_000;
const LONGEST_MS = 3 * 3600_000;

export class Speech {
  private readonly deps: {
    ai: Ai;
    assets: Assets;
    config: Config;
    generate: Generate;
    jobs: Jobs;
    spending: Spending;
    storage: Storage;
  };

  constructor(deps: Speech["deps"]) {
    this.deps = deps;
    deps.jobs.handle("asset.transcribe", (job) => this.runJob(job), { waits: true });
  }

  /** Says a text aloud. Returns once the voice is made, with the time of every word. */
  async say(
    context: SpendContext,
    input: { text: string; voice?: string; model?: string; language?: string; name?: string },
  ): Promise<{ asset: Asset; words: TranscriptWord[] }> {
    const { text, language, ...rest } = input;
    const request = { kind: "voice" as const, prompt: text, params: { language }, ...rest };
    const asset = await this.deps.generate.makeNow(context, request);
    return { asset, words: asset.transcript?.words ?? [] };
  }

  /** Writes down what is said in an asset, with the time of every word. */
  async transcribe(
    assetId: string,
    ownerId: string,
    options: { language?: string; runId?: string } = {},
  ): Promise<Job> {
    const { assets, jobs } = this.deps;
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
    await this.chooseListener(ownerId, options.language);
    return jobs.enqueue({
      type: "asset.transcribe",
      ownerId,
      projectId: asset.projectId,
      payload: { assetId, ...options },
      priority: 5,
      // Shown in the usage list once each, so a crash must not repeat it more than needed.
      maxAttempts: 2,
    });
  }

  private async runJob({ job, signal, progress }: JobContext) {
    const payload = job.payload as { assetId: string; language?: string; runId?: string };
    const { ai, assets, config, spending, storage } = this.deps;
    const asset = await assets.get(payload.assetId, job.ownerId);
    const folder = await mkdtemp(join(tmpdir(), "picassio-listen-"));
    try {
      progress(0.05, "Reading the sound");
      const file = join(folder, "original");
      await storage.getFile(
        assets.fileKey(asset, asset.files.proxy ? "proxy" : "original"),
        file,
        signal,
      );
      const format = ["-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"];
      const sound = fromBytes(
        await ffmpeg(config.FFMPEG_PATH, ["-i", file, ...format], { signal }),
        RATE,
      );

      const { provider, listener } = await this.chooseListener(job.ownerId, payload.language);
      const { key, paidBy } = await ai.keyFor(job.ownerId, provider);
      const minutes = lengthMs(sound) / 60_000;
      const costUsd = listener.usdPerMinute * minutes;
      const reservation = await spending.reserve(
        {
          ownerId: job.ownerId,
          projectId: asset.projectId,
          runId: payload.runId,
          purpose: "transcript",
        },
        { provider, model: listener.model, paidBy, maxUsd: costUsd },
      );
      progress(0.3, "Listening");
      try {
        await reservation.sent();
        const transcript = await listener.listen(key, sound, { language: payload.language });
        await reservation.settle(costUsd, { seconds: minutes * 60 });
        await assets.update(asset.id, { transcript });
        return { assetId: asset.id, language: transcript.language, words: transcript.words.length };
      } catch (error) {
        const free = error instanceof AppError && !(error as Partial<ProviderError>).maybeCharged;
        if (free) await reservation.release();
        else await reservation.settle(costUsd, { seconds: minutes * 60 });
        throw error;
      }
    } catch (error) {
      if (error instanceof AppError) throw new PermanentError(error.message, { cause: error });
      throw error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** ElevenLabs, except for Indian languages, which Sarvam knows better. */
  private async chooseListener(ownerId: string, language?: string) {
    const indian = language && language !== "en" && SARVAM_LANGUAGES.includes(language);
    const order: ProviderId[] = indian ? ["sarvam", "elevenlabs"] : ["elevenlabs", "sarvam"];
    for (const provider of order) {
      const wrong = provider === "sarvam" && language && !SARVAM_LANGUAGES.includes(language);
      if (!wrong && (await this.deps.ai.hasKey(ownerId, provider))) {
        return { provider, listener: LISTENERS[provider]! };
      }
    }
    throw new AppError(
      422,
      "no_key",
      "Add a key for ElevenLabs or Sarvam in Settings to make transcripts.",
    );
  }
}
