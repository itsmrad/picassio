import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { setPriority } from "node:os";
import { basename, dirname, join } from "node:path";
import type { AssetRef, Clip, Op, ProjectDoc, SourcedClip, Track } from "@picassio/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { assets as assetTable } from "../db/schema.ts";
import { PermanentError } from "../jobs/queue.ts";
import { type Ffmpeg, FROM_ZERO, seconds } from "../media/ffmpeg.ts";
import { ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";

/** Raise this when the sound of a cleaned voice changes, so that stored ones are made again. */
const VERSION = 2;
const LOUDNESS_LUFS = -16;
const PART_MS = 120_000;
/** Heard before and after each part, so that the denoiser has settled where parts meet. */
const EXTRA_MS = 2000;
const PARTS_AT_ONCE = 3;

const LEVEL = [
  // Slowly brings quiet and loud speakers together, without raising pauses.
  "dynaudnorm=f=300:g=11:m=5:p=0.7:t=0.01",
  // Then evens out single words.
  "acompressor=threshold=-24dB:ratio=2:attack=10:release=250",
].join(",");
/** Works at four times the rate, because peaks can lie between two samples. */
const LIMIT = "aresample=192000,alimiter=limit=0.841:level=0:attack=5:release=50,aresample=48000";

interface Options {
  signal: AbortSignal;
  progress?: (fraction: number) => void;
}

/**
 * The same recording with noise and hum removed and speech at an even loudness, as a new asset of
 * the same length. A video keeps its picture exactly as it was. Made once per recording.
 */
export async function cleanVoice(
  services: Services,
  asset: Asset,
  options: Options,
): Promise<Asset> {
  const { assets } = services;
  const generation = { from: asset.id, how: `clean-voice-${VERSION}` };
  const clean =
    (await findMade(services, asset.ownerId, generation)) ??
    (await makeCleanCopy(services, asset, generation, options));
  // The words are the same, so nobody has to pay for them twice.
  if (!asset.transcript || clean.transcript) return clean;
  return assets.update(clean.id, { transcript: asset.transcript });
}

type Generation = { from: string; how: string };

async function findMade({ database }: Services, ownerId: string, generation: Generation) {
  const [made] = await database.db
    .select()
    .from(assetTable)
    .where(
      and(
        eq(assetTable.ownerId, ownerId),
        eq(assetTable.status, "ready"),
        isNull(assetTable.deletedAt),
        sql`${assetTable.generation} @> ${JSON.stringify(generation)}::jsonb`,
      ),
    )
    .limit(1);
  return made;
}

async function makeCleanCopy(
  services: Services,
  asset: Asset,
  generation: Generation,
  { signal, progress }: Options,
): Promise<Asset> {
  const { assets, storage, ffmpeg, config } = services;
  await mkdir(join(config.DATA_DIR, "work"), { recursive: true });
  const work = await mkdtemp(join(config.DATA_DIR, "work", "voice-"));
  try {
    const source = join(work, "source");
    await storage.getFile(assets.fileKey(asset, "original"), source, signal);
    const sound = join(work, "clean.flac");
    await cleanFile(services, source, asset.durationMs ?? 0, sound, {
      signal,
      progress: (part) => progress?.(part * CLEANING),
    });
    const { path, mime } =
      asset.kind === "video"
        ? await withSound(ffmpeg, source, sound, join(work, "copy"), signal)
        : { path: sound, mime: "audio/flac" };
    const { ownerId, projectId, kind, durationMs, attribution } = asset;
    const clean = await assets.create({
      ...{ ownerId, projectId, kind, mime, generation, attribution },
      name: `${asset.name} (clean voice)`.slice(-300),
      status: "processing",
      source: "edited",
      sizeBytes: (await stat(path)).size,
    });
    // Not queued: this job already holds a worker, and waiting for another could take forever.
    const job = { ownerId, payload: { assetId: clean.id, path } };
    try {
      await ingest(services, {
        job,
        signal,
        progress: (part) => progress?.(CLEANING + part * (1 - CLEANING)),
      });
    } catch (error) {
      await assets.remove(clean.id, ownerId);
      throw error;
    }
    // Files round their length differently. A clip that ends with the original must fit the copy.
    return assets.update(clean.id, { durationMs });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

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
) {
  const info = await ffmpeg.probe(video, { signal });
  const mime = info.mimes[0]!;
  const [format, ...codec] = COPY_AS[mime]!;
  const maps = ["-map", `0:${info.video!.index}`, "-map", "1:a", "-c:v", "copy", "-c:a", ...codec];
  await ffmpeg.run(["-i", video, "-i", sound, ...maps, "-f", format, to], { signal });
  return { path: to, mime };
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
  await evenOut(services.ffmpeg, quiet, to, signal);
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
  const denoiser = await models.path("denoiser");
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
        ["-map", `0:${audio.index}`, "-af", `${FROM_ZERO},highpass=f=80`, "-ac", "1"],
        ["-ar", "48000", "-c:a", "pcm_s16le", part],
      ),
      { signal },
    );
    // Taking away at most 30 dB harms the voice less than taking away everything.
    await runDenoiser(denoiser, ["-D", "-a", "30", "-o", cleaned, part], signal);
    await rm(part);
    progress?.(++done / count);
    return join(cleaned, basename(part));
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
    // The denoiser drops the last few milliseconds, so every part is filled up to its full length.
    const length = seconds(Math.min(partMs, Math.max(1, durationMs - starts[i]!)));
    return `[${i}]atrim=start=${seconds(skip)},asetpts=PTS-STARTPTS,apad=whole_dur=${length},atrim=end=${length}[p${i}]`;
  });
  const labels = parts.map((_, i) => `[p${i}]`).join("");
  await ffmpeg.run(
    parts
      .flatMap((part) => ["-i", part])
      .concat("-filter_complex", `${joined.join(";")};${labels}concat=n=${count}:v=0:a=1[out]`)
      .concat("-map", "[out]", to),
    { signal },
  );
}

/** Brings quiet and loud speakers together, at the loudness that suits speech in a video. */
export async function evenOut(ffmpeg: Ffmpeg, from: string, to: string, signal?: AbortSignal) {
  const toTarget = async (path: string) => {
    const { lufs } = await ffmpeg.loudness(path, { signal });
    if (lufs < -60) throw new PermanentError("No voice was found in this recording.");
    return `volume=${(LOUDNESS_LUFS - lufs).toFixed(2)}dB`;
  };
  const even = `${to}.even.flac`;
  // First as a whole, because a quiet recording would use up all the room for raising voices.
  const level = ["-af", `${await toTarget(from)},${LEVEL}`, "-ar", "48000", "-sample_fmt", "s32"];
  await ffmpeg.run(["-i", from, ...level, even], { signal });
  const finish = ["-af", `${await toTarget(even)},${LIMIT}`, "-sample_fmt", "s16"];
  await ffmpeg.run(["-i", even, ...finish, to], { signal });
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
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`The voice cleaner failed (${code}). ${log}`)),
    );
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
