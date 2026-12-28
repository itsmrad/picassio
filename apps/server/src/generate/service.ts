import { createHmac, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { newId } from "@picassio/core";
import { and, eq, sql } from "drizzle-orm";
import { lockAsker } from "../access/asker.ts";
import { currentAsker } from "../access/current.ts";
import type { Ai } from "../ai/ai.ts";
import { ProviderError, wasFree } from "../ai/http.ts";
import { isMadeHere } from "../ai/providers.ts";
import { checkJob, type SpendContext, type Spending } from "../ai/spending.ts";
import { type Asset, type Assets, hashOf } from "../assets/service.ts";
import type { Database, Tx } from "../db/client.ts";
import { assets as assetTable } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, inQuotes } from "../errors.ts";
import type { Job, JobContext, Jobs } from "../jobs/queue.ts";
import { PermanentError } from "../jobs/queue.ts";
import { convert, isSeeThrough } from "../media/convert.ts";
import { type Ffmpeg, FfmpegError } from "../media/ffmpeg.ts";
import type { Projects } from "../projects/service.ts";
import { directedLines, wordsHeard } from "../speech/directions.ts";
import { elevenlabsVoice, isVerifiedOwnVoice } from "../speech/elevenlabs.ts";
import { voiceMaker } from "../speech/free-voice.ts";
import { addPauses } from "../speech/pauses.ts";
import { fromBytes, toWav } from "../speech/pcm.ts";
import { sarvamVoice } from "../speech/sarvam.ts";
import type { Voicer } from "../speech/types.ts";
import type { Storage } from "../storage.ts";
import { MEDIA_MODELS, type MediaModel } from "./catalog.ts";
import { elevenlabsMaker } from "./elevenlabs.ts";
import { falMaker, openFalFile, PATIENCE } from "./fal.ts";
import type { Made, Maker, Making, Reference } from "./maker.ts";
import { modalMaker } from "./modal.ts";
import { serverMaker } from "./on-server.ts";
import { tryFor } from "./once.ts";
import { findCheckers, priceOfCheck, refuseRealPeople, type StartsFrom } from "./people.ts";
import { googleMaker, openaiMaker } from "./pictures.ts";
import { recordRefusal, recordResult, recordSending } from "./records.ts";
import {
  type FinalRequest,
  fullPrompt,
  GenerateRequest,
  type GivenPicture,
  isFrame,
  keptPictures,
  type MediaKind,
} from "./request.ts";

type PricedModel = (typeof MEDIA_MODELS)[number];

/** Stored on the asset: what was asked for, and where the work stands. */
export interface Generation {
  request: FinalRequest;
  /** Its words were found to be fine as part of a longer text, see `checkScript`. */
  checked?: true;
  context: Omit<SpendContext, "ownerId" | "jobId" | "workerId">;
  costUsd: number;
  usageId: string;
  paidBy: "user" | "platform";
  /** Tells which key sent it, and nothing about the key. Only that key can ask for the result. */
  sentWith?: string;
  /** Set just before the request leaves, so from then on the provider may charge. */
  sent: Record<string, string> | null;
  /** The one job, or call to `makeNow`, that may work on this now. */
  tryId: string;
  /** Tells whether a request that comes with the same key is the same one. */
  asked?: string;
}

/** The id that a new asset must have, chosen by whoever asks, and what they asked for. */
export type Order = Pick<Generation, "asked"> & { id: string };

/** fal keeps files for a day. Leave an hour to fetch them. */
const TICKET_LASTS_MS = 23 * 3600_000;

const MAKERS: Partial<Record<string, Maker>> = {
  fal: falMaker,
  modal: modalMaker,
  elevenlabs: elevenlabsMaker,
  openai: openaiMaker,
  google: googleMaker,
};
const VOICERS: Partial<Record<string, Voicer>> = {
  elevenlabs: elevenlabsVoice,
  sarvam: sarvamVoice,
};

export class Generate {
  private readonly makers: Partial<Record<string, Maker>>;
  private readonly deps: {
    ai: Ai;
    assets: Assets;
    config: Config;
    database: Database;
    ffmpeg: Ffmpeg;
    jobs: Jobs;
    projects: Projects;
    spending: Spending;
    storage: Storage;
  };

  constructor(deps: Generate["deps"]) {
    this.deps = deps;
    this.makers = {
      ...MAKERS,
      server: serverMaker(deps.config),
      "server-voice": voiceMaker(join(deps.config.MODELS_DIR, "voice"), deps.ffmpeg),
    };
    for (const type of ["generate.server", "generate.server-voice"]) {
      deps.jobs.handle(type, (job) => this.runJob(job), {
        inLine: true,
        perPerson: 4,
        stopped: (job) => this.jobStopped(job),
      });
    }
    deps.jobs.handle("generate", (job) => this.runJob(job), {
      waits: true,
      // Half of those that wait at once. Videos take minutes, and other people's files wait here too.
      perPerson: 8,
      stopped: (job) => this.jobStopped(job),
    });
  }

  /** Everything that can be made, with its limits and price. */
  models(kind?: MediaKind): MediaModel[] {
    return this.offered(kind).map(({ cost, mostCost, realCost, ...model }) => model);
  }

  private offered(kind?: MediaKind) {
    const { keys } = this.deps.ai;
    return MEDIA_MODELS.filter(
      (m) => (!kind || m.kind === kind) && (!isMadeHere(m.provider) || keys.shared(m.provider)),
    );
  }

  /** The most a request would cost with its check, and how long it usually takes. */
  async estimate(input: GenerateRequest, ownerId?: string) {
    const { mostUsd, ...estimate } = await this.estimateMost(input, ownerId);
    return estimate;
  }

  /** The same, with what is set aside until the real price is known. */
  async estimateMost(input: GenerateRequest, ownerId?: string) {
    const { model, usd, mostUsd, seconds, check } = await this.price(input, ownerId);
    return { model, usd: usd + check.mostUsd, mostUsd: mostUsd + check.mostUsd, seconds };
  }

