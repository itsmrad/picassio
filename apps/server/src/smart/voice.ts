import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { setPriority } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  type AssetRef,
  applyOps,
  type Clip,
  clipEnd,
  isFree,
  newId,
  type Op,
  type ProjectDoc,
  type SourcedClip,
  type Track,
} from "@picassio/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { assets as assetTable } from "../db/schema.ts";
import { PermanentError } from "../jobs/queue.ts";
import { type Ffmpeg, FROM_ZERO, seconds } from "../media/ffmpeg.ts";
import { ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";

/** Raise this when the sound of a cleaned voice changes, so that stored ones are made again. */
const VERSION = 1;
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
 * the same length. Made once per recording.
 */
export async function cleanVoice(
  services: Services,
  asset: Asset,
  options: Options,
): Promise<Asset> {
  const { assets, database, storage, config } = services;
  const generation = { from: asset.id, how: `clean-voice-${VERSION}` };
  const [made] = await database.db
    .select()
    .from(assetTable)
    .where(
      and(
        eq(assetTable.ownerId, asset.ownerId),
        eq(assetTable.status, "ready"),
        isNull(assetTable.deletedAt),
        sql`${assetTable.generation} @> ${JSON.stringify(generation)}::jsonb`,
      ),
    )
    .limit(1);
  if (made) return made;

  await mkdir(join(config.DATA_DIR, "work"), { recursive: true });
  const work = await mkdtemp(join(config.DATA_DIR, "work", "voice-"));
  try {
    const source = join(work, "source");
    await storage.getFile(assets.fileKey(asset, "original"), source, options.signal);
    const file = join(work, "clean.flac");
    await cleanFile(services, source, asset.durationMs ?? 0, file, options);
    const clean = await assets.create({
      ownerId: asset.ownerId,
      projectId: asset.projectId,
      kind: "audio",
      name: `${asset.name} (clean voice)`.slice(-300),
      status: "processing",
      source: "edited",
      mime: "audio/flac",
      sizeBytes: (await stat(file)).size,
      generation,
    });
    // Not queued: this job already holds a worker, and waiting for another could take forever.
    const job = { ownerId: asset.ownerId, payload: { assetId: clean.id, path: file } };
    try {
      await ingest(services, { job, signal: options.signal, progress: () => {} });
    } catch (error) {
      await assets.remove(clean.id, asset.ownerId);
      throw error;
    }
    return assets.get(clean.id, asset.ownerId);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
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

/** Plays the cleaned sound instead of the original. A video keeps its own sound, muted. */
export function cleanVoiceOps(
  doc: ProjectDoc,
  clips: SourcedClip[],
  cleaned: Map<string, AssetRef>,
): Op[] {
  const ops: Op[] = [];
  let now = doc;
  const add = (...more: Op[]) => {
    ops.push(...more);
    now = applyOps(now, more);
  };
  for (const clip of clips) {
    const clean = cleaned.get(clip.assetId);
    if (!clean) continue;
    if (!now.assets[clean.id]) add({ type: "asset.add", asset: clean });
    let id = clip.id;
    if (clip.type === "video") {
      id = newId("clip");
      let track = now.tracks.find(
        (t) =>
          t.role === "voice" && !t.muted && !t.locked && isFree(t, clip.startMs, clip.durationMs),
      );
      if (!track) {
        track = {
          ...{ id: newId("trk"), kind: "audio", role: "voice", name: "Clean voice" },
          ...{ muted: false, hidden: false, locked: false, gainDb: 0 },
          ...{ captionStyle: null, clips: [] },
        } satisfies Track;
        add({ type: "track.add", track });
      }
      add({ type: "clip.detachAudio", clipId: clip.id, newClipId: id, trackId: track.id });
    }
    add({ type: "clip.update", clipId: id, patch: { assetId: clean.id } });
  }
  return ops;
}

/** Goes back to the sound as it was recorded. `originals` holds the original of each cleaned asset. */
export function originalVoiceOps(
  doc: ProjectDoc,
  originals: Map<string, AssetRef>,
  clipIds?: string[],
): Op[] {
  const ops: Op[] = [];
  const videos = doc.tracks
    .filter((t) => !t.locked)
    .flatMap((t) => t.clips.filter((c) => c.type === "video"));
  for (const track of doc.tracks.filter((t) => !t.locked)) {
    for (const clip of track.clips) {
      const original = clip.type === "audio" && originals.get(clip.assetId);
      if (!original) continue;
      const video = videos.find(
        (v) =>
          v.muted &&
          v.assetId === original.id &&
          v.startMs < clipEnd(clip) &&
          clipEnd(v) > clip.startMs,
      );
      if (clipIds?.length && !clipIds.includes(clip.id) && !clipIds.includes(video?.id ?? "")) {
        continue;
      }
      if (video) {
        ops.push(
          { type: "clip.remove", clipIds: [clip.id], ripple: "none" },
          { type: "clip.update", clipId: video.id, patch: { muted: false } },
        );
      } else {
        ops.push(
          { type: "asset.add", asset: original },
          { type: "clip.update", clipId: clip.id, patch: { assetId: original.id } },
        );
      }
    }
  }
  return ops;
}
