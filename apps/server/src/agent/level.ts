import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Clip, clipEnd, isSourced, type SourcedClip, type Track } from "@picassio/core";
import { duckingDb } from "@picassio/render";
import type { Asset } from "../assets/service.ts";
import { readMeter, seconds } from "../media/ffmpeg.ts";
import type { Draft } from "./draft.ts";
import type { EditSession } from "./session.ts";

interface Level {
  lufs: number;
  peakDb: number;
}

/** Speech in a finished video. Taken when no voice can be measured. */
const USUAL_VOICE: Level = { lufs: -16, peakDb: -3 };
/** Quieter than this is not somebody who should be heard. */
const SILENT_LUFS = -50;

/** How far under a voice things are, in decibels. Of a short sound, its loudest moment counts. */
const SHORT_UNDER = 8;
const SHORT_PEAK_UNDER = 6;
const LONG_UNDER = 16;
/** Music and ambience while nobody speaks. */
const ALONE_UNDER = 10;

/** Raising a quiet recording further would mostly raise its noise. */
const MOST_LIFT_DB = 12;
/** A sound that plays longer than this is a background, like music. */
const LONG_MS = 5000;

const LISTEN_MS = 60_000;
const WAIT_MS = 20_000;

/**
 * Sets the volume and fades of a sound that was just added, so that voices stay clearly above it.
 * `clipIds` are the clips it plays in, in order. Returns what to tell the model.
 */
export async function setLevel(
  session: EditSession,
  draft: Draft,
  asset: Asset,
  clipIds: string[],
  signal: AbortSignal,
): Promise<string> {
  const added = new Set(clipIds);
  const track = draft.doc.tracks.find((t) => t.clips.some((c) => added.has(c.id)))!;
  const clips = track.clips.filter((c) => added.has(c.id)).filter(isSourced);
  const [first, last] = [clips[0]!, clips.at(-1)!];
  const [from, to] = [first.startMs, clipEnd(last)];
  const isLong = track.role === "music" || to - from > LONG_MS;

  const { voices, times } = whoSpeaks(session, from, to);
  const [sound, ...heard] = await Promise.all([
    listen(session, asset, first.inMs, to - from, signal),
    ...voices.map((voice) => levelOf(session, voice, signal)),
  ]);
  const measured = heard.filter((level) => level !== null);
  const voice = measured.length
    ? {
        lufs: Math.min(...measured.map((v) => v.lufs)),
        peakDb: Math.min(...measured.map((v) => v.peakDb)),
      }
    : USUAL_VOICE;

  let gainDb = isLong ? -6 : -12;
  if (sound && isLong) {
    // Music that already gets quieter while someone speaks needs less.
    const ducked =
      track.role === "music" ? Math.max(...times.map((t) => duckingDb(draft.doc, t))) : 0;
    const under = times.length ? Math.max(ALONE_UNDER, LONG_UNDER + ducked) : ALONE_UNDER;
    gainDb = voice.lufs - under - sound.lufs;
  } else if (sound) {
    gainDb = Math.min(
      voice.lufs - SHORT_UNDER - sound.loudest,
      voice.peakDb - SHORT_PEAK_UNDER - sound.peakDb,
    );
  }
  // A track that a person turned down stays down.
  gainDb = Math.min(MOST_LIFT_DB, gainDb - Math.max(0, track.gainDb));
  gainDb = Math.max(-60, Math.round(gainDb * 10) / 10);

  const fadeIn = Math.min(isLong ? 200 : 10, Math.floor(first.durationMs / 4));
  const fadeOut = Math.min(isLong ? 1500 : 80, Math.floor(last.durationMs / (isLong ? 2 : 4)));
  draft.do(
    ...clips.map((clip) => ({
      type: "clip.update" as const,
      clipId: clip.id,
      patch: {
        gainDb,
        fadeInMs: clip === first ? fadeIn : 0,
        fadeOutMs: clip === last ? fadeOut : 0,
      },
    })),
  );
  if (measured.length) return ` Its volume is ${gainDb}dB, which keeps it under the voice.`;
  if (isLong && !times.length && mayBeSpeech(session, from, to)) {
    return " Whether someone speaks in the video is not known. If someone does, this may be too loud: transcribe the video, then delete this and add it again.";
  }
  return "";
}

