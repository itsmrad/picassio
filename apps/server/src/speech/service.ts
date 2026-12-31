import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PEAKS_PER_SECOND, type TranscriptWord } from "@picassio/core";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import type { Ai } from "../ai/ai.ts";
import { callProvider, cutShort, wasFree } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import type { SpendContext, Spending, SpendLimit } from "../ai/spending.ts";
import type { Asset, Assets } from "../assets/service.ts";
import type { Database } from "../db/client.ts";
import { assets as assetTable, jobs as jobTable } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import type { Generate } from "../generate/service.ts";
import { type Job, type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import { convert } from "../media/convert.ts";
import { type Ffmpeg, FROM_ZERO } from "../media/ffmpeg.ts";
import type { Storage } from "../storage.ts";
import { elevenlabsListener } from "./elevenlabs.ts";
import { openRecording, type Recording } from "./pcm.ts";
import { SARVAM_LANGUAGES, sarvamListener } from "./sarvam.ts";
import type { Listener, ListenOptions, Transcript } from "./types.ts";
import { VOICES } from "./voices.ts";
import { localWhisper } from "./whisper.ts";

const LISTENERS: Partial<Record<ProviderId, Listener>> = {
  elevenlabs: elevenlabsListener,
  sarvam: sarvamListener,
};
interface Wish {
  language?: string;
  /** Listen even though the words are known. */
  again?: boolean;
}
/** What a transcript job carries. */
interface TranscribeWork extends Wish, SpendLimit {
  assetId: string;
  /** Chosen when it was asked for, so that it cannot move to another key while it waits. */
  provider: ProviderId | null;
  paidBy: "user" | "platform" | null;
  /** Set just before the sound leaves, so from then on it may have to be paid for. */
  sent?: boolean;
}
const costOf = (listener: Listener, seconds: number) => (listener.usdPerMinute * seconds) / 60;
/** The words are known already, so nobody has to listen, or pay. */
const isWritten = ({ transcript }: Asset, { language, again }: Wish) =>
  !!transcript && !again && (!language || language === transcript.language);
const RATE = 16_000;
const LONGEST_MS = 3 * 3600_000;
/** What a finished transcript job answers. */
const wrote = (assetId: string, { language, words }: Transcript) => ({
  assetId,
  language,
  words: words.length,
});

/** Transcripts of a file that are waiting or being made, for anyone who can use the file. */
const underWay = (assetId: string) =>
  and(
    inArray(jobTable.type, ["asset.transcribe", "asset.transcribe.local"]),
    inArray(jobTable.status, ["queued", "running"]),
    eq(jobTable.cancelRequested, false),
    sql`${jobTable.payload}->>'assetId' = ${assetId}`,
  );

export class Speech {
  private readonly deps: {
    ai: Ai;
    assets: Assets;
    config: Config;
    database: Database;
    ffmpeg: Ffmpeg;
    generate: Generate;
    jobs: Jobs;
    spending: Spending;
    storage: Storage;
  };

  private readonly samples = new Map<string, Uint8Array<ArrayBuffer>>();
  private listening: Promise<unknown> = Promise.resolve();
  /** Used when there is no key for a provider. */
  local: Listener | null;

  constructor(deps: Speech["deps"]) {
    this.deps = deps;
    const { LOCAL_SPEECH, MODELS_DIR } = deps.config;
    this.local = LOCAL_SPEECH ? localWhisper(MODELS_DIR) : null;
    deps.jobs.handle("asset.transcribe", (job) => this.runJob(job), {
      waits: true,
      perPerson: 4,
      stopped: (job) => this.jobStopped(job),
    });
    // It uses four cores and over a gigabyte of memory.
    deps.jobs.handle("asset.transcribe.local", (job) => this.runJob(job), { alone: true });
  }

  /** Says a text aloud. Returns once the voice is made. For `id`, see `Generate.makeNow`. */
  async say(
    context: SpendContext,
    input: {
      text: string;
      voice?: string;
      model?: string;
      language?: string;
      name?: string;
      speed?: number;
    },
    id?: string,
    checked?: boolean,
  ): Promise<{ asset: Asset; words: TranscriptWord[] }> {
    const { text, language, speed, ...rest } = input;
    const request = { kind: "voice" as const, prompt: text, params: { language, speed }, ...rest };
    const asset = await this.deps.generate.makeNow(context, request, id, { checked });
    return { asset, words: asset.transcript?.words ?? [] };
  }

  /**
   * Writes down what is said in an asset, with the time of every word. Asked again while that is
   * still going on, it answers with the same job, so that a double click is not paid for twice.
   * Asked later, the job ends at once with the words that are there, unless it is to listen `again`.
   */
  async transcribe(
    assetId: string,
    ownerId: string,
    options: Wish & SpendLimit = {},
  ): Promise<Job> {
    const { assets, database, jobs } = this.deps;
    // The right comes first, so that nobody is asked for a language they may not choose.
    const projectId = await assets.placeToEdit(await assets.get(assetId, ownerId), ownerId);
    const { provider } = await this.checkSound(assetId, ownerId, options.language);
    const paidBy = provider && (await this.deps.ai.keyFor(ownerId, provider)).paidBy;
    return database.db.transaction(async (tx) => {
      // Requests for one file wait for each other here.
      await tx
        .select({ id: assetTable.id })
        .from(assetTable)
        .where(eq(assetTable.id, assetId))
        .for("no key update");
      const [onItsWay] = await tx.select().from(jobTable).where(underWay(assetId));
      // Asked for by somebody else, or in another project, it is not this request's to follow.
      if (onItsWay && (onItsWay.ownerId !== ownerId || onItsWay.projectId !== projectId)) {
        const text = "This is already being written down. Wait for it to finish.";
        throw new AppError(409, "already_running", text);
      }
      if (onItsWay) {
        const { language } = onItsWay.payload as { language?: string };
        if (!options.language || options.language === language) return onItsWay;
        throw new AppError(
          409,
          "already_running",
          "A transcript is being made. Stop it first to change the language.",
        );
      }
      return jobs.enqueue(
        {
          type: provider ? "asset.transcribe" : "asset.transcribe.local",
          ownerId,
          projectId,
          payload: { assetId, ...options, provider, paidBy },
          priority: 5,
          // Shown in the usage list once each, so a crash must not repeat it more than needed.
          maxAttempts: 2,
        },
        tx,
      );
    });
  }

  /**
   * Writes down what is said in a file that is not in anybody's library. Without a key for a
   * provider it listens here, and takes a language that nobody named for English.
   */
  async hear(
    context: SpendContext,
    path: string,
    { language, signal }: { language?: string; signal: AbortSignal },
  ): Promise<Transcript & { languageGuessed: boolean }> {
    const { provider } = await this.chooseListener(context.ownerId, language).catch((error) => {
      if (error instanceof AppError && error.code === "choose_language") return { provider: null };
      throw error;
    });
    return this.withSound(path, signal, async (sound) => {
      if (provider === null)
        return { ...(await this.listenHere(sound, { signal })), languageGuessed: !language };
      const listener = LISTENERS[provider]!;
      const { key, paidBy } = await this.deps.ai.keyFor(context.ownerId, provider);
      const seconds = sound.samples / sound.rate;
      const costUsd = costOf(listener, seconds);
      const call = { provider, model: listener.model, paidBy, maxUsd: costUsd };
      const reservation = await this.deps.spending.reserve(context, call);
      try {
        await reservation.sent();
        const transcript = await listener.listen(key, sound, { language, signal });
        await reservation.settle(costUsd, { seconds });
        return { ...transcript, languageGuessed: false };
      } catch (error) {
        await (wasFree(error) ? reservation.release() : reservation.close());
        throw error;
      }
    });
  }

  /** Writes down what is said, only with the free model on this machine, which knows English. */
  hearHere(path: string, signal: AbortSignal): Promise<Transcript> {
    return this.withSound(path, signal, (sound) => this.listenHere(sound, { signal }));
  }

  private async withSound<T>(
    path: string,
    signal: AbortSignal,
    work: (sound: Recording) => Promise<T>,
  ): Promise<T> {
    const folder = await mkdtemp(join(tmpdir(), "picassio-listen-"));
    try {
      const plain = join(folder, "sound");
      const format = ["-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", plain];
      await convert(this.deps.ffmpeg, ["-i", path, ...format], signal);
      return await work(await openRecording(plain, RATE));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** What `hear` would cost. Nothing when the words are heard here, or cannot be heard at all. */
  async hearingUsd(ownerId: string, durationMs: number, language?: string): Promise<number> {
    const { provider } = await this.chooseListener(ownerId, language).catch((error) => {
      if (error instanceof AppError) return { provider: null };
      throw error;
    });
    return provider ? costOf(LISTENERS[provider]!, durationMs / 1000) : 0;
  }

  /** The model here takes one recording at a time. */
  private listenHere(sound: Recording, options: ListenOptions): Promise<Transcript> {
    const turn = this.listening.then(() => {
      options.signal?.throwIfAborted();
      if (!this.local) throw new AppError(422, "no_key", "Add a key for ElevenLabs in Settings.");
      return this.local.listen("", sound, options);
    });
    this.listening = turn.catch(() => {});
    return turn;
  }

  /** What a transcript would cost, and about how long it takes. No provider: here, for free. */
  async estimate(assetId: string, ownerId: string, wish: Wish = {}) {
    const { asset, provider } = await this.checkSound(assetId, ownerId, wish.language);
    const listener = provider ? LISTENERS[provider]! : this.local!;
    if (isWritten(asset, wish)) return { provider, model: listener.model, usd: 0, seconds: 1 };
    // Only the sound is paid for, and it can end before the picture does. The waveform knows its length.
    const { peaks } = asset.files;
    const buckets = peaks && (await this.deps.storage.size(peaks));
    const long = buckets ? buckets / PEAKS_PER_SECOND : (asset.durationMs ?? 0) / 1000;
    const seconds = Math.ceil(5 + long * (provider ? 0.1 : 0.5));
    return { provider, model: listener.model, usd: costOf(listener, long), seconds };
  }

  /** A voice's own sample, so that it can be heard before anything is paid for. */
  async sample(ownerId: string, voiceId: string): Promise<Uint8Array<ArrayBuffer>> {
    const voice = VOICES.elevenlabs.find((v) => v.id === voiceId);
    if (!voice?.sample) throw notFound("Sample");
    const known = this.samples.get(voiceId);
    if (known) return known;
    const { key } = await this.deps.ai.keyFor(ownerId, "elevenlabs");
    const about = await callProvider(
      "elevenlabs",
      `https://api.elevenlabs.io/v1/voices/${voiceId}`,
      { headers: { "xi-api-key": key }, timeoutMs: 15_000 },
    );
    const { preview_url } = (await cutShort(about).json()) as { preview_url?: string };
    if (!preview_url) throw notFound("Sample");
    try {
      const sound = await fetch(preview_url, { signal: AbortSignal.timeout(15_000) });
      if (!sound.ok) throw new Error(`The sample answered ${sound.status}`);
      const bytes = new Uint8Array(await cutShort(sound).arrayBuffer());
      // Its address changes, so the sound is kept and not the address. All of them are about 1 MB.
      this.samples.set(voiceId, bytes);
      return bytes;
    } catch {
      throw new AppError(502, "unavailable", "The sample did not arrive. Try again.");
    }
  }

  /** Refuses what cannot be written down, and finds who would do it. */
  private async checkSound(assetId: string, ownerId: string, language?: string) {
    const asset = await this.deps.assets.get(assetId, ownerId);
    if (asset.status !== "ready") {
      throw new AppError(409, "not_ready", "Wait until the file is ready, then try again.");
    }
    if (!asset.hasAudio && asset.kind !== "audio") {
      throw new AppError(422, "silent", "This file has no sound.");
    }
    if ((asset.durationMs ?? 0) > LONGEST_MS) {
      throw new AppError(422, "too_long", "Transcripts can cover up to three hours.");
    }
    return { asset, ...(await this.chooseListener(ownerId, language)) };
  }

  private async runJob({ job, signal, progress }: JobContext) {
    const payload = job.payload as unknown as TranscribeWork;
    const { assets, ffmpeg, storage } = this.deps;
    const asset = await assets.get(payload.assetId, job.ownerId);
    // Looked at here and not when it was asked for, so that "try again" is not paid for either.
    if (isWritten(asset, payload)) {
      await assets.giveWordsToCopies(asset, asset.transcript!);
      return wrote(asset.id, asset.transcript!);
    }
    // An earlier try stopped while listening. Its answer is lost, but may have to be paid for.
    if (payload.sent) throw new PermanentError("The server stopped while listening. Try again.");
    const { db } = this.deps.database;
    const newer = and(
      underWay(payload.assetId),
      // The database keeps a finer time than `job` does, so by time alone the job would find itself.
      ne(jobTable.id, job.id),
      gt(jobTable.createdAt, job.createdAt),
    );
    // "Try again" on an old one, while a new one is being made: both would be paid for.
    if ((await db.select().from(jobTable).where(newer)).length) {
      throw new PermanentError("Another transcript of this file is being made.");
    }
    const folder = await mkdtemp(join(tmpdir(), "picassio-listen-"));
    try {
      progress(0.05, "Reading the sound");
      const file = join(folder, "original");
      const key = assets.fileKey(asset, asset.files.proxy ? "proxy" : "original");
      await storage.getFile(key, file, signal);
      const plain = join(folder, "sound");
      // Sound that starts after the picture would be written down too early.
      const mono = ["-vn", "-af", FROM_ZERO, "-ac", "1", "-ar", String(RATE)];
      await convert(ffmpeg, ["-i", file, ...mono, "-f", "s16le", plain], signal);
      const sound = await openRecording(plain, RATE);
      return await this.listen(job, asset, sound, { signal, progress });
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

  private async listen(
    job: Job,
    asset: Asset,
    sound: Recording,
    { signal, progress }: Pick<JobContext, "signal" | "progress">,
  ) {
    const work = job.payload as unknown as TranscribeWork;
    const { language, runId, runLimitUsd, budgetId, provider } = work;
    const { ai, assets, spending } = this.deps;
    const { ownerId, id: jobId, workerId } = job;
    const done = async (transcript: Transcript) => {
      // Stopped meanwhile, so another one may have taken its place. A server that shuts down still
      // keeps what was paid for.
      if (signal.reason !== "shutdown") signal.throwIfAborted();
      await assets.update(asset.id, { transcript });
      await assets.giveWordsToCopies(asset, transcript);
      return wrote(asset.id, transcript);
    };
    if (provider === null) {
      const say = (message: string, done = 0) => progress(done, message);
      // Free, so there is nothing to set aside or to count.
      return done(await this.listenHere(sound, { signal, say }));
    }
    const changed = () =>
      new AppError(409, "key_changed", "The key for transcripts changed. Start it again.");
    const listener = LISTENERS[provider];
    // A job from before the provider was written down with it.
    if (!listener) throw changed();
    const { key, paidBy } = await ai.keyFor(ownerId, provider);
    if (paidBy !== work.paidBy) throw changed();
    const seconds = sound.samples / sound.rate;
    const units = { seconds };
    const costUsd = costOf(listener, seconds);
    const reservation = await spending.reserve(
      {
        ...{ ownerId, projectId: job.projectId, purpose: "transcript" },
        ...{ runId, runLimitUsd, budgetId, jobId, workerId },
      },
      { provider, model: listener.model, paidBy, maxUsd: costUsd },
    );
    if (!(await this.remember(job, true))) {
      await reservation.release();
      throw new PermanentError("This was stopped, or another worker has taken over.");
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
    return done(transcript);
  }

  /**
   * Written down before the sound leaves, so that a later try knows about it. Says false, and writes
   * nothing, when this run has lost the job to a later one, or somebody has stopped it.
   */
  private async remember(job: Job, sent: boolean): Promise<boolean> {
    const held = and(
      eq(jobTable.id, job.id),
      eq(jobTable.workerId, job.workerId!),
      eq(jobTable.status, "running"),
      sent ? eq(jobTable.cancelRequested, false) : undefined,
    );
    const rows = await this.deps.database.db
      .update(jobTable)
      .set({ payload: { ...job.payload, sent } })
      .where(held)
      .returning();
    if (rows.length) job.payload = { ...job.payload, sent };
    return rows.length > 0;
  }

  /**
   * ElevenLabs, except for Indian languages, which Sarvam knows better. Without a key for either,
   * English is written down on this machine. It has to be chosen, because other languages would come
   * out as made-up English.
   */
  private async chooseListener(
    ownerId: string,
    language?: string,
  ): Promise<{ provider: ProviderId | null }> {
    const indian = language && language !== "en" && SARVAM_LANGUAGES.includes(language);
    const order: ProviderId[] = indian ? ["sarvam", "elevenlabs"] : ["elevenlabs", "sarvam"];
    for (const provider of order) {
      const wrong = provider === "sarvam" && language && !SARVAM_LANGUAGES.includes(language);
      if (!wrong && (await this.deps.ai.hasKey(ownerId, provider))) {
        return { provider };
      }
    }
    if (this.local && language === "en") return { provider: null };
    if (this.local && !language) {
      const message =
        "Free transcripts are only for English. If this is English, choose it and try again. For other languages, add a key for ElevenLabs or Sarvam in Settings.";
      throw new AppError(422, "choose_language", message);
    }
    const why = this.local ? "Free transcripts are only for English. " : "";
    const which = indian ? "Sarvam or ElevenLabs" : "ElevenLabs";
    const what = language ? "this language" : "transcripts";
    throw new AppError(422, "no_key", `${why}Add a key for ${which} in Settings for ${what}.`);
  }
}