  /** The same, with the price of the check by itself. */
  async price(input: GenerateRequest, ownerId?: string) {
    const { model, request } = await this.check(input, ownerId);
    await this.checkVoice(model, request, ownerId);
    const from = ownerId ? await this.startsFrom(request, ownerId) : undefined;
    const words = { ...request, from };
    const check = await this.priceOfCheck(words, ownerId).catch(async (error) => {
      const lacking = ownerId && model.kind === "voice" && (await this.lacking(ownerId, model));
      throw lacking ? new AppError(422, "no_key", lacking) : error;
    });
    const { usd, mostUsd } = await this.costs(model, request, ownerId);
    return { model: model.id, usd, mostUsd, seconds: model.seconds, check };
  }

  /** What reading a request for real people costs. */
  priceOfCheck(request: Parameters<typeof priceOfCheck>[1], ownerId?: string) {
    return priceOfCheck(this.deps.ai, request, ownerId);
  }

  /** Everything that this person lacks for a voice that says a text, in words for them. Null: nothing. */
  async whyNoVoice(ownerId: string, text: string): Promise<string | null> {
    // The start shows which letters it is written in.
    const request = GenerateRequest.parse({ kind: "voice", prompt: text.slice(0, 2000) || "a" });
    const { model } = await this.check(request, ownerId);
    return this.lacking(ownerId, model);
  }

  /** Said together, so that nobody adds one key only to hear of the next. */
  private async lacking(ownerId: string, model: MediaModel): Promise<string | null> {
    const { ai } = this.deps;
    const needed = [ai.keyFor(ownerId, model.provider), findCheckers(ai, ownerId)];
    const reasons = (await Promise.allSettled(needed)).flatMap((found) => {
      if (found.status === "fulfilled") return [];
      if (found.reason instanceof AppError) return [found.reason.message];
      throw found.reason;
    });
    return reasons.join(" ") || null;
  }

  /** What a request costs, and the most it can cost, with the shapes of the pictures that are there. */
  private async costs(model: PricedModel, request: FinalRequest, ownerId?: string) {
    const ids = keptPictures(request).map((r) => r.assetId);
    const found = ownerId ? await this.deps.assets.getMany(ids, ownerId, { words: false }) : [];
    const shapes = new Map<string, number>();
    for (const { id, width, height } of found) {
      if (width && height) shapes.set(id, Math.max(width, height) / Math.min(width, height));
    }
    const usd = model.cost(request, shapes);
    return { usd, mostUsd: model.mostCost?.(request, shapes) ?? usd };
  }

  /**
   * Refuses a script in which the narrator speaks as a real person. Its parts can then be spoken as
   * `checked`: read alone, a quote does not say whose words it is.
   */
  async checkScript(
    context: SpendContext,
    voice: Pick<GenerateRequest, "model" | "voice">,
    prompt: string,
  ) {
    const { ai, database } = this.deps;
    const { ownerId } = context;
    // A whole script may be longer than one voice call, so only the choice of the voice is checked.
    const { request } = await this.check({ ...voice, kind: "voice", prompt: "a" }, ownerId);
    const script = { ...request, prompt };
    const check = refuseRealPeople(ai, context, script);
    await recordRefusal(database.db, ownerId, script, check);
  }

  /**
   * Starts making something. The asset is "processing" until its file has arrived. `checked` says
   * that its words have passed `checkScript`.
   */
  async start(
    context: SpendContext,
    input: GenerateRequest,
    order?: Order,
    checked = false,
  ): Promise<Asset> {
    // It has a job of its own, and goes on when the one that asked for it has ended.
    return this.prepare({ ...context, jobId: undefined }, input, true, order, checked);
  }

  /**
   * Like `start`, but waits for the provider. For quick things that the caller needs at once.
   * A caller that may be stopped chooses the `id` and writes it down first, and then finds with
   * `pickUp` what became of it. Under that id, nothing is sent twice. `signal` ends only what is made
   * on this server: anything else may be paid for once it is on its way.
   */
  async makeNow(
    context: SpendContext,
    input: GenerateRequest,
    id?: string,
    { checked = false, signal }: { checked?: boolean; signal?: AbortSignal } = {},
  ): Promise<Asset> {
    return this.finish(
      await this.prepare(context, input, false, id ? { id } : undefined, checked),
      !!id,
      signal,
    );
  }

  private async finish(asset: Asset, keepPaid: boolean, stop?: AbortSignal): Promise<Asset> {
    const isHere = isMadeHere(findModel(generationOf(asset).request.model).provider);
    const signal = (isHere && stop) || new AbortController().signal;
    try {
      return await this.make(asset, signal, () => {});
    } catch (error) {
      const { tryId, sent } = generationOf(asset);
      const message = error instanceof AppError ? error.message : "This could not be made.";
      const failed = await this.fail(asset, tryId, message);
      // It may have been charged, so only the person can order it again.
      if (keepPaid && sent) throw new PermanentError(message, { cause: error });
      if (failed) await this.deps.assets.remove(asset.id, asset.ownerId);
      throw error;
    }
  }

  /**
   * What became of `makeNow` with this id, when whoever called it is gone. Waits for one that is on
   * its way. Null when it can be ordered: nothing was sent, or it failed and `again` says that the
   * person has asked for it since.
   */
  async pickUp(
    id: string,
    ownerId: string,
    { again, signal }: { again: boolean; signal: AbortSignal },
  ): Promise<Asset | null> {
    for (let mayRepeat = again; ; mayRepeat = false) {
      const [asset] = await this.deps.assets.getMany([id], ownerId);
      if (!asset || asset.deletedAt) return null;
      const arrived = asset.status === "ready" || !!asset.sizeBytes;
      const { sent, tryId, request } = generationOf(asset);
      if (asset.status === "failed") {
        if (!mayRepeat) return asset;
        const found = !arrived && (await this.lookAgain(asset));
        if (!found) await this.deps.assets.remove(id, ownerId);
        return found || null;
      }
      if (arrived) return asset;
      if (!sent) {
        if (!(await this.stopBeforeSending(asset))) continue;
        await this.deps.assets.remove(id, ownerId);
        return null;
      }
      // A little longer than the longest wait for a provider that cannot be asked.
      const sentAt = sent.at ? Date.parse(sent.at) : 0;
      const latest = sentAt + (request.kind === "voice" ? 330_000 : 630_000);
      if (sent.status || Date.now() > latest) {
        await this.fail(asset, tryId, "The server stopped while making this. Try again.");
        const [failed] = await this.deps.assets.getMany([id], ownerId);
        return (failed && (await this.lookAgain(failed))) ?? failed ?? null;
      }
      await sleep(500, undefined, { signal });
    }
  }

