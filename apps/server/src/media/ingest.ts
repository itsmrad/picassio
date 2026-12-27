import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type AssetKind, PEAKS_PER_SECOND, stripLayout } from "@picassio/core";
import type { Asset } from "../assets/service.ts";
import type { AssetFiles } from "../db/schema.ts";
import { type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { type Ffmpeg, FfmpegError, FROM_ZERO, seconds, TO_JPEG } from "./ffmpeg.ts";
import type { MediaInfo, VideoInfo } from "./info.ts";
import { BT709, normalise, shrink, steady } from "./picture.ts";

const MINUTE = 60_000;
const MAX_HOURS = { video: 6, audio: 24 };
const MAX_VIDEO_PIXELS = 8192 * 4352;
const THUMB_SIZE = 480;
const PROXY_SIZE = 720;

const DAMAGED = "This file is damaged or incomplete. Save or export it again, then upload it.";
const TOO_LARGE = "This picture is over 120 megapixels. Make it smaller, then upload it.";
const UNREADABLE = "This is not a video, picture, or sound file we can read.";

/**
 * Stores an uploaded file and makes its previews. The asset becomes `ready` as soon as the original
 * and a thumbnail are stored; `proxy`, `strip`, and `peaks` appear in `files` as they are finished.
 */
export async function ingest(services: Services, { job, signal: jobSignal, progress }: JobContext) {
  const { assets, storage, ffmpeg, config } = services;
  const { assetId, path: upload } = job.payload as { assetId: string; path: string };
  const asset = await assets.get(assetId, job.ownerId);
  await mkdir(join(config.DATA_DIR, "work"), { recursive: true });
  const work = await mkdtemp(join(config.DATA_DIR, "work", "ingest-"));
  // One failed step ends the others.
  const failure = new AbortController();
  const signal = AbortSignal.any([jobSignal, failure.signal]);
  try {
    const path = await locate(services, asset, upload, join(work, "original"), signal);
    const info = await inspect(ffmpeg, path, signal);
    const mime = info.mimes.includes(asset.mime) ? asset.mime : info.mimes[0]!;
    await assets.update(assetId, {
      kind: info.kind,
      mime,
      durationMs: info.kind === "image" ? null : info.durationMs,
      width: info.video?.width ?? null,
      height: info.video?.height ?? null,
      fps: info.kind === "video" ? info.video!.fps : null,
      hasAudio: info.audio !== null,
    });

    let files: AssetFiles = asset.files;
    let ready = false;
    const add = async (name: keyof AssetFiles, file: string, type: string) => {
      const key = `assets/${assetId}/${name}`;
      await storage.putFile(key, file, type);
      files = { ...files, [name]: key };
      if (ready) await assets.update(assetId, { files });
    };

    const usable = Promise.all([
      asset.files.original ? undefined : add("original", path, mime),
      makeThumb(ffmpeg, path, info, join(work, "thumb.jpg"), signal).then((thumb) =>
        thumb ? add("thumb", thumb, "image/jpeg") : undefined,
      ),
    ]).then(async () => {
      ready = true;
      await assets.update(assetId, { files, status: "ready", error: null });
    });
    const peaks = info.audio
      ? makePeaks(ffmpeg, path, info, join(work, "peaks"), signal).then((file) =>
          add("peaks", file, "application/octet-stream"),
        )
      : null;
    const proxy = makeProxy(ffmpeg, path, info, join(work, "proxy.mp4"), {
      signal,
      onProgress: (ms) => progress(ms / info.durationMs, "Making a smooth preview"),
    }).then(async (file) => {
      if (!file) return;
      await add("proxy", file, info.kind === "video" ? "video/mp4" : "audio/mp4");
      if (info.kind !== "video") return;
      await add(
        "strip",
        await makeStrip(ffmpeg, file, info, join(work, "strip.jpg"), signal),
        "image/jpeg",
      );
    });
    const steps = [usable, peaks, proxy];
    for (const step of steps) step?.catch((error) => failure.abort(error));
    // Everything has to stop before the work folder is removed.
    await Promise.allSettled(steps);
    failure.signal.throwIfAborted();
    await assets.update(assetId, { files });
    await rm(upload, { force: true });
    return { assetId };
  } catch (error) {
    // After a restart the job starts over with the same upload.
    if (jobSignal.aborted && jobSignal.reason !== "cancelled") throw error;
    const final =
      jobSignal.aborted || error instanceof PermanentError || job.attempts >= job.maxAttempts;
    // A file that already works stays usable without its previews.
    if (final && asset.status !== "ready") {
      await assets.update(assetId, { status: "failed", error: explain(error, jobSignal) });
    }
    if (final) await rm(upload, { force: true });
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const explain = (error: unknown, signal: AbortSignal) =>
  signal.aborted
    ? "The import was cancelled. Upload the file again to use it."
    : error instanceof PermanentError
      ? error.message
      : "We could not process this file. Please upload it again.";

/** The uploaded file, or the stored original when an earlier run got that far. */
async function locate(
  { storage }: Services,
  asset: Asset,
  upload: string,
  copy: string,
  signal: AbortSignal,
) {
  if (await stat(upload).catch(() => null)) return upload;
  if (!asset.files.original)
    throw new PermanentError("The upload is gone. Please upload it again.");
  await storage.getFile(asset.files.original, copy, signal);
  return copy;
}

type Accepted = MediaInfo & { kind: AssetKind };

/** Looks at the content, not at the name or type the browser gave. */
async function inspect(ffmpeg: Ffmpeg, path: string, signal: AbortSignal): Promise<Accepted> {
  const info = await ffmpeg.probe(path, { signal }).catch((error) => {
    if (!(error instanceof FfmpegError)) throw error;
    if (error.message.includes("Invalid image size")) throw new PermanentError(TOO_LARGE);
    const cutShort = /moov atom|EBML|truncat/i.test(error.message);
    throw new PermanentError(cutShort ? DAMAGED : UNREADABLE);
  });
  if (!info.kind || !info.mimes.length) throw new PermanentError(UNREADABLE);
  const pixels = info.video ? info.video.width * info.video.height : 0;
  if (info.kind === "video" && pixels > MAX_VIDEO_PIXELS) {
    throw new PermanentError("This video is larger than 8K. Make it smaller, then upload it.");
  }
  const hours = info.kind === "video" ? MAX_HOURS.video : MAX_HOURS.audio;
  if (info.durationMs > hours * 60 * MINUTE) {
    throw new PermanentError(`This is longer than ${hours} hours. Cut it into parts first.`);
  }
  if (info.kind !== "image" && info.durationMs < 1) throw new PermanentError(DAMAGED);
  return info as Accepted;
}

/** The picture that stands for a file: a frame near the start, the image, or the album cover. */
async function makeThumb(
  ffmpeg: Ffmpeg,
  path: string,
  info: Accepted,
  to: string,
  signal: AbortSignal,
): Promise<string | null> {
  const index = info.kind === "audio" ? info.cover : info.video!.index;
  if (index === null) return null;
  const fit = `scale=${THUMB_SIZE}:${THUMB_SIZE}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  // Transparent pictures are shown on white.
  const filter =
    info.kind === "video"
      ? normalise(info.video!, shrink(info.video!, THUMB_SIZE / 2))
      : `${fit},format=rgba,split[a][b];[a]drawbox=color=white:t=fill:replace=1[white];[white][b]overlay=format=auto`;
  const make = (atMs: number) =>
    ffmpeg.run(
      [
        ...(atMs ? ["-ss", seconds(atMs)] : []),
        "-i",
        path,
        "-filter_complex",
        `[0:${index}]${filter},${TO_JPEG}`,
      ].concat([
        "-frames:v",
        "1",
        "-c:v",
        "mjpeg",
        "-q:v",
        "4",
        "-f",
        "image2",
        "-update",
        "1",
        to,
      ]),
      { signal, timeoutMs: 2 * MINUTE },
    );
  const written = async (atMs: number) => {
    await rm(to, { force: true });
    await make(atMs).catch((error) => {
      if (!(error instanceof FfmpegError)) throw error;
    });
    return stat(to).then(
      (s) => s.size > 0,
      () => false,
    );
  };
  // The first frame is often black, so look a little further when there is more.
  const later = info.kind === "video" ? Math.min(1000, info.durationMs * 0.1) : 0;
  if ((later && (await written(later))) || (await written(0))) return to;
  if (info.kind === "audio") return null;
  throw new PermanentError(DAMAGED);
}

/** A small copy with a keyframe every half second, so that scrubbing is smooth. */
async function makeProxy(
  ffmpeg: Ffmpeg,
  path: string,
  info: Accepted,
  to: string,
  options: { signal: AbortSignal; onProgress: (ms: number) => void },
): Promise<string | null> {
  if (info.kind === "image") return null;
  const video = info.kind === "video" ? pictureOutput(info.video!) : [];
  const audio = info.audio
    ? ["-map", `0:${info.audio.index}`, "-af", FROM_ZERO, "-c:a", "aac", "-b:a", "160k"].concat([
        "-ac",
        "2",
        "-ar",
        "48000",
      ])
    : [];
  await ffmpeg.run(
    ["-i", path, ...video, ...audio, "-sn", "-dn", "-map_metadata", "-1"].concat([
      "-movflags",
      "+faststart",
      to,
    ]),
    { ...options, timeoutMs: 30 * MINUTE + info.durationMs },
  );
  return to;
}

function pictureOutput(video: VideoInfo) {
  const size = shrink(video, PROXY_SIZE);
  const interval = String(Math.max(1, Math.round(video.fps / 2)));
  return ["-map", `0:${video.index}`, "-vf", `${steady(video)},${normalise(video, size)}`].concat(
    ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-g", interval],
    // Without B-frames a browser can show any frame after decoding fewer others.
    ["-bf", "0", ...BT709],
  );
}

async function makeStrip(
  ffmpeg: Ffmpeg,
  proxy: string,
  info: Accepted,
  to: string,
  signal: AbortSignal,
) {
  const { width, height } = info.video!;
  const { tiles, tileWidth, tileHeight, tileMs } = stripLayout({
    durationMs: info.durationMs,
    width,
    height,
  });
  const middle = seconds(tileMs / 2);
  // `round=up` with the shift makes tile i the frame that shows at the middle of its part. The last
  // frame is repeated, because the picture can end before the sound does.
  const pick = [
    `tpad=stop_mode=clone:stop_duration=${seconds(info.durationMs)}`,
    `trim=start=${middle}`,
    "setpts=PTS-STARTPTS",
    `fps=${1000 / tileMs}`,
    `scale=${tileWidth}:${tileHeight},setsar=1`,
    `tile=${tiles}x1`,
    TO_JPEG,
  ];
  await ffmpeg.run(
    ["-i", proxy, "-map", "0:v:0", "-vf", pick.join(","), "-frames:v", "1"].concat([
      "-c:v",
      "mjpeg",
      "-q:v",
      "5",
      "-f",
      "image2",
      "-update",
      "1",
      to,
    ]),
    { signal, timeoutMs: 30 * MINUTE + info.durationMs },
  );
  return to;
}

const PEAK_RATE = 16_000;

/** Writes the waveform described at `PEAKS_PER_SECOND`. */
async function makePeaks(
  ffmpeg: Ffmpeg,
  path: string,
  info: Accepted,
  to: string,
  signal: AbortSignal,
) {
  const samples = ["-ac", "1", "-ar", String(PEAK_RATE), "-f", "s16le", "pipe:1"];
  await ffmpeg.run(["-i", path, "-map", `0:${info.audio!.index}`, "-af", FROM_ZERO, ...samples], {
    signal,
    timeoutMs: 30 * MINUTE + info.durationMs,
    read: (stdout) => pipeline(stdout, toPeaks, createWriteStream(to)),
  });
  return to;
}

async function* toPeaks(pcm: Readable | AsyncIterable<Buffer>) {
  const perBucket = PEAK_RATE / PEAKS_PER_SECOND;
  let rest: Buffer = Buffer.alloc(0);
  let loudest = 0;
  let count = 0;
  const byte = () => Math.min(255, Math.round((loudest / 32767) * 255));
  for await (const chunk of pcm as AsyncIterable<Buffer>) {
    const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const whole = data.length >> 1;
    const peaks: number[] = [];
    for (let i = 0; i < whole; i++) {
      loudest = Math.max(loudest, Math.abs(data.readInt16LE(i * 2)));
      if (++count < perBucket) continue;
      peaks.push(byte());
      loudest = count = 0;
    }
    rest = data.subarray(whole * 2);
    if (peaks.length) yield Buffer.from(peaks);
  }
  if (count) yield Buffer.from([byte()]);
}
