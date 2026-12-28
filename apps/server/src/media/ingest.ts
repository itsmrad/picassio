import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { type AssetKind, PEAKS_PER_SECOND, stripLayout } from "@picassio/core";
import { type Asset, BETTER, hashOf } from "../assets/service.ts";
import type { AssetFiles } from "../db/schema.ts";
import { PlainError } from "../errors.ts";
import { canRetry, type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { type Ffmpeg, FfmpegError, FROM_ZERO, plainSound, seconds, TO_JPEG } from "./ffmpeg.ts";
import type { AudioInfo, MediaInfo, VideoInfo } from "./info.ts";
import { BT709, decoder, normalise, ON_WHITE, shrink, steady } from "./picture.ts";

const MINUTE = 60_000;
const MAX_HOURS = { video: 6, audio: 24 };
/**
 * How long previews may take. Six hours of ordinary video take less than the most. A file built to
 * waste time does not get more, and a short one gets little.
 */
const previewLimit = (lengthMs: number) => Math.min(120 * MINUTE, 10 * MINUTE + 20 * lengthMs);
const MAX_VIDEO_PIXELS = 8192 * 4352;
const THUMB_SIZE = 480;
const PROXY_SIZE = 720;
const SOUND_KBITS = 160;
/** What a preview copy needs to be readable, even when its original has less. */
const LEAST_KBITS = 1000;
/** More would mark the copy as a kind of video that not every browser can play. */
const MOST_KBITS = 10_000;

const DAMAGED = "This file is damaged or incomplete. Save or export it again, then upload it.";
const TOO_MANY_TRACKS =
  "This file has more than 200 tracks. Export it again with only its picture and sound.";
const TOO_LARGE = "This picture is over 120 megapixels. Make it smaller, then upload it.";
const NO_MEMORY =
  "This file needs more memory than this server has. Make it smaller, then upload it.";
const TOO_SLOW = "The previews took too long to make. You can still use the file.";
const NO_PREVIEWS =
  "We could not make a copy that plays here. Save the file as an MP4, then upload that.";
const GAP =
  "The sound in this file stops for more than 20 minutes. Cut the file there, then upload the parts.";
const NO_SOUND = "The sound was left out, because it stops for more than 20 minutes.";
export const DISK_FULL = "The server has run out of disk space. Please try again later.";
const UNREADABLE = "This is not a video, picture, or sound file we can read.";

type Context = Omit<JobContext, "job"> & { job: Pick<Job, "payload" | "ownerId" | "projectId"> };
export interface IngestPayload {
  assetId: string;
  path: string;
  /** It takes the place of a smaller file that the asset has now. */
  again?: boolean;
}
const payloadOf = ({ payload }: Pick<Job, "payload">) => payload as unknown as IngestPayload;
/** The new file and the one that people still play must not have the same name. */
const nameIn = (job: Pick<Job, "payload">, name: string) =>
  `assets/${payloadOf(job).assetId}/${name}${payloadOf(job).again ? BETTER : ""}`;

/**
 * Stores an uploaded file and makes its previews. The asset becomes `ready` as soon as the original
 * and a thumbnail are stored; `proxy`, `strip`, and `peaks` appear in `files` as they are finished.
 */
export async function ingest(services: Services, context: Context) {
  const { assets, storage } = services;
  const { assetId, again } = payloadOf(context.job);
  const before = again ? await assets.forCleanUp(assetId) : undefined;
  const { kind, limitMs } = await makeReady(services, context);
  if (kind !== "image") await makePreviews(services, context, limitMs);
  if (!before) return;
  // After a try that broke off, some of them are the new ones already.
  const now = Object.values((await assets.forCleanUp(assetId))?.files ?? {});
  await storage.remove(Object.values(before.files).filter((key) => !now.includes(key)));
}

/** The first and quick part: from here on people can work with the file. */
export const makeReady = (services: Services, context: Context) =>
  onAsset(services, context, async ({ asset, path, work, signal }) => {
    const { assets, storage, ffmpeg } = services;
    const { again } = payloadOf(context.job);
    const info = await inspect(ffmpeg, path, signal);
    const mime = info.mimes.includes(asset.mime) ? asset.mime : info.mimes[0]!;
    // Parts from an earlier try are made again.
    const files: AssetFiles = again ? {} : { ...asset.files, parts: undefined };
    await assets.update(asset.id, {
      ...(asset.status !== "ready" && { status: "processing" }),
      error: null,
      // A better file for one that people already play takes its place when it is there.
      ...(!again && { files }),
      kind: info.kind,
      mime,
      durationMs: info.kind === "image" ? null : info.durationMs,
      width: info.video?.width ?? null,
      height: info.video?.height ?? null,
      fps: info.kind === "video" ? info.video!.fps : null,
      hasAudio: info.audio !== null,
    });
    const add = async (name: "original" | "thumb", file: string, type: string) => {
      const key = nameIn(context.job, name);
      await storage.putFile(key, file, type, { finished: true });
      files[name] = key;
    };
    const [, , sha256] = await together([
      files.original ? undefined : add("original", path, mime),
      makeThumb(ffmpeg, path, info, join(work, "thumb.jpg"), signal).then((thumb) =>
        thumb ? add("thumb", thumb, "image/jpeg") : undefined,
      ),
      (!again && asset.sha256) || hashOf(createReadStream(path, { signal })),
    ]);
    await assets.update(asset.id, { files, sha256, status: "ready" });
    if (info.kind === "image") await rm(uploadOf(context.job), { force: true });
    return info;
  });

/** The second part. The file is in use by now, so what fails here leaves it as it is. */
export const makePreviews = (services: Services, context: Context, limitMs: number) =>
  onAsset(services, context, async ({ asset, path, work, signal, fail }) => {
    const { assets, storage, ffmpeg } = services;
    const assetId = asset.id;
    const info: Accepted = { ...(await ffmpeg.probe(path, { signal })), kind: asset.kind, limitMs };
    // Parts from an earlier try are made again.
    let files: AssetFiles = { ...asset.files, parts: undefined };
    // What an earlier try said, unless it comes to the same end, and its parts, which go now.
    if (asset.error || asset.files.parts) await assets.update(assetId, { error: null, files });
    const add = async (name: keyof AssetFiles, file: string, type: string, ending = "") => {
      const key = `${nameIn(context.job, name)}${ending}`;
      await storage.putFile(key, file, type, { finished: true });
      files = { ...files, [name]: key, ...(name === "proxy" && { parts: undefined }) };
      await assets.update(assetId, { files });
    };

    // A video with a very long gap in its sound is still good to look at.
    let leftOut = false;
    const hasGap = (error: unknown) => error instanceof FfmpegError && error.reason === "gap";
    const leaveOutSound = async (error: unknown) => {
      if (!hasGap(error) || info.kind !== "video") throw error;
      info.audio = null;
      leftOut = true;
      // Whoever opened the first parts expects sound in the rest.
      files = { ...files, parts: undefined };
      await assets.update(assetId, { hasAudio: false, files });
    };
    const parts = assets.partsPath(assetId);
    const tryProxy = () =>
      makeProxy(ffmpeg, path, info, join(work, "proxy.mp4"), {
        signal,
        parts,
        onProgress: (ms) => {
          context.progress(ms / info.durationMs, "Making a smooth preview");
          if (files.parts || !existsSync(join(parts, PARTS_LIST))) return;
          files = { ...files, parts: `assets/${assetId}/parts` };
          assets.update(assetId, { files }).catch(fail);
        },
      });
    const copy = tryProxy()
      .catch(async (error) => {
        await leaveOutSound(error);
        return tryProxy();
      })
      .then(async (file) => ({ file, small: await ffmpeg.probe(file, { signal }) }));
    const waveform = (file: string, audio: AudioInfo) =>
      makePeaks(ffmpeg, file, audio, join(work, "peaks"), info.limitMs, signal);
    const peaks =
      info.audio &&
      waveform(path, info.audio)
        .catch(async (error) => {
          // The preview copy can hold a longer gap, and has the silence written out.
          if (!hasGap(error)) throw error;
          const { file, small } = await copy;
          return small.audio && waveform(file, small.audio);
        })
        .then((file) => (file ? add("peaks", file, "application/octet-stream") : undefined));
    const proxy = copy.then(async ({ file, small }) => {
      const { durationMs } = small;
      let note = leftOut ? NO_SOUND : null;
      if (durationMs < info.durationMs * 0.9) {
        info.durationMs = durationMs;
        note ??= `This file ends early. Only the first ${clock(durationMs)} could be read.`;
        await assets.update(assetId, { durationMs });
      } else if (durationMs > info.durationMs * 1.1) {
        info.durationMs = durationMs;
        await assets.update(assetId, { durationMs });
      }
      const container = small.video?.transparent ? "webm" : "mp4";
      await add("proxy", file, `${info.kind}/${container}`, `.${container}`);
      // Only now: until there is a preview, an error means that there will be none.
      if (note) await assets.update(assetId, { error: note });
      if (info.kind !== "video") return;
      await add(
        "strip",
        await makeStrip(ffmpeg, file, info, small.video!, join(work, "strip.jpg"), signal),
        "image/jpeg",
      );
    });
    // Everything has to stop before the work folder is removed.
    await together([peaks, proxy]);
    await assets.update(assetId, { files });
    await rm(uploadOf(context.job), { force: true });
  });

const uploadOf = (job: Pick<Job, "payload">) => payloadOf(job).path;

interface AssetWork {
  asset: Asset;
  /** The file, on this machine. */
  path: string;
  /** A folder that goes when the work ends. */
  work: string;
  signal: AbortSignal;
  /** Stops all that is under way. */
  fail(error: unknown): void;
}

/** Gives work on a file what it needs, and says why it failed in words for people. */
async function onAsset<T>(
  services: Services,
  { job, signal: jobSignal }: Context,
  task: (work: AssetWork) => Promise<T>,
): Promise<T> {
  const { assets } = services;
  const { assetId } = payloadOf(job);
  // For whoever has it now: the person who added it may have left the project meanwhile.
  const asset = await assets.forCleanUp(assetId);
  if (!asset || asset.deletedAt) throw new PermanentError("This file was deleted.");
  const ready = asset.status === "ready";
  const work = await newWork(services, "ingest", job);
  const failure = new AbortController();
  const fail = (error: unknown) => failure.abort(error);
  const signal = AbortSignal.any([jobSignal, failure.signal]);
  try {
    const path = await locate(services, asset, uploadOf(job), join(work, "original"), signal);
    return await task({ asset, path, work, signal, fail });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new PlainError(DISK_FULL);
    if (!(error instanceof FfmpegError)) throw error;
    services.log.warn({ err: error, asset: assetId }, "import failed in FFmpeg");
    if (error.reason === "failed") throw new PermanentError(ready ? NO_PREVIEWS : DAMAGED);
    if (error.reason === "no-memory") throw new PermanentError(ready ? NO_PREVIEWS : NO_MEMORY);
    if (error.reason === "disk-full") throw new PlainError(DISK_FULL);
    if (error.reason === "gap") {
      // Seen only while making previews, when the picture may already be in use.
      await assets.update(assetId, { status: "failed", error: GAP });
      throw new PermanentError(GAP);
    }
    // Previews that ran into their limit once would do so again.
    if (error.reason === "timed-out" && ready) throw new PermanentError(TOO_SLOW);
    throw new PlainError("We could not process this file. Please try again.");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Like `Promise.all`, but when it fails nothing is still being stored. */
async function together<const Work extends readonly unknown[]>(work: Work) {
  await Promise.allSettled(work);
  return Promise.all(work);
}

/** Tidies up after an import that will not run again, whether or not it ever started. */
export async function ingestStopped({ assets }: Services, job: Job) {
  const { assetId, path: upload } = job.payload as { assetId: string; path: string };
  const asset = await assets.forCleanUp(assetId);
  const cancelled = job.status === "cancelled";
  // When this machine was the problem, the upload waits a while for another try. See `sweep`.
  if (!canRetry(job) || asset?.deletedAt) await rm(upload, { force: true });
  // Nobody may be sent to parts that are gone.
  if (asset?.files.parts)
    await assets.update(assetId, { files: { ...asset.files, parts: undefined } });
  await rm(assets.partsPath(assetId), { recursive: true, force: true });
  if (asset?.status === "ready") {
    if (asset.kind !== "image" && !asset.files.proxy) {
      // It works, so it stays usable without a preview, and says why it has none.
      const error = cancelled ? "Making it was cancelled." : job.error;
      await assets.update(assetId, { error });
    }
    return;
  }
  if (asset) {
    const error = cancelled
      ? "The import was cancelled. Upload the file again to use it."
      : job.error;
    await assets.update(assetId, { status: "failed", error, files: {} });
  }
  // Nothing uses or names them now. Last, because storage can be out of reach.
  await assets.removeImported(assetId);
}

const clock = (ms: number) => {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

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

type Accepted = MediaInfo & { kind: AssetKind; limitMs: number };

/** Looks at the content, not at the name or type the browser gave. */
async function inspect(ffmpeg: Ffmpeg, path: string, signal: AbortSignal): Promise<Accepted> {
  const info = await ffmpeg.probe(path, { signal }).catch((error) => {
    if (!(error instanceof FfmpegError) || error.reason !== "failed") throw error;
    if (error.message.includes("Invalid image size")) throw new PermanentError(TOO_LARGE);
    if (error.message.includes("max_streams")) throw new PermanentError(TOO_MANY_TRACKS);
    const cutShort = /moov atom|EBML|truncat/i.test(error.message);
    throw new PermanentError(cutShort ? DAMAGED : UNREADABLE);
  });
  if (!info.kind || !info.mimes.length) throw new PermanentError(UNREADABLE);
  const pixels = info.video ? info.video.width * info.video.height : 0;
  if (info.kind === "video" && pixels > MAX_VIDEO_PIXELS) {
    throw new PermanentError("This video is larger than 8K. Make it smaller, then upload it.");
  }
  const hours = info.kind === "video" ? MAX_HOURS.video : MAX_HOURS.audio;
  let lengthMs = info.durationMs;
  // A file can state three seconds and go on for days.
  if (info.kind !== "image") {
    lengthMs = Math.max(lengthMs, await realLength(ffmpeg, path, signal));
  }
  if (lengthMs > hours * 60 * MINUTE) {
    throw new PermanentError(`This is longer than ${hours} hours. Cut it into parts first.`);
  }
  if (info.kind !== "image" && info.durationMs < 1) throw new PermanentError(DAMAGED);
  return { ...info, kind: info.kind, limitMs: previewLimit(lengthMs) };
}

/** 0 for a damaged file, which may still have a beginning that plays. */
const realLength = (ffmpeg: Ffmpeg, path: string, signal: AbortSignal) =>
  ffmpeg.measureSpan(path, signal).catch((error) => {
    if (error instanceof FfmpegError && error.reason === "failed") return 0;
    throw error;
  });

/** The picture that stands for a file: a frame near the start, the image, or the album cover. */
async function makeThumb(
  ffmpeg: Ffmpeg,
  path: string,
  info: Accepted,
  to: string,
  signal: AbortSignal,
): Promise<string | null> {
  const picture = info.kind === "audio" ? info.cover : info.video!;
  if (!picture) return null;
  const { width, height } = shrink(picture, { long: THUMB_SIZE });
  const video = info.kind === "video" ? info.video : null;
  const filter = video
    ? `${normalise(video, { width, height })}${video.transparent ? `,${ON_WHITE}` : ""}`
    : `scale=${width}:${height},${ON_WHITE}`;
  const make = (atMs: number) =>
    ffmpeg.run(
      [
        ...(atMs ? ["-ss", seconds(atMs)] : []),
        ...(video ? decoder(video) : []),
        "-i",
        path,
        "-filter_complex",
        `[0:${picture.index}]${filter},${TO_JPEG}`,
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
      if (!(error instanceof FfmpegError) || error.reason !== "failed") throw error;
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

const soundFilters = ({ channels }: AudioInfo) => `${plainSound(channels)},${FROM_ZERO}`;

const PARTS_LIST = "parts.m3u8";
/** From this length on, a file is a film: its previews take minutes. */
export const FILM_MS = 3 * MINUTE;
/**
 * Seconds in each part. A part begins with a whole picture. Nobody can play before the first is
 * made, so they are short. A film would have thousands of those.
 */
const PART_S = { short: 1, film: 4 };
/** In front of what the "tee" output of FFmpeg reads as its own signs. */
const forTee = (path: string) => path.replace(/[\\'|]/g, "\\$&");

/**
 * A small copy with a keyframe every half second, so that scrubbing is smooth. See-through videos
 * become WebM, because MP4 cannot hold transparency. The preview plays the `parts` of other videos
 * until the copy is whole: the same pictures and sound, listed in `PARTS_LIST` as they are finished.
 */
async function makeProxy(
  ffmpeg: Ffmpeg,
  path: string,
  info: Accepted,
  to: string,
  { parts, ...options }: { parts: string; signal: AbortSignal; onProgress: (ms: number) => void },
): Promise<string> {
  const video = info.kind === "video" ? info.video : null;
  // The copy takes less room than the original, also when that is long and strongly compressed.
  const original = ((await stat(path)).size * 8) / info.durationMs;
  const room = Math.floor(original * 0.9) - (info.audio ? SOUND_KBITS : 0);
  const most = Math.min(MOST_KBITS, Math.max(LEAST_KBITS, room));
  const picture = video ? pictureOutput(video, most) : [];
  const codec = video?.transparent ? "libopus" : "aac";
  const audio = info.audio
    ? [
        "-map",
        `0:${info.audio.index}`,
        "-af",
        soundFilters(info.audio),
        "-c:a",
        codec,
        "-b:a",
        `${SOUND_KBITS}k`,
      ]
    : [];
  const list = `hls_time=${info.durationMs > FILM_MS ? PART_S.film : PART_S.short}:hls_playlist_type=event:hls_segment_type=fmp4:hls_flags=temp_file`;
  const both = [
    `[f=mp4:movflags=+faststart]${forTee(to)}`,
    `[f=hls:onfail=ignore:${list}]${forTee(join(parts, PARTS_LIST))}`,
  ];
  // What an earlier try left there would be older parts of the same film.
  await rm(parts, { recursive: true, force: true });
  if (video) await mkdir(parts, { recursive: true });
  const output = !video
    ? ["-movflags", "+faststart", to]
    : video.transparent
      ? ["-f", "webm", to]
      : ["-flags", "+global_header", "-f", "tee", both.join("|")];
  await ffmpeg.run(
    [...(video ? decoder(video) : []), "-i", path, ...picture, ...audio].concat(
      ["-sn", "-dn", "-map_metadata", "-1"],
      output,
    ),
    { ...options, timeoutMs: info.limitMs },
  );
  return to;
}

function pictureOutput(video: VideoInfo, mostKbits: number) {
  const size = shrink(video, { short: PROXY_SIZE });
  const interval = String(Math.max(1, Math.round(video.fps / 2)));
  const filters = `${normalise(video, size)},${steady(video)}`;
  const picture = ["-map", `0:${video.index}`, "-vf", filters, "-g", interval, ...BT709];
  if (video.transparent) {
    return picture.concat(
      ["-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-auto-alt-ref", "0"],
      ["-deadline", "realtime", "-cpu-used", "6", "-row-mt", "1"],
    );
  }
  return picture.concat(
    ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"],
    ["-maxrate", `${mostKbits}k`, "-bufsize", `${mostKbits}k`],
    // Without B-frames a browser can show any frame after decoding fewer others.
    ["-bf", "0"],
  );
}

async function makeStrip(
  ffmpeg: Ffmpeg,
  proxy: string,
  info: Accepted,
  video: VideoInfo,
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
    ...(video.transparent ? [ON_WHITE] : []),
    TO_JPEG,
  ];
  await ffmpeg.run(
    [
      ...decoder(video),
      // Whole pictures come every half second and are quick to read. For parts this long, one of
      // those is as good as the very middle.
      ...(tileMs > 4000 ? ["-skip_frame", "nokey"] : []),
      "-i",
      proxy,
      "-map",
      "0:v:0",
      "-vf",
      pick.join(","),
      "-frames:v",
      "1",
    ].concat(["-c:v", "mjpeg", "-q:v", "5", "-f", "image2", "-update", "1", to]),
    { signal, timeoutMs: info.limitMs },
  );
  return to;
}

const PEAK_RATE = 16_000;

/** Writes the waveform described at `PEAKS_PER_SECOND`. */
async function makePeaks(
  ffmpeg: Ffmpeg,
  path: string,
  audio: AudioInfo,
  to: string,
  limitMs: number,
  signal: AbortSignal,
) {
  // Both channels count, so sound on one side, or with opposite sides, is not lost.
  const channels = Math.min(2, audio.channels);
  const samples = ["-ac", String(channels), "-ar", String(PEAK_RATE), "-f", "s16le", "pipe:1"];
  await ffmpeg.run(
    ["-i", path, "-map", `0:${audio.index}`, "-af", soundFilters(audio), ...samples],
    {
      signal,
      timeoutMs: limitMs,
      read: (stdout) => pipeline(stdout, (pcm) => toPeaks(pcm, channels), createWriteStream(to)),
    },
  );
  return to;
}

async function* toPeaks(pcm: AsyncIterable<Buffer>, channels: number) {
  const perBucket = (channels * PEAK_RATE) / PEAKS_PER_SECOND;
  let rest: Buffer = Buffer.alloc(0);
  let loudest = 0;
  let count = 0;
  const byte = () => Math.min(255, Math.round((loudest / 32767) * 255));
  for await (const chunk of pcm) {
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