  /** Asks the provider about a request that it has already taken. Null when it cannot be asked. */
  private async lookAgain(asset: Asset): Promise<Asset | null> {
    const claimed = await this.claim(asset, newId("tsk"), false, false);
    return claimed && this.finish(claimed, true);
  }

  /** Takes the asset from a maker that has not sent anything. False when it was sent after all. */
  private async stopBeforeSending(asset: Asset): Promise<boolean> {
    const { tryId, usageId } = generationOf(asset);
    const rows = await this.deps.database.db
      .update(assetTable)
      .set({ status: "failed", generation: { ...asset.generation, tryId: newId("tsk") } })
      .where(
        and(
          eq(assetTable.id, asset.id),
          sql`${assetTable.generation}->>'tryId' = ${tryId}`,
          sql`${assetTable.generation}->>'sent' is null`,
        ),
      )
      .returning();
    if (rows.length) await this.deps.spending.resume(usageId).close();
    return rows.length > 0;
  }

  /** Tries again to make an asset that failed. With the same key, only once. */
  async retry(assetId: string, ownerId: string, key?: string): Promise<Asset> {
    const { assets } = this.deps;
    const tryId = key === undefined ? newId("tsk") : tryFor(assetId, ownerId, key);
    const isThisTry = (asset: Asset) => asset.generation?.tryId === tryId;
    const asset = await assets.get(assetId, ownerId);
    // It is paid for by whoever's file it is.
    if (asset.ownerId !== ownerId) {
      const text =
        "Only the person who started this can try it again. Make another version instead.";
      throw new AppError(403, "not_yours", text);
    }
    if (isThisTry(asset)) return asset;
    const again = await this.claim(asset, tryId, true);
    if (again) return again;
    // The same request may have been a moment faster.
    const now = await assets.get(assetId, ownerId);
    if (isThisTry(now)) return now;
    throw new AppError(409, "not_failed", "Only something that failed can be tried again.");
  }

  /** Puts a failed asset back to work for one new try. Null if someone else was first. */
  private async claim(
    asset: Asset,
    tryId: string,
    enqueue: boolean,
    mayPay = true,
  ): Promise<Asset | null> {
    const { ai, database, spending } = this.deps;
    const { ownerId } = asset;
    if (asset.status !== "failed") return null;
    const old = generationOf(asset);
    const { provider } = findModel(old.request.model);
    const { key } = await ai.keyFor(ownerId, provider);
    const { sent } = old;
    // fal may have finished it after all: look there again before paying for another.
    const reuse =
      !!sent?.status &&
      this.markOf(key) === old.sentWith &&
      Date.now() - Date.parse(sent.at!) < TICKET_LASTS_MS;
    if (!reuse && !mayPay) return null;
    let generation: Generation = { ...old, tryId };
    if (!reuse) {
      // Where it is now. The project it was made in may be gone, or belong to somebody else.
      const projectId = asset.projectId ?? undefined;
      // Checked again, because a voice or a picture may not be theirs to use any more.
      const { request } = await this.check({ ...old.request, projectId }, ownerId);
      // The person asks for it now, so it is not held to the budget of the message or run before.
      const { purpose } = old.context;
      const paid = await this.setAside(
        { ownerId, projectId, purpose },
        request,
        tryId,
        old.checked,
      );
      generation = { ...paid, context: { ...old.context, projectId }, asked: old.asked };
    }
    let claimed: Asset | null = null;
    try {
      claimed = await database.db.transaction(async (tx) => {
        const [mine] = await tx
          .update(assetTable)
          .set({ status: "processing", sizeBytes: 0, generation: { ...generation } })
          .where(and(eq(assetTable.id, asset.id), eq(assetTable.status, "failed")))
          .returning();
        if (!mine) return null;
        if (enqueue) await this.enqueue(mine, tx);
        // Tells the browsers.
        return this.deps.assets.update(mine.id, { error: null }, tx);
      });
      return claimed;
    } finally {
      if (!claimed && !reuse) await spending.resume(generation.usageId).release();
    }
  }

  /** Makes another version of an asset, with the same settings except for `changes`. */
  async vary(
    assetId: string,
    ownerId: string,
    changes: Partial<GenerateRequest>,
    order?: Order,
  ): Promise<Asset> {
    const asset = await this.deps.assets.get(assetId, ownerId);
    const { request } = generationOf(asset);
    // Not where it was made: that project may be gone, or belong to somebody else.
    const place =
      asset.ownerId === ownerId
        ? asset.projectId
        : await this.deps.assets.placeToEdit(asset, ownerId);
    const projectId = place ?? undefined;
    const { seed, ...params } = request.params;
    const next = { ...request, projectId, ...changes, params: { ...params, ...changes.params } };
    // The stored shape can come from the picture that was there before.
    const from = shapeFrom(next);
    if (from && from !== shapeFrom(request)) next.aspect = changes.aspect;
    return this.start(
      // A new wish of the person, so it is not held to the budget of the run that came first.
      { ownerId, projectId, purpose: request.kind },
      next,
      order,
    );
  }

  private async prepare(
    context: SpendContext,
    input: GenerateRequest,
    enqueue: boolean,
    order?: Order,
    checked = false,
  ): Promise<Asset> {
    const { ownerId } = context;
    const projectId = input.projectId ?? context.projectId ?? undefined;
    const canvas =
      projectId && (await this.deps.projects.get(projectId, ownerId, "edit")).doc.canvas;
    const { request, model } = await this.check({ ...input, projectId }, ownerId);
    if (canvas && model.aspects && !input.aspect && !shapeFrom(request)) {
      request.aspect = nearestAspect(model.aspects, canvas.width / canvas.height);
    }
    return this.reserve({ ...context, projectId }, request, enqueue, order, checked);
  }

