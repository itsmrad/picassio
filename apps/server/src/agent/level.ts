import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Clip,
  clipEnd,
  isSourced,
  type ProjectDoc,
  type SourcedClip,
  type Track,
} from "@picassio/core";
import { duckingDb } from "@picassio/render";
import type { Asset } from "../assets/service.ts";
import { readMeter, seconds } from "../media/ffmpeg.ts";
import { isNoise } from "../media/noise.ts";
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
/** A voice this far under the loudest one was turned down, so that the other is heard. */
const TURNED_DOWN = 10;

/** How far under a voice things are, in decibels. Of a short sound, its loudest moment counts. */
const SHORT_UNDER = 8;
const SHORT_PEAK_UNDER = 6;
/** Music while somebody speaks. */
const MUSIC_UNDER = 20;
/** Music while nobody speaks. */
const ALONE_UNDER = 10;
/** Rain, wind, or a street, under a voice, or under music when nobody speaks. */
const AMBIENCE_UNDER = 20;

/** Raising a quiet recording further would mostly raise its noise. */
const MOST_LIFT_DB = 12;
/** A sound that plays longer than this is a background, like music. */
const LONG_MS = 5000;
/** Noise that is longer than this is rain or wind. Shorter, it is a whoosh or a hit. */
const LONG_NOISE_MS = 1500;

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
  const isMusic = track.role === "music";

  const { voices, times } = whoSpeaks(session, from, to);
  const music = voices.length ? undefined : loudestMusic(session, from, to);
  const [sound, under, ...levels] = await Promise.all([
    listen(session, asset, first.inMs, to - from, signal),
    music && levelOf(session, music, signal),
    ...voices.map((voice) => levelOf(session, voice, signal)),
  ]);
  const heard = levels.filter(isHeard);
  const loudest = Math.max(...heard.map((v) => v.lufs));
  const counted = heard.filter((v) => v.lufs >= loudest - TURNED_DOWN);
  const voice = counted.length
    ? {
        lufs: Math.min(...counted.map((v) => v.lufs)),
        peakDb: Math.min(...counted.map((v) => v.peakDb)),
      }
    : USUAL_VOICE;

  const isNoisy = !!sound?.isNoise && to - from > LONG_NOISE_MS;
  const isAmbience = isNoisy || (!isMusic && to - from > LONG_MS);
  const isLong = isMusic || isAmbience;
  let gainDb = isAmbience ? -20 : isMusic ? -6 : -12;
  if (isHeard(sound) && isAmbience) {
    gainDb = (isHeard(under) ? under : voice).lufs - AMBIENCE_UNDER - sound.lufs;
  } else if (isHeard(sound) && isMusic) {
    // Music that already gets quieter while someone speaks needs less.
    const ducked = Math.max(...times.map((t) => duckingDb(draft.doc, t)));
    const down = times.length ? Math.max(ALONE_UNDER, MUSIC_UNDER + ducked) : ALONE_UNDER;
    gainDb = voice.lufs - down - sound.lufs;
  } else if (isHeard(sound)) {
    gainDb = Math.min(
      voice.lufs - SHORT_UNDER - sound.loudest,
      voice.peakDb - SHORT_PEAK_UNDER - sound.peakDb,
    );
  }
  // A track that a person turned down stays down.
  gainDb = Math.min(MOST_LIFT_DB, gainDb - Math.max(0, track.gainDb));
  gainDb = Math.max(-60, Math.round(gainDb * 10) / 10);

  const fadeIn = Math.min(isAmbience ? 1000 : isMusic ? 200 : 10, Math.floor(first.durationMs / 4));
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
  if (isMusic && isNoisy) {
    return " It sounds like noise, not music, so it plays very quietly. Unless the user chose this file, delete it, and tell them in one line that the video has no music. Silence is better than noise.";
  }
  if (!isHeard(sound) || levels.includes(null)) {
    const unknown = isHeard(sound) ? "a voice" : "it";
    return ` Its volume, ${gainDb}dB, is a guess, because ${unknown} could not be measured. Tell the user to listen to it.`;
  }
  if (counted.length) {
    const which = counted.length < heard.length ? "louder voice" : "voice";
    return ` Its volume is ${gainDb}dB, which keeps it under the ${which}.`;
  }
  if (isLong && !times.length && mayBeSpeech(session, from, to)) {
    return " Whether someone speaks in the video is not known. If someone does, this may be too loud: transcribe the video, then delete this and add it again.";
  }
  return "";
}

/**
 * What to tell the model when new captions make music drop under a voice that was not known before.
 * The volume itself stays, because a person may have chosen it. Only adding the music again measures
 * the voice: there may have been no transcript when the music was added.
 */