/** The volume at which a file is as loud as the one whose clip it replaces. */
export async function sameLevel(
  session: EditSession,
  old: SourcedClip,
  asset: Asset,
  clip: Pick<SourcedClip, "inMs" | "durationMs">,
  signal: AbortSignal,
): Promise<number> {
  const before = session.library.find((a) => a.id === old.assetId);
  const [was, is] = await Promise.all([
    before && listen(session, before, old.inMs, old.durationMs * old.speed, signal),
    listen(session, asset, clip.inMs, clip.durationMs, signal),
  ]);
  if (!was || !is) return old.gainDb;
  const change = Math.min(MOST_LIFT_DB, was.lufs - is.lufs);
  return Math.min(24, Math.max(-60, Math.round((old.gainDb + change) * 10) / 10));
}

/** The longest clips that speak near a sound, and moments in which its listeners hear a voice. */
function whoSpeaks(session: EditSession, from: number, to: number) {
  const words = session.words();
  const talking = new Set(words.map((w) => w.clipId));
  const all = session.doc.tracks
    .filter((t) => !t.muted)
    .flatMap((track) =>
      track.clips
        .filter(isSourced)
        .filter((c) => !c.muted && (talking.has(c.id) || track.role === "voice"))
        .map((clip) => ({ clip, track })),
    );
  const near = all.filter(({ clip }) => clip.startMs < to && clipEnd(clip) > from);
  // One clip for each file, because a talk is often cut into many.
  const files = new Set<string>();
  const voices = (near.length ? near : all)
    .sort((a, b) => b.clip.durationMs - a.clip.durationMs)
    .filter(({ clip }) => !files.has(clip.assetId) && files.add(clip.assetId))
    .slice(0, 3);
  const times = [
    ...words.map((w) => (w.startMs + w.endMs) / 2),
    ...near
      .filter(({ clip }) => !talking.has(clip.id))
      .map(({ clip }) => (Math.max(from, clip.startMs) + Math.min(to, clipEnd(clip))) / 2),
  ].filter((t) => t >= from && t <= to);
  return { voices, times };
}

/** Whether the picture has sound that nobody has written down yet. */
function mayBeSpeech({ doc, library }: EditSession, from: number, to: number) {
  const isUnknown = (clip: Clip) =>
    isSourced(clip) &&
    !clip.muted &&
    clip.startMs < to &&
    clipEnd(clip) > from &&
    library.some((a) => a.id === clip.assetId && a.hasAudio && !a.transcript);
  return doc.tracks.some((t) => t.role === "main" && !t.muted && t.clips.some(isUnknown));
}

/** How loud a clip is in the project. Null when nothing is heard, or it cannot be measured. */
async function levelOf(
  session: EditSession,
  { clip, track }: { clip: SourcedClip; track: Track },
  signal: AbortSignal,
): Promise<Level | null> {
  const asset = session.library.find((a) => a.id === clip.assetId);
  if (!asset) return null;
  const level = await listen(session, asset, clip.inMs, clip.durationMs * clip.speed, signal);
  if (!level) return null;
  const gain = clip.gainDb + track.gainDb;
  return { lufs: level.lufs + gain, peakDb: level.peakDb + gain };
}

/** Measures a part of a file. `loudest` is its loudest 0.4 seconds, in LUFS. */
async function listen(
  { services }: EditSession,
  asset: Asset,
  fromMs: number,
  lengthMs: number,
  signal: AbortSignal,
): Promise<(Level & { loudest: number }) | null> {
  const { assets, ffmpeg, storage } = services;
  const file = asset.files.proxy ? "proxy" : "original";
  if (!asset.files[file]) return null;
  const folder = await mkdtemp(join(tmpdir(), "picassio-level-"));
  // shortcut: fetches the whole file and gives up after 20 s; read only the part once long videos
  // in remote storage take longer.
  const limited = AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]);
  try {
    const path = join(folder, "sound");
    await storage.getFile(assets.fileKey(asset, file), path, limited);
    const part = ["-ss", seconds(fromMs), "-t", seconds(Math.min(LISTEN_MS, lengthMs))];
    // The meter hears nothing shorter than 0.4 s, so silence follows.
    const meter = "apad=pad_dur=0.5,ebur128=peak=true:framelog=info";
    const { log } = await ffmpeg.run(
      [...part, "-i", path, "-map", "0:a:0", "-af", meter, "-f", "null", "-"],
      { signal: limited, timeoutMs: WAIT_MS },
    );
    const { lufs, truePeakDb } = readMeter(log);
    if (lufs < SILENT_LUFS) return null;
    const moments = [...log.matchAll(/ M:\s*(-?[\d.]+)/g)].map(([, value]) => Number(value));
    return { lufs, peakDb: truePeakDb, loudest: Math.max(lufs, ...moments) };
  } catch (error) {
    signal.throwIfAborted();
    services.log.warn({ err: error, asset: asset.id }, "a sound could not be measured");
    return null;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