  /** Checks the voice and the words of one try, and sets its money aside. */
  private async setAside(
    context: SpendContext,
    request: FinalRequest,
    tryId: string,
    checked = false,
  ): Promise<Generation> {
    const { ai, assets, config, database, spending } = this.deps;
    const { ownerId, jobId, workerId, ...rest } = context;
    // The size is not known yet. Refused only when nothing fits, because a paid file is always kept.
    await assets.checkRoom(ownerId, 1);
    const model = findModel(request.model);
    const lacking = model.kind === "voice" && !checked && (await this.lacking(ownerId, model));
    if (lacking) throw new AppError(422, "no_key", lacking);
    const { paidBy } = await ai.keyFor(ownerId, model.provider);
    // The check costs money too, so whoever holds a request open is asked for here already.
    const asker = currentAsker();
    if (asker) await database.db.transaction((tx) => lockAsker(tx, asker));
    const check = async () => {
      await this.checkVoice(model, request, ownerId);
      if (checked) return;
      const from = await this.startsFrom(request, ownerId);
      await refuseRealPeople(ai, context, { ...request, from });
    };
    await recordRefusal(database.db, ownerId, request, check());
    const { usd: costUsd, mostUsd } = await this.costs(model, request, ownerId);
    const { id: usageId } = await spending.reserve(context, {
      provider: model.provider,
      model: nameOf(model),
      paidBy,
      maxUsd: mostUsd,
      mostPerDay:
        model.provider === "server"
          ? config.LOCAL_PICTURES_A_DAY
          : model.provider === "server-voice"
            ? config.LOCAL_VOICES_A_DAY
            : undefined,
    });
    const about = { request, ...(checked && { checked }), context: rest };
    return { ...about, costUsd, usageId, paidBy, sent: null, tryId };
  }

  /** The money, the asset, and its job: all of them, or none. */
  private async reserve(
    context: SpendContext,
    request: FinalRequest,
    enqueue: boolean,
    { id, asked }: Order = { id: newId("ast") },
    checked = false,
  ) {
    const { assets, database, spending } = this.deps;
    const generation = {
      ...(await this.setAside(context, request, newId("tsk"), checked)),
      asked,
    };
    try {
      return await database.db.transaction(async (tx) => {
        // Again, in the step that makes the asset. Whoever takes over after a stop looks for it, and
        // orders another when it is not there yet.
        if (context.jobId) await checkJob(tx, context.jobId, context.workerId);
        const asset = await assets.create(
          {
            id,
            ownerId: context.ownerId,
            projectId: context.projectId,
            kind: request.kind === "image" || request.kind === "video" ? request.kind : "audio",
            name: request.name ?? shorten(titleOf(request)),
            status: "processing",
            source: "generated",
            mime: "application/octet-stream",
            generation: { ...generation },
          },
          tx,
        );
        if (enqueue) await this.enqueue(asset, tx);
        return asset;
      });
    } catch (error) {
      await spending.resume(generation.usageId).release();
      throw error;
    }
  }

  private markOf(key: string): string {
    const { ENCRYPTION_KEY } = this.deps.config;
    return createHmac("sha256", ENCRYPTION_KEY).update(key).digest("hex").slice(0, 16);
  }

  private enqueue(asset: Asset, tx: Tx) {
    const { provider } = findModel(generationOf(asset).request.model);
    return this.deps.jobs.enqueue(
      {
        type: isMadeHere(provider) ? `generate.${provider}` : "generate",
        ownerId: asset.ownerId,
        projectId: asset.projectId,
        payload: { assetId: asset.id, tryId: generationOf(asset).tryId },
        priority: 5,
      },
      tx,
    );
  }

  private async runJob({ job, signal, progress }: JobContext) {
    const { assetId, tryId } = job.payload as { assetId: string; tryId: string };
    let asset: Asset | null = await this.deps.assets.get(assetId, job.ownerId);
    // They left the project and came back. The file is its owner's now, and so would be the bill.
    if (asset.ownerId !== job.ownerId) throw new PermanentError("This file has a new owner.");
    // The server stopped right after this try had failed.
    if (asset.status === "failed" && job.attempts > 1) {
      throw new PermanentError(asset.error ?? "This failed. Try again.");
    }
    // The person pressed retry on the job itself.
    if (asset.status === "failed") asset = await this.claim(asset, tryId, false);
    // Another try has taken over, or this one had already finished.
    if (!asset || !this.isMaking(asset, tryId)) return { assetId };
    try {
      await this.make(asset, signal, progress);
      return { assetId };
    } catch (error) {
      // Waiting and repeating has already been done where it is safe.
      if (error instanceof AppError) throw new PermanentError(error.message, { cause: error });
      throw error;
    }
  }