export function musicAfterCaptions(session: EditSession, after: ProjectDoc): string {
  const spoken = session.words().map((w) => (w.startMs + w.endMs) / 2);
  const music = session.doc.tracks
    .filter((t) => t.role === "music" && !t.muted)
    .flatMap((t) => t.clips.filter(isSourced));
  // A song that repeats is many clips with one volume.
  const songs = [...new Set(music.map((c) => c.assetId))].map((id) =>
    music.filter((c) => c.assetId === id),
  );
  return songs
    .map((clips) => {
      const times = spoken.filter((t) => clips.some((c) => c.startMs <= t && clipEnd(c) >= t));
      if (!times.length) return "";
      const dropIn = (doc: ProjectDoc) => Math.max(...times.map((t) => duckingDb(doc, t)));
      if (dropIn(after) >= dropIn(session.doc)) return "";
      const names = clips.map((c) => session.clips.of(c.id)).join(", ");
      return ` The music ${names} now gets quieter while someone speaks, so its volume may be wrong. Unless the user chose that volume, delete it now and add the same sound again in the same place, which sets its volume by the voice.`;
    })
    .join("");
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
  if (!isHeard(was) || !isHeard(is)) return old.gainDb;
  const louder =
    clip.durationMs > LONG_MS
      ? was.lufs - is.lufs
      : Math.min(was.loudest - is.loudest, was.peakDb - is.peakDb);
  // Rain in place of a hit goes as far down as rain that is added.
  const further =
    is.isNoise && !was.isNoise && clip.durationMs > LONG_NOISE_MS
      ? AMBIENCE_UNDER - SHORT_UNDER
      : 0;
  const change = Math.min(MOST_LIFT_DB, louder - further);
  return Math.min(24, Math.max(-60, Math.round((old.gainDb + change) * 10) / 10));
}

/** The loudest clips that speak near a sound, and moments in which its listeners hear a voice. */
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
  const gain = ({ clip, track }: (typeof all)[number]) => clip.gainDb + track.gainDb;
  // One clip for each file, because a talk is often cut into many.
  const files = new Set<string>();
  const voices = (near.length ? near : all)
    .sort((a, b) => gain(b) - gain(a) || b.clip.durationMs - a.clip.durationMs)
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

/** The music that is heard most while a sound plays. */
const loudestMusic = ({ doc }: EditSession, from: number, to: number) =>
  doc.tracks
    .filter((t) => t.role === "music" && !t.muted)
    .flatMap((track) => track.clips.filter(isSourced).map((clip) => ({ clip, track })))
    .filter(({ clip }) => !clip.muted && clip.startMs < to && clipEnd(clip) > from)
    .sort((a, b) => b.clip.gainDb + b.track.gainDb - a.clip.gainDb - a.track.gainDb)[0];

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

const isHeard = <T extends Level>(level: T | null | undefined): level is T =>
  !!level && level.lufs >= SILENT_LUFS;

/** How loud a clip is in the project. Null when it cannot be measured. */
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

/** Whether a file is a hum or noise, which nobody wants for music. */
export const isNoisy = async (session: EditSession, asset: Asset, signal: AbortSignal) =>
  !!(await listen(session, asset, 0, LISTEN_MS, signal))?.isNoise;

/** Measures a part of a file. Null when that fails. `loudest` is its loudest 0.4 seconds, in LUFS. */
async function listen(
  { services }: EditSession,
  asset: Asset,
  fromMs: number,
  lengthMs: number,
  signal: AbortSignal,
): Promise<(Level & { loudest: number; isNoise: boolean }) | null> {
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
    // The meter hears nothing shorter than 0.4 s, so silence follows. A single channel plays on
    // both sides, which is louder.
    const meter = "apad=pad_dur=0.5,ebur128=peak=true:dualmono=true:framelog=info";
    const limits = { signal: limited, timeoutMs: WAIT_MS };
    const [{ log }, noise] = await Promise.all([
      ffmpeg.run([...part, "-i", path, "-map", "0:a:0", "-af", meter, "-f", "null", "-"], limits),
      isNoise(ffmpeg, path, { ...limits, fromMs, lengthMs: Math.min(LISTEN_MS, lengthMs) }),
    ]);
    const { lufs, truePeakDb } = readMeter(log);
    const moments = [...log.matchAll(/ M:\s*(-?[\d.]+)/g)].map(([, value]) => Number(value));
    return { lufs, peakDb: truePeakDb, loudest: Math.max(lufs, ...moments), isNoise: noise };
  } catch (error) {
    signal.throwIfAborted();
    services.log.warn({ err: error, asset: asset.id }, "a sound could not be measured");
    return null;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
