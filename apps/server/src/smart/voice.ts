import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { setPriority } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { AssetRef, Clip, Op, ProjectDoc, SourcedClip, Track } from "@picassio/core";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { type Db, lockOwner, type Tx } from "../db/client.ts";
import { assets as assetTable, jobs as jobTable } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import { type Ffmpeg, FfmpegError, FROM_ZERO, seconds } from "../media/ffmpeg.ts";
import { DISK_FULL, ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";

/** Raise this when the sound of a cleaned voice changes, so that stored ones are made again. */
const VERSION = 3;
const LOUDNESS_LUFS = -16;
/** How much of the noise to take away. More would also damage voices that talk at the same time. */
const NOISE_DB = 15;
/** The denoiser hears quiet speech as noise, so it gets the sound at about this level. */
const HEARD_DB = -25;
const PART_MS = 120_000;
/** Heard before and after each part, so that the denoiser has settled where parts meet. */
const EXTRA_MS = 2000;
const PARTS_AT_ONCE = 3;
/** A tenth of a second. The denoiser cannot read a file without sound. */
const SHORTEST_BYTES = 9600;

const LEVEL = [
  // Slowly brings quiet and loud speakers together, without raising pauses.
  "dynaudnorm=f=300:g=11:m=5:p=0.7:t=0.01",
  // Then evens out single words.
  "acompressor=threshold=-24dB:ratio=2:attack=10:release=250",
].join(",");
/** Works at four times the rate, because peaks can lie between two samples. */
const LIMIT =
  "aresample=192000,alimiter=limit=0.841:level=0:attack=5:release=50:latency=1,aresample=48000";

interface Options {
  signal: AbortSignal;
  progress?: (fraction: number) => void;
}

/** The work on one file. Edits that need the same file at the same time wait for the same job. */
export const CLEAN_FILE = "smart.cleanFile";
const HOW = `clean-voice-${VERSION}`;
const FILE_GONE = "The file was deleted.";
const FAILED = "We could not clean this voice. Please try again.";

/**
 * The same recording with noise and hum removed and speech at an even loudness, as a new asset of
 * the same length. A video keeps its picture exactly as it was. Made once per recording, in a job
 * of its own, so call this only from work that may wait.
 */
export async function cleanVoice(
  services: Services,
  asset: Asset,
  { signal, progress }: Options,
): Promise<Asset> {
  const { jobs } = services;
  while (true) {
    signal.throwIfAborted();
    const job = await jobFor(services, asset);
    if (!job) {
      const made = await findCopy(services, asset.ownerId, { from: asset.id, how: HOW });
      if (made) return withWords(services, made, asset);
      continue;
    }
    let now = job;
    while (!now.finishedAt) {
      try {
        await sleep(500, undefined, { signal });
      } catch (error) {
        // Another edit that waits for the same file starts it again.
        if (signal.reason !== "shutdown" && signal.reason !== "lost") {
          await jobs.cancel(job.id, asset.ownerId).catch(() => {});
        }
        throw error;
      }
      now = await jobs.get(job.id, asset.ownerId);
      progress?.(now.progress);
    }
    if (now.status === "failed") throw new PermanentError(now.error ?? "Cleaning failed.");
  }
}

/** The job that is making this copy, or a new one. Nothing if the copy is there already. */
function jobFor({ database, jobs }: Services, { id, ownerId, projectId }: Asset) {
  return database.db.transaction(async (tx) => {
    await lockOwner(tx, ownerId);
    const [running] = await tx
      .select()
      .from(jobTable)
      .where(
        and(
          eq(jobTable.ownerId, ownerId),
          eq(jobTable.type, CLEAN_FILE),
          inArray(jobTable.status, ["queued", "running"]),
          eq(jobTable.cancelRequested, false),
          sql`${jobTable.payload}->>'assetId' = ${id}`,
        ),
      )
      .limit(1);
    if (running) return running;
    if (await findCopy({ database: { db: tx } }, ownerId, { from: id, how: HOW })) return;
    return jobs.enqueue({ type: CLEAN_FILE, ownerId, projectId, payload: { assetId: id } }, tx);
  });
}

/** `job` is there only until the copy is finished. */
type Generation = { from: string; how: string; job?: string };

async function findCopy(
  { database }: { database: { db: Db | Tx } },
  ownerId: string,
  generation: Generation,
): Promise<Asset | undefined> {
  const [copy] = await database.db
    .select()
    .from(assetTable)
    .where(
      and(
        eq(assetTable.ownerId, ownerId),
        isNull(assetTable.deletedAt),
        sql`${assetTable.generation} = ${JSON.stringify(generation)}::jsonb`,
      ),
    )
    .limit(1);
  return copy;
}

/** The words are the same, so nobody has to pay for them twice. */
async function withWords({ assets }: Services, clean: Asset, { transcript }: Asset) {
  return transcript && !clean.transcript ? assets.update(clean.id, { transcript }) : clean;
}

/** Makes the cleaned copy of one file. */
export async function cleanFileJob(services: Services, { job, signal, progress }: JobContext) {
  const { assets, storage, ffmpeg, config } = services;
  const [asset] = await assets.getMany([job.payload.assetId as string], job.ownerId);
  if (!asset || asset.deletedAt) throw new PermanentError(FILE_GONE);
  const generation = { from: asset.id, how: HOW };
  const unfinished = { ...generation, job: job.id };
  await mkdir(join(config.DATA_DIR, "work"), { recursive: true });
  const work = await mkdtemp(join(config.DATA_DIR, "work", "voice-"));
  try {
    const { ownerId, projectId, kind, durationMs, attribution } = asset;
    let path = join(work, "copy");
    // An earlier run of this job may have stopped after storing the copy.
    let copy = await findCopy(services, ownerId, unfinished);
    if (!copy?.files.original) {
      // The copy is about as large. Better to know now than after all the work.
      if (!copy) await assets.checkRoom(ownerId, asset.sizeBytes);
      const source = join(work, "source");
      await storage.getFile(assets.fileKey(asset, "original"), source, signal);
      const sound = join(work, "clean.flac");
      await cleanFile(services, source, durationMs ?? 0, sound, {
        signal,
        progress: (part) => progress(part * CLEANING),
      });
      let mime = "audio/flac";
      if (kind === "video") {
        mime = await withSound(ffmpeg, source, sound, path, signal, limitFor(durationMs));
      } else path = sound;
      const sizeBytes = (await stat(path)).size;
      copy = copy
        ? await assets.update(copy.id, { mime, sizeBytes })
        : await assets.createIfItFits({
            ...{ ownerId, projectId, kind, mime, sizeBytes, attribution, generation: unfinished },
            name: `${asset.name} (clean voice)`.slice(-300),
            status: "processing",
            source: "edited",
          });
    }
    // Not queued: this job already holds a worker, and waiting for another could take forever.
    await ingest(services, {
      job: { ownerId, payload: { assetId: copy.id, path } },
      signal,
      progress: (part) => progress(CLEANING + part * (1 - CLEANING)),
    });
    // Files round their length differently. A clip that ends with the original must fit the copy.
    await assets.update(copy.id, { durationMs, generation });
    return { assetId: copy.id };
  } catch (error) {
    throw inPlainWords(error);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** People read what a job says when it fails, so no paths and no output of programs. */
function inPlainWords(error: unknown): unknown {
  // Such as no space left for this person. Trying again by itself would not help.
  if (error instanceof AppError) return new PermanentError(error.message);
  const { code } = error as NodeJS.ErrnoException;
  const failed = error instanceof FfmpegError ? error.reason : code;
  if (failed === "disk-full" || failed === "ENOSPC") return new Error(DISK_FULL);
  return failed ? new Error(FAILED, { cause: error }) : error;
}

/** Deletes a copy that will not be finished. */
export async function cleanFileStopped(services: Services, job: Job) {
  const from = job.payload.assetId as string;
  const copy = await findCopy(services, job.ownerId, { from, how: HOW, job: job.id });
  if (copy) await services.assets.erase(copy);
}

/** Whole recordings can take long on a busy machine. */
const limitFor = (durationMs: number | null) => 10 * 60_000 + (durationMs ?? 0);

/** Part of the work that is cleaning. The rest is making previews of the copy. */
const CLEANING = 0.6;

/** Every kind of video we accept, with a sound format that each of them can hold. */
const COPY_AS: Record<string, [format: string, ...sound: string[]]> = {
  "video/mp4": ["mp4", "aac", "-b:a", "256k"],
  "video/quicktime": ["mov", "aac", "-b:a", "256k"],
  "video/webm": ["webm", "libopus", "-b:a", "160k"],
  "video/x-matroska": ["matroska", "libopus", "-b:a", "160k"],
};

/** Copies a video without touching its picture, with `sound` in place of its own. */
export async function withSound(
  ffmpeg: Ffmpeg,
  video: string,
  sound: string,
  to: string,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<string> {
  const info = await ffmpeg.probe(video, { signal });
  const mime = info.mimes[0]!;
  const [format, ...codec] = COPY_AS[mime]!;
  const maps = ["-map", `0:${info.video!.index}`, "-map", "1:a", "-c:v", "copy", "-c:a", ...codec];
  await ffmpeg.run(["-i", video, "-i", sound, ...maps, "-f", format, to], { signal, timeoutMs });
  return mime;
}

/** Writes a cleaned copy of the sound in `source` to `to`, exactly `durationMs` long. */
export async function cleanFile(
  services: Pick<Services, "ffmpeg" | "models">,
  source: string,
  durationMs: number,
  to: string,
  { signal, progress }: Options,
) {
  const quiet = `${to}.quiet.flac`;
  await removeNoise(services, source, durationMs, quiet, {
    signal,
    progress: (part) => progress?.(part * 0.85),
  });
  await evenOut(services.ffmpeg, quiet, to, { signal, timeoutMs: limitFor(durationMs) });
  await rm(quiet);
}

/** Works on several parts at once. They are cut with some extra, so that no join can be heard. */
export async function removeNoise(
  { ffmpeg, models }: Pick<Services, "ffmpeg" | "models">,
  source: string,
  durationMs: number,
  to: string,
  { signal, progress, partMs = PART_MS }: Options & { partMs?: number },
) {
  const { audio } = await ffmpeg.probe(source, { signal });
  if (!audio) throw new PermanentError("This file has no sound to clean.");
  const denoiser = await models.path("denoiser", signal);
  const timeoutMs = limitFor(durationMs);
  const { filter, level } = await oneVoice(ffmpeg, source, audio.index, { signal, timeoutMs });
  const folder = dirname(to);
  const cleaned = join(folder, "cleaned");
  await mkdir(cleaned, { recursive: true });

  const count = Math.max(1, Math.ceil(durationMs / partMs));
  const starts = Array.from({ length: count }, (_, i) => i * partMs);
  let done = 0;
  const cleanPart = async (startMs: number, i: number) => {
    const part = join(folder, `${i}.wav`);
    const from = Math.max(0, startMs - EXTRA_MS);
    await ffmpeg.run(
      [
        "-ss",
        seconds(from),
        "-t",
        seconds(startMs - from + partMs + EXTRA_MS),
        "-i",
        source,
      ].concat(
        ["-map", `0:${audio.index}`, "-af", `${FROM_ZERO},${filter}`],
        ["-ar", "48000", "-c:a", "pcm_s16le", part],
      ),
      { signal },
    );
    const clean = join(cleaned, basename(part));
    if ((await stat(part)).size > SHORTEST_BYTES) {
      const limit = String(NOISE_DB);
      await runDenoiser(denoiser, ["-D", "-a", limit, "-o", cleaned, part], signal);
    } else {
      // The sound ended before this part. The rest of the silence is added when joining.
      const silence = ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=1"];
      await ffmpeg.run([...silence, "-c:a", "pcm_s16le", clean], { signal });
    }
    await rm(part);
    progress?.(++done / count);
    return clean;
  };
  const parts: string[] = new Array(count);
  const waiting = starts.entries();
  await Promise.all(
    Array.from({ length: PARTS_AT_ONCE }, async () => {
      for (const [i, startMs] of waiting) parts[i] = await cleanPart(startMs, i);
    }),
  );

  const joined = parts.map((_, i) => {
    const skip = i ? EXTRA_MS : 0;
    const end = seconds(skip + Math.min(partMs, Math.max(1, durationMs - starts[i]!)));
    // Filled up first: the sound may end early, and the denoiser drops the last few milliseconds.
    return `[${i}]apad=whole_dur=${end},atrim=${seconds(skip)}:${end},asetpts=PTS-STARTPTS[p${i}]`;
  });
  const labels = parts.map((_, i) => `[p${i}]`).join("");
  await ffmpeg.run(
    parts
      .flatMap((part) => ["-i", part])
      .concat("-filter_complex", `${joined.join(";")};${labels}concat=n=${count}:v=0:a=1[out]`)
      .concat("-map", "[out]", to),
    { signal, timeoutMs },
  );
  const [left] = await levels(ffmpeg, to, "0:a", "anull", { signal, timeoutMs });
  // Hiss and hum go down by the whole amount, even when there is only a little speech in them.
  if (left!.rms < level - NOISE_DB + 1) throw new PermanentError(NO_VOICE);
}

const NO_VOICE = "No voice was found in this recording.";
type Limits = { signal?: AbortSignal; timeoutMs: number };

/** How to get one channel in which the voice is loud enough for the denoiser to know it. */
async function oneVoice(ffmpeg: Ffmpeg, path: string, stream: number, limits: Limits) {
  const both = "highpass=f=80,aformat=channel_layouts=stereo";
  const three = `${both},pan=2.1|c0=0.5*c0+0.5*c1|c1=c0|c2=c1`;
  const [mix, left, right] = await levels(ffmpeg, path, `0:${stream}`, three, limits);
  // Two sides can cancel each other out when they are mixed, so then one of them is used.
  const side = left!.rms >= right!.rms ? left! : right!;
  const heard = mix!.rms < side.rms - 9 ? side : mix!;
  if (!(heard.rms > -90)) throw new PermanentError(NO_VOICE);
  const gain = Math.max(0, Math.min(HEARD_DB - heard.rms, -1 - heard.peak));
  const pan = heard === mix ? "0.5*c0+0.5*c1" : heard === left ? "c0" : "c1";
  return {
    filter: `${both},pan=mono|c0=${pan},volume=${gain.toFixed(2)}dB`,
    level: heard.rms + gain,
  };
}

/** Average and highest level in dB of each channel that `filter` makes. */
async function levels(
  ffmpeg: Ffmpeg,
  path: string,
  stream: string,
  filter: string,
  limits: Limits,
) {
  const measure = "astats=measure_perchannel=RMS_level+Peak_level:measure_overall=none";
  const { log } = await ffmpeg.run(
    ["-i", path, "-map", stream, "-af", `${filter},${measure}`, "-f", "null", "-"],
    limits,
  );
  return [...log.matchAll(/Peak level dB: (\S+)\s[\s\S]*?RMS level dB: (\S+)/g)].map(
    ([, peak, rms]) => ({ peak: Number(peak), rms: Number(rms) }),
  );
}

/** Brings quiet and loud speakers together, at the loudness that suits speech in a video. */
export async function evenOut(
  ffmpeg: Ffmpeg,
  from: string,
  to: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
) {
  const toTarget = async (path: string) => {
    const { lufs } = await ffmpeg.loudness(path, options);
    if (lufs < -60) throw new PermanentError(NO_VOICE);
    return `volume=${(LOUDNESS_LUFS - lufs).toFixed(2)}dB`;
  };
  const even = `${to}.even.flac`;
  // First as a whole, because a quiet recording would use up all the room for raising voices.
  const level = ["-af", `${await toTarget(from)},${LEVEL}`, "-ar", "48000", "-sample_fmt", "s32"];
  await ffmpeg.run(["-i", from, ...level, even], options);
  const finish = ["-af", `${await toTarget(even)},${LIMIT}`, "-sample_fmt", "s16"];
  await ffmpeg.run(["-i", even, ...finish, to], options);
  await rm(even);
}

function runDenoiser(program: string, args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      env: { PATH: process.env.PATH, RAYON_NUM_THREADS: "1" },
      stdio: ["ignore", "ignore", "pipe"],
      signal,
      killSignal: "SIGKILL",
      timeout: 15 * 60_000,
    });
    // Below the web server, which has to answer meanwhile.
    if (child.pid) setPriority(child.pid, 10);
    let log = "";
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      log = (log + text).slice(-2000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve();
      const full = log.includes("No space left on device");
      const cause = new Error(`The voice cleaner failed (${code}). ${log}`);
      reject(new Error(full ? DISK_FULL : FAILED, { cause }));
    });
  });
}