  private async make(
    asset: Asset,
    signal: AbortSignal,
    progress: JobContext["progress"],
  ): Promise<Asset> {
    const { ai, assets, database, spending } = this.deps;
    const generation = generationOf(asset);
    const { request } = generation;
    const model = findModel(request.model);
    const { key, paidBy } = await ai.keyFor(asset.ownerId, model.provider);
    if (paidBy !== generation.paidBy) {
      throw new AppError(409, "key_changed", "The key for this model changed. Try again.");
    }
    if (!generation.sent) {
      generation.sentWith = this.markOf(key);
      // Again, because it can have waited in the queue since it was asked for.
      const check = this.checkVoice(model, request, asset.ownerId);
      await recordRefusal(database.db, asset.ownerId, request, check);
    }
    const { usageId } = generation;
    const reservation = spending.resume(usageId);
    const save = async (sent: Generation["sent"]) => {
      if (sent && !generation.sent) await reservation.sent();
      if (!sent) {
        await reservation.release();
        // Counted after an earlier try, when nobody knew. Now it is known to be free.
        await reservation.settle(0, unitsOf(request));
      }
      generation.sent = sent;
      const sameTry = sql`${assetTable.generation}->>'tryId' = ${generation.tryId}`;
      const rows = await database.db
        .update(assetTable)
        .set({ generation: { ...generation } })
        .where(and(eq(assetTable.id, asset.id), sameTry))
        .returning();
      if (!rows.length) throw new Error("Another try has taken over.");
      if (sent?.id) await recordResult(database.db, usageId, { requestId: sent.id });
    };

    const path = assets.uploadPath(asset.id);
    // A file of its own, because an earlier try may still be writing.
    const own = `${path}.${randomUUID()}`;
    const folder = await mkdtemp(join(tmpdir(), "picassio-make-"));
    try {
      const sending = { ...request, prompt: fullPrompt(request) };
      const making = {
        key,
        request: sending,
        seconds: model.seconds,
        // Asked for once, right before the request is sent.
        references: async () => {
          const { id: assetId, ownerId } = asset;
          const given = await this.localReferences(request, model, ownerId, folder, signal);
          const givenSha256 = given.map((file) => file.sha256);
          const about = { id: usageId, ownerId, assetId, givenSha256 };
          await recordSending(database.db, sending, about);
          return given;
        },
        sent: generation.sent,
        save,
        signal,
        progress,
      };
      const settle = (usd?: number) => reservation.settle(usd, unitsOf(request));
      const made = await runMaker(making, model, this.makers[model.provider]).catch(
        async (error) => {
          // Without having sent it, this may be a worker that lost the job, and another has sent it.
          if (wasFree(error)) {
            if (generation.sent) await save(null);
          }
          // Paid for, but looking at the same refused result again would not help.
          else if (error instanceof ProviderError) {
            const { reason, costUsd } = error;
            if (reason === "refused" || costUsd !== undefined) {
              await settle(costUsd);
              await save({});
            }
          }
          const reason = error instanceof AppError ? error.message : "It was stopped.";
          await recordResult(database.db, usageId, { outcome: "failed", reason });
          throw error;
        },
      );
      await settle(made.costUsd);
      if (model.kind === "voice")
        Object.assign(made, await this.withPauses(made, request, folder, signal));
      if (signal.reason === "cancelled") signal.throwIfAborted();
      // From here on it is paid for, so no error may lose the request that leads to the file.
      progress(0.92, "Saving");
      await mkdir(dirname(path), { recursive: true });
      const mime = await this.saveFile(made.source, own, signal);
      const { size: sizeBytes } = await stat(own);
      const { transcript, requestId } = made;
      const madeSha256 = await hashOf(createReadStream(own));
      // Together, or a file could be there that nobody ever reads.
      return await database.db.transaction(async (tx) => {
        // Nobody can take over from here on, or both would hand in a file.
        if (!(await this.holdTry(tx, asset.id, generation.tryId)))
          throw new Error("Another try has taken over.");
        await rename(own, path);
        const file = { mime: mime ?? made.mime, sizeBytes, ...(transcript && { transcript }) };
        await assets.update(asset.id, file, tx);
        await recordResult(tx, usageId, { outcome: "made", reason: null, madeSha256, requestId });
        return assets.ingest(asset, path, tx);
      });
    } finally {
      await rm(own, { force: true });
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** The voice with the silence that its text asks for. It is paid for, so a fault here never loses it. */
  private async withPauses(
    { source, transcript }: Made,
    { prompt }: FinalRequest,
    folder: string,
    signal: AbortSignal,
  ): Promise<Partial<Made>> {
    const lines = directedLines(prompt);
    if (!(source instanceof Uint8Array) || !transcript || !lines.some((line) => line.pause)) {
      return {};
    }
    const { ffmpeg } = this.deps;
    try {
      const path = join(folder, "voice");
      await writeFile(path, source);
      const { audio } = await ffmpeg.probe(path, { signal });
      const rate = audio!.sampleRate;
      const args = ["-i", path, "-map", "0:a:0", "-ac", "1", "-f", "s16le", "pipe:1"];
      const { stdout } = await ffmpeg.run(args, { signal });
      const { sound, words } = addPauses(fromBytes(stdout, rate), transcript.words, lines);
      return { source: toWav(sound), mime: "audio/wav", transcript: { ...transcript, words } };
    } catch (error) {
      if (!(error instanceof FfmpegError)) throw error;
      return {};
    }
  }

  private async saveFile(
    source: Uint8Array | { url: string; mime?: string },
    path: string,
    signal: AbortSignal,
  ) {
    if (source instanceof Uint8Array) {
      await writeFile(path, source);
      return undefined;
    }
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.download(source, path, signal);
      } catch (error) {
        signal.throwIfAborted();
        // Otherwise the job comes back for it later, and so does "try again".
        if (error instanceof AppError || attempt === 4) throw error;
        await sleep(PATIENCE.firstWaitMs * 2 ** (attempt - 1), undefined, { signal });
      }
    }
  }

  private async download(
    source: { url: string; mime?: string },
    path: string,
    signal: AbortSignal,
  ): Promise<string> {
    const { body, mime } = await openFalFile(source, signal);
    let room = this.deps.config.MAX_UPLOAD_BYTES;
    await pipeline(
      Readable.fromWeb(body),
      new Transform({
        transform(chunk: Buffer, _, done) {
          room -= chunk.length;
          done(room < 0 ? new AppError(413, "too_large", "The file is too large.") : null, chunk);
        },
      }),
      createWriteStream(path),
    );
    return mime;
  }

  private async jobStopped(job: Job) {
    const { assetId, tryId } = job.payload as { assetId: string; tryId: string };
    const asset = await this.deps.assets.forCleanUp(assetId);
    const error = job.status === "cancelled" ? "Cancelled." : job.error;
    if (asset) await this.fail(asset, tryId, error);
  }

  /** Marks the asset as failed, and gives the money back unless the provider may have charged. */
  private async fail({ id }: Asset, tryId: string, error: string | null) {
    const { assets, database, spending } = this.deps;
    const asset = await assets.forCleanUp(id);
    if (!asset || !this.isMaking(asset, tryId)) return false;
    await spending.resume(generationOf(asset).usageId).close();
    return database.db.transaction(async (tx) => {
      // Its file may have arrived in the meantime.
      if (!(await this.holdTry(tx, id, tryId))) return false;
      await assets.update(id, { status: "failed", error }, tx);
      return true;
    });
  }

  /** Whether this try still works on the asset, and has not handed in its file. */
  private isMaking(asset: Asset, tryId: string) {
    return asset.status === "processing" && !asset.sizeBytes && generationOf(asset).tryId === tryId;
  }

  /** The same, and it stays so until the transaction ends. */
  private async holdTry(tx: Tx, id: string, tryId: string) {
    const [asset] = await tx.select().from(assetTable).where(eq(assetTable.id, id)).for("update");
    return !!asset && this.isMaking(asset, tryId);
  }

  // Checking a request -------------------------------------------------------------------------

  /** Chooses the model, fills in what was left out, and refuses what the model cannot do. */
  private async check(input: GenerateRequest, ownerId?: string) {
    const ids = input.referenceAssetIds ?? [];
    const given = ownerId ? await this.references(ids, ownerId) : [];
    const [video, secondVideo] = given.filter((asset) => asset.kind === "video");
    if (secondVideo) refuse("Only one clip can be changed at a time.");
    const images = ids.length - (video ? 1 : 0);
    const model = input.model
      ? findModel(input.model, input.kind)
      : await this.chooseModel(input, images, !!video, ownerId);
    const { label, references = {}, durationMs: length } = model;
    const params = { ...input.params };
    const request: FinalRequest = { ...input, model: model.id, referenceAssetIds: ids, params };

    if (fullPrompt(request).length > model.maxPrompt) {
      refuse(`${label} takes up to ${model.maxPrompt.toLocaleString("en")} characters.`);
    }
    if (model.kind === "voice" && !directedLines(input.prompt).length) {
      refuse("There are no words to say.");
    }
    const problem = problemWithRoles(model, input);
    if (problem) refuse(problem);
    if (!speaks(model, input)) {
      refuse(`${label} speak English only. Choose another voice service for this language.`);
    }
    const roles = input.references ?? [];
    const cast = ownerId
      ? await this.references(
          roles.map((r) => r.assetId),
          ownerId,
        )
      : [];
    const clip = cast.find((asset) => asset.kind === "video");
    if (clip) refuse(`${inQuotes(clip.name)} is a clip. Give a picture.`);
    const sound = ownerId ? await this.voiceTrack(params.soundAssetId, ownerId) : undefined;
    if (references.video && !video && ownerId) refuse(`${label} needs a video to change.`);
    if (video && !references.video) refuse(`${label} cannot start from a video.`);
    const { min, max } = references.image ?? { min: 0, max: 0 };
    if (images < min || images > max) {
      refuse(max ? `${label} takes up to ${max} pictures.` : `${label} does not take pictures.`);
    }
    if (params.endFrameAssetId) {
      if (!model.endFrame) refuse(`${label} cannot end on a given picture.`);
      if (!images) refuse("Add a picture to start from as well as the one to end on.");
      const [end] = ownerId ? await this.references([params.endFrameAssetId], ownerId) : [];
      if (end?.kind === "video") refuse(`"${end.name}" is a clip. End on a picture.`);
    }
    if (params.lyrics && !model.lyrics) refuse(`${label} cannot sing given words.`);

    request.resolution = choose(label, "size", input.resolution, model.resolutions);
    // A picture to start from already has a shape, so only a wish for another one counts.
    const shape = choose(label, "shape", input.aspect, model.aspects);
    request.aspect = shapeFrom(request) ? input.aspect && shape : shape;
    // Next to other files, some models must be told the shape of the first frame.
    const first = cast[roles.findIndex((r) => r.role === "firstFrame")] ?? (sound && given[0]);
    if (first?.width && first.height && model.aspects) {
      request.aspect ??= nearestAspect(model.aspects, first.width / first.height);
    }
    request.durationMs = length && fitLength(label, length, input, video, sound);
    request.voice = model.voices && (input.voice ?? model.voices[0]!.id);
    return { model, request };
  }

  /** Allows the voices we list, and with a person's own key their own voice. */
  private async checkVoice(model: MediaModel, { voice }: FinalRequest, ownerId?: string) {
    if (!model.voices || !voice || model.voices.some((v) => v.id === voice)) return;
    const mayHaveOwn = model.provider === "elevenlabs" && ownerId;
    const found = mayHaveOwn ? await this.deps.ai.keyFor(ownerId, model.provider) : null;
    if (found?.paidBy !== "user") {
      const message = `${model.label} has no voice called ${voice}.`;
      throw new AppError(422, "voice_not_listed", message);
    }
    if (await isVerifiedOwnVoice(found.key, voice)) return;
    const message =
      "This voice cannot be used. Choose one from the list, or a professional clone of your own voice that ElevenLabs has verified.";
    throw new AppError(422, "voice_not_verified", message);
  }

  /**
   * Only a voice that was made here: its words were checked for real people, and nobody can give
   * the voice of somebody else this way.
   */
  private async voiceTrack(id: string | undefined, ownerId: string): Promise<Asset | undefined> {
    if (!id) return undefined;
    const [asset] = await this.deps.assets.getMany([id], ownerId);
    if (!asset) throw new AppError(404, "not_found", `There is no asset ${id}.`);
    const { request } = (asset.generation ?? {}) as Partial<Generation>;
    if (asset.source !== "generated" || request?.kind !== "voice") {
      refuse(`${inQuotes(asset.name)} is not a voice that was made here. Make one with Voice.`);
    }
    if (asset.status !== "ready") refuse(`${inQuotes(asset.name)} is not ready yet.`);
    return asset;
  }

  /** Everything that is said about the files of a request, for the check for real people. */
  private async startsFrom(request: FinalRequest, ownerId: string): Promise<StartsFrom> {
    const { params, referenceAssetIds, references = [] } = request;
    const { endFrameAssetId, soundAssetId } = params;
    const given: (Partial<GivenPicture> & { assetId: string })[] = [
      ...referenceAssetIds.map((assetId) => ({ assetId })),
      ...(endFrameAssetId ? [{ assetId: endFrameAssetId }] : []),
      ...references,
    ];
    if (!given.length && !soundAssetId) return {};
    const ids = [...given.map((g) => g.assetId), ...(soundAssetId ? [soundAssetId] : [])];
    const found = new Map(
      (await this.deps.assets.getMany(ids, ownerId)).map((asset) => [asset.id, asset]),
    );
    // Long ones were read whole when the file was made.
    const madeFrom = (id: string) => {
      const { request: made } = (found.get(id)?.generation ?? {}) as Partial<Generation>;
      if (!made) return undefined;
      const names = made.references?.flatMap((r) => r.name ?? []) ?? [];
      return [...names, made.prompt].join("\n").slice(0, 2000);
    };
    const pictures = given.map(({ assetId, role, name }) => ({
      ...{ role, name, file: found.get(assetId)?.name ?? "" },
      madeFrom: madeFrom(assetId),
    }));
    return {
      ...(pictures.length && { pictures }),
      ...(soundAssetId && {
        sound: madeFrom(soundAssetId),
        ...(given.every(({ role }) => role === "place" || role === "style") && {
          soundFromScript: (found.get(soundAssetId)?.generation as Partial<Generation>)?.checked,
        }),
      }),
    };
  }