const hasOwnSound = (doc: ProjectDoc, clip: Clip, track: Track): clip is SourcedClip =>
  !track.locked &&
  !track.muted &&
  !("muted" in clip && clip.muted) &&
  (clip.type === "video" || (clip.type === "audio" && track.role === "voice")) &&
  !!doc.assets[clip.assetId]?.hasAudio;

/** Clips in which someone may be speaking. Muted ones are left alone. */
export function clipsToClean(doc: ProjectDoc, clipIds?: string[]): SourcedClip[] {
  return doc.tracks.flatMap((track) =>
    track.clips
      .filter((clip): clip is SourcedClip => hasOwnSound(doc, clip, track))
      .filter((clip) => !clipIds?.length || clipIds.includes(clip.id)),
  );
}

/**
 * Points clips at another copy of the same recording: the cleaned one, or the original again.
 * Cuts, moves, and speed stay as they are. `copies` holds what to use instead of each asset.
 */
export function useCopies(
  doc: ProjectDoc,
  clips: SourcedClip[],
  copies: Map<string, AssetRef>,
): Op[] {
  const using = clips.filter((clip) => copies.has(clip.assetId));
  const added = new Set(using.map((clip) => copies.get(clip.assetId)!));
  return [
    ...[...added]
      .filter((asset) => !doc.assets[asset.id])
      .map((asset): Op => ({ type: "asset.add", asset })),
    ...using.map(
      (clip): Op => ({
        type: "clip.update",
        clipId: clip.id,
        patch: { assetId: copies.get(clip.assetId)!.id },
      }),
    ),
  ];
}