  private async references(ids: string[], ownerId: string): Promise<Asset[]> {
    const found = await this.deps.assets.getMany(ids, ownerId);
    return ids.map((id) => {
      const asset = found.find((a) => a.id === id);
      if (!asset) throw new AppError(404, "not_found", `There is no asset ${id}.`);
      if (asset.status !== "ready") refuse(`${inQuotes(asset.name)} is not ready yet.`);
      if (asset.kind === "audio") refuse(`${inQuotes(asset.name)} is not a picture or a video.`);
      return asset;
    });
  }

  private async chooseModel(
    input: GenerateRequest,
    images: number,
    video: boolean,
    ownerId?: string,
  ) {
    const fitting = this.offered(input.kind).filter((m) => {
      const { min, max } = m.references?.image ?? { min: 0, max: 0 };
      const fits = !!m.references?.video === video && images >= min && images <= max;
      return !m.old && fits && !problemWithRoles(m, input) && speaks(m, input);
    });
    if (!fitting.length) {
      // One that takes this many pictures says what else is wrong, or the one that takes the most.
      const most = (m: MediaModel) => m.references?.roles ?? 0;
      const kept = keptPictures(input).length;
      const able = MEDIA_MODELS.filter((m) => m.kind === input.kind && !m.old);
      const nearest =
        able.find((m) => most(m) >= kept) ?? able.reduce((a, b) => (most(b) > most(a) ? b : a));
      refuse(problemWithRoles(nearest, input) ?? "No model can start from these files together.");
    }
    if (!ownerId) return fitting[0]!;
    for (const model of fitting) {
      if (await this.deps.ai.hasKey(ownerId, model.provider)) return model;
    }
    return fitting[0]!;
  }

  /** Copies of the references in a format and size that every model accepts, and what they were. */
  private async localReferences(
    request: FinalRequest,
    model: MediaModel,
    ownerId: string,
    folder: string,
    signal: AbortSignal,
  ): Promise<(Reference & { sha256: string })[]> {
    const { startMs = 0 } = request.params;
    const files = filesOf(request, model);
    const given = await this.references(
      files.map((file) => file.assetId),
      ownerId,
    );
    const made: (Reference & { sha256: string })[] = [];
    const sound = await this.voiceTrack(request.params.soundAssetId, ownerId);
    if (sound) {
      const { storage, assets, ffmpeg } = this.deps;
      const original = join(folder, "voice-original");
      await storage.getFile(assets.fileKey(sound, "original"), original, signal);
      const path = join(folder, "voice.mp3");
      // As long as the clip, with silence at the end: very short sounds are refused.
      const length = ["-af", "apad", "-t", String(request.durationMs! / 1000)];
      await convert(ffmpeg, ["-i", original, "-vn", ...length, "-b:a", "192k", path], signal);
      const sha256 = await hashOf(createReadStream(original));
      made.push({ role: "sound", path, mime: "audio/mpeg", sha256 });
    }
    for (const [index, asset] of given.entries()) {
      const original = join(folder, `${index}-original`);
      const { storage, assets, ffmpeg } = this.deps;
      await storage.getFile(assets.fileKey(asset, "original"), original, signal);
      const sha256 = await hashOf(createReadStream(original));
      if (asset.kind === "video") {
        const path = join(folder, `${index}.mp4`);
        const at = ["-ss", String(startMs / 1000), "-t", String(request.durationMs! / 1000)];
        const size =
          "scale=w='if(lt(iw,ih),clip(iw,720,1080),-2)':h='if(lt(iw,ih),-2,clip(ih,720,1080))'";
        const format = ["-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac"];
        await convert(ffmpeg, [...at, "-i", original, "-vf", size, ...format, path], signal);
        made.push({ role: "video", path, mime: "video/mp4", sha256 });
      } else {
        // Without see-through parts, a JPEG is many times smaller.
        const seeThrough = await isSeeThrough(ffmpeg, original, asset.mime, signal);
        const path = join(folder, `${index}.${seeThrough ? "png" : "jpg"}`);
        const share = "min(1,sqrt(2097152/(iw*ih)))";
        const size = `scale=w='trunc(iw*${share})':h='trunc(ih*${share})'`;
        const still = ["-frames:v", "1", "-q:v", "2", "-update", "1", path];
        await convert(ffmpeg, ["-i", original, "-vf", size, ...still], signal);
        const { role } = files[index]!;
        made.push({ role, path, mime: seeThrough ? "image/png" : "image/jpeg", sha256 });
      }
    }
    return made;
  }
}

/** Which picture is what for a maker, in the order in which `fullPrompt` counts them. */
function filesOf(
  request: FinalRequest,
  model: MediaModel,
): { assetId: string; role: Exclude<Reference["role"], "sound"> }[] {
  const { references = [], referenceAssetIds, params } = request;
  const { endFrameAssetId } = params;
  // Without a role, a picture opens a new video. Next to a clip that is changed, it shows how.
  const plain = model.kind === "video" && !model.references?.video ? "firstFrame" : "image";
  return [
    ...referenceAssetIds.map((assetId) => ({ assetId, role: plain }) as const),
    ...(endFrameAssetId ? [{ assetId: endFrameAssetId, role: "endFrame" } as const] : []),
    ...keptPictures(request).map(({ assetId }) => ({ assetId, role: "image" }) as const),
    ...references.filter(isFrame).map(({ assetId, role }) => {
      const as: "firstFrame" | "endFrame" = role === "firstFrame" ? "firstFrame" : "endFrame";
      return { assetId, role: as };
    }),
  ];
}

/** The picture that decides the shape of what is made, if there is one. */
const shapeFrom = ({ referenceAssetIds, references = [] }: FinalRequest) =>
  referenceAssetIds[0] ??
  references.find((r) => r.role === "base" || r.role === "firstFrame")?.assetId ??
  references.find((r) => r.role === "lastFrame")?.assetId;

/** Why a model cannot take pictures with these roles, or this sound. */
function problemWithRoles(
  { label, kind, endFrame, ownSound, references = {} }: MediaModel,
  { params = {}, referenceAssetIds = [], references: given = [] }: GenerateRequest,
): string | undefined {
  const count = (role: GivenPicture["role"]) => given.filter((r) => r.role === role).length;
  const frames = given.filter(isFrame).length;
  const kept = given.length - frames;
  if (given.length && (referenceAssetIds.length || params.endFrameAssetId)) {
    return "Give every picture a role, or none of them.";
  }
  if (count("firstFrame") > 1 || count("lastFrame") > 1 || count("base") > 1) {
    return "There can be one first frame, one last frame, and one picture to change.";
  }
  if (frames && kind !== "video") return "Only a video has a first and a last frame.";
  if (count("base") && kind !== "image")
    return "Only a picture can be changed. Give a video a firstFrame.";
  if (kept > (references.roles ?? 0)) {
    return references.roles
      ? `${label} can keep up to ${references.roles} pictures the same.`
      : `${label} cannot keep to pictures of characters, places, or styles.`;
  }
  if (count("firstFrame") && (references.video || !references.image)) {
    return `${label} cannot start from a picture.`;
  }
  if (count("lastFrame") && !endFrame) return `${label} cannot end on a given picture.`;
  if (count("lastFrame") && given.length === 1) {
    return "Add a picture to start from as well as the one to end on.";
  }
  if (frames && kept && references.rolesWithoutFrames) {
    return `${label} takes a first and a last frame, or characters, places, and styles, but not both.`;
  }
  if (params.soundAssetId && !ownSound) return `${label} cannot use a finished voice.`;
  if (params.soundAssetId && params.sound === false) return "Leave the sound on to hear the voice.";
  return undefined;
}

/** Their makers have something to do or to wait for first, and save `sent` right before they send. */
const MARKS_ITSELF: MediaModel["provider"][] = ["fal", "modal"];

/** Whether a voice model can read the language of a text. Only its letters and `language` tell. */
const speaks = ({ languages }: MediaModel, { prompt, params = {} }: GenerateRequest) => {
  if (!languages) return true;
  const asked = params.language?.split("-")[0];
  const otherLetters = /[^\P{L}\p{Script=Latin}]/u.test(prompt);
  return (!asked || languages.includes(asked)) && !(otherLetters && `${languages}` === "en");
};

async function runMaker(making: Making, model: MediaModel, maker?: Maker): Promise<Made> {
  // It is free, so there is nothing to remember: after a stop it is simply made again.
  if (isMadeHere(model.provider)) return maker!.make(making);
  // Sent, but with no address to ask about it, so a second try could pay twice.
  if (making.sent && !making.sent.status) {
    const message = "The server stopped while making this. Try again.";
    throw new ProviderError("unavailable", message, true);
  }
  if (!making.sent && !MARKS_ITSELF.includes(model.provider)) {
    // Made ready first, so that a picture we cannot read is not taken for one that was sent.
    const ready = await making.references();
    making.references = async () => ready;
    await making.save({ at: new Date().toISOString() });
  }
  if (model.kind !== "voice") return maker!.make(making);

  const { key, request } = making;
  const { bytes, mime, requestId, ...transcript } = await VOICERS[model.provider]!.speak(key, {
    text: request.prompt,
    voice: request.voice!,
    model: nameOf(model),
    language: request.params.language,
    speed: request.params.speed,
    before: request.params.before,
    after: request.params.after,
  });
  return { mime, source: bytes, transcript, requestId };
}

function refuse(message: string): never {
  throw new AppError(422, "not_possible", message);
}

function findModel(id: string, kind?: MediaKind): PricedModel {
  const model = MEDIA_MODELS.find((m) => m.id === id);
  if (!model)
    throw new AppError(
      422,
      "unknown_model",
      `There is no model called ${id}. It may have been shut down. Choose another from the list.`,
    );
  if (kind && model.kind !== kind) refuse(`${model.label} does not make this kind of thing.`);
  return model;
}

function generationOf(asset: Asset): Generation {
  if (!asset.generation) {
    throw new AppError(409, "not_generated", "This was not made here, so it cannot be repeated.");
  }
  return asset.generation as unknown as Generation;
}

function choose(label: string, what: string, wanted?: string, allowed?: string[]) {
  if (!allowed) return undefined;
  if (!wanted) return allowed[0];
  if (allowed.includes(wanted)) return wanted;
  return refuse(`${label} has no ${what} ${wanted}. Choose one of: ${allowed.join(", ")}.`);
}

/** Sounds that are shorter are refused, so the clip cannot be shorter either. */
const SHORTEST_WITH_SOUND_MS = 2000;

function fitLength(
  label: string,
  { min, max, default: usual, whole }: NonNullable<MediaModel["durationMs"]>,
  { durationMs, params }: GenerateRequest,
  video?: Asset,
  sound?: Asset,
): number {
  const left = video ? (video.durationMs ?? 0) - (params?.startMs ?? 0) : undefined;
  const spoken = sound?.durationMs ?? 0;
  const least = sound || params?.soundAssetId ? Math.max(min, SHORTEST_WITH_SOUND_MS) : min;
  const fitting = sound ? Math.max(least, spoken) : usual;
  const wanted = durationMs ?? (left === undefined ? fitting : Math.min(left, max));
  if (left !== undefined && wanted > left) refuse(`Only ${left / 1000} s of video is left there.`);
  const length = whole ? Math[video ? "floor" : "ceil"](wanted / 1000) * 1000 : wanted;
  if (length < least || length > max) {
    const what = sound ? " with a voice" : "";
    refuse(`${label} makes ${least / 1000} to ${max / 1000} seconds at a time${what}.`);
  }
  if (spoken > length) refuse(`The voice is ${spoken / 1000} s long. Make the clip as long.`);
  return length;
}

const nameOf = (model: MediaModel) => model.id.slice(model.provider.length + 1);

/** The one of these shapes that is closest to a width divided by a height. */
export const nearestAspect = (aspects: string[], wanted: number) => {
  const distance = (aspect: string) => {
    const [w, h] = aspect.split(":").map(Number) as [number, number];
    return Math.abs(Math.log(w / h / wanted));
  };
  return aspects.toSorted((a, b) => distance(a) - distance(b))[0]!;
};

/** What it was made from, in words that a person may read. */
const titleOf = ({ kind, prompt }: FinalRequest) =>
  kind === "voice" ? wordsHeard(prompt).join(" ") : prompt;

const shorten = (text: string) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);

const unitsOf = ({ kind, prompt, durationMs }: FinalRequest): Record<string, number> =>
  kind === "voice"
    ? { characters: prompt.length }
    : durationMs
      ? { seconds: durationMs / 1000 }
      : { count: 1 };
