import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Clip,
  clipEnd,
  frameMs,
  isSourced,
  maxDurationMs,
  newId,
  type OpInput,
  type ProjectDoc,
  SOUNDS,
  type SourcedClip,
  snapToFrame,
} from "@picassio/core";
import { type Asset, soundFiles } from "../assets/service.ts";
import { decode, findBeats, heardFrom } from "../style/measure/sound.ts";
import type { Draft } from "./draft.ts";
import type { EditSession } from "./session.ts";

/** Keeps music and picture together: cuts fall on beats, and the music ends with the film. */

/** A cut is never moved further than this, or half a beat. */
const FURTHEST_MS = 400;
/** With a voice over the pictures, they have to stay with what is said. */
const FURTHEST_UNDER_VOICE_MS = 120;
/** No picture gets shorter than this. */
const SHORTEST_MS = 400;
/** What starts or ends this close to a cut, or to the end, belongs to it. */
const TOGETHER_MS = 50;

export interface OnBeat {
  cuts: number;
  /** How many cuts are on a beat now. */
  on: number;
  moved: number;
  /** Cuts that stay because somebody speaks across them. */
  spoken: number;
}

/** Where a file goes round when it repeats: some of the app's music says it, any other is played whole. */
const loopOf = (asset: Pick<Asset, "files"> | undefined, endMs: number) =>
  SOUNDS.find((s) => soundFiles(s).original === asset?.files.original)?.loop ?? {
    startMs: 0,
    endMs,
  };

/** Beats of all music that is heard, on the timeline, in order. */
export async function beatsOf(
  session: EditSession,
  doc: ProjectDoc,
  signal: AbortSignal,
): Promise<number[]> {
  const read = new Map<string, number[]>();
  const beats: number[] = [];
  const music = doc.tracks.filter((t) => t.role === "music" && !t.muted).flatMap((t) => t.clips);
  for (const clip of music.filter(isSourced)) {
    const asset = session.library.find((a) => a.id === clip.assetId);
    if (clip.muted || !asset) continue;
    if (!read.has(asset.id)) read.set(asset.id, (await readMusic(session, asset, signal)).beats);
    const toMs = clip.inMs + clip.durationMs * clip.speed;
    const heard = read.get(asset.id)!.filter((ms) => ms >= clip.inMs && ms < toMs);
    beats.push(...heard.map((ms) => clip.startMs + (ms - clip.inMs) / clip.speed));
  }
  return beats.sort((a, b) => a - b);
}

/** The beats of a file, and where in it something is heard first. */
export async function readMusic(
  { services }: EditSession,
  asset: Asset,
  signal: AbortSignal,
): Promise<{ beats: number[]; fromMs: number }> {
  const { assets, ffmpeg, storage } = services;
  if (!asset.files.original) return { beats: [], fromMs: 0 };
  const folder = await mkdtemp(join(tmpdir(), "picassio-beats-"));
  try {
    const path = join(folder, "music");
    await storage.getFile(assets.fileKey(asset, "original"), path, signal);
    const samples = await decode(ffmpeg, path, signal);
    return { beats: await findBeats(samples), fromMs: heardFrom(samples) };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Where in its file music should begin, so that beats fall on the cuts, which stay where they are. */
export function startOnBeat(all: number[], cutsMs: number[], fromMs = 0): number {
  const beats = all.filter((ms) => ms >= fromMs);
  if (beats.length < 2) return fromMs;
  const away = (ms: number) => Math.min(...beats.map((beat) => Math.abs(beat - ms)));
  const moments = [0, ...cutsMs];
  let best = { startMs: fromMs, off: Number.POSITIVE_INFINITY };
  // Later than one bar, the same places come again.
  for (let startMs = fromMs; startMs <= beats[Math.min(4, beats.length - 1)]!; startMs += 10) {
    const off = moments.reduce((sum, ms) => sum + away(ms + startMs), 0);
    if (off < best.off - 0.001) best = { startMs, off };
  }
  return best.startMs;
}

/** Where one main clip ends and the next begins. */
export function cutsOf(doc: ProjectDoc): number[] {
  const clips = doc.tracks.find((t) => t.role === "main")?.clips ?? [];
  return clips.slice(1).flatMap((c, i) => (clipEnd(clips[i]!) === c.startMs ? [c.startMs] : []));
}

/**
 * Moves the cuts of a film onto beats. One picture at the cut gives what the other takes, so the film
 * stays as long as it was and everything else stays where it is.
 */
export function cutsOnBeat(session: EditSession, draft: Draft, beats: number[]): OnBeat {
  const { canvas, assets } = draft.doc;
  const track = draft.doc.tracks.find((t) => t.role === "main");
  const cuts = cutsOf(draft.doc);
  const result: OnBeat = { cuts: cuts.length, on: 0, moved: 0, spoken: 0 };
  if (!track || track.locked || !beats.length) return result;
  const talking = new Set(session.words().map((w) => w.clipId));
  const voices = draft.doc.tracks
    .filter((t) => t.role === "voice" && !t.muted)
    .flatMap((t) => t.clips.filter((c) => c.type === "audio" && !c.muted));

  for (const cutMs of cuts) {
    const beat = beats.reduce((best, at) =>
      Math.abs(at - cutMs) < Math.abs(best - cutMs) ? at : best,
    );
    if (Math.abs(beat - cutMs) <= frameMs(canvas)) {
      result.on++;
      continue;
    }
    const main = draft.doc.tracks.find((t) => t.id === track.id)!.clips;
    const index = main.findIndex((c) => c.startMs === cutMs);
    const [last, next] = [main[index - 1]!, main[index]!];
    if (talking.has(last.id) || talking.has(next.id)) {
      result.spoken++;
      continue;
    }
    const by = snapToFrame(beat, canvas) - cutMs;
    const isUnderVoice = voices.some((c) => c.startMs < cutMs + 500 && clipEnd(c) > cutMs - 500);
    if (Math.abs(by) > (isUnderVoice ? FURTHEST_UNDER_VOICE_MS : FURTHEST_MS)) continue;

    // Text, pictures on top, and effects that belong to the cut go with it.
    const near = (ms: number) => Math.abs(ms - cutMs) <= TOGETHER_MS;
    const over = draft.doc.tracks.filter((t) => t.role === "overlay" && !t.locked);
    const effects = draft.doc.tracks
      .filter((t) => t.role === "sfx" && !t.locked)
      .flatMap((t) => t.clips.filter((c) => near(c.startMs) && isFree(t.clips, c, by)));
    const ending = [last, ...over.flatMap((t) => t.clips.filter((c) => near(clipEnd(c))))];
    const starting = [next, ...over.flatMap((t) => t.clips.filter((c) => near(c.startMs)))];
    const canEnd = (clip: Clip) => {
      const most = maxDurationMs(clip, "assetId" in clip ? assets[clip.assetId] : undefined);
      return clip.durationMs + by >= SHORTEST_MS && (by < 0 || clip.durationMs + by <= most);
    };
    const canStart = (clip: Clip) =>
      clip.durationMs - by >= SHORTEST_MS && (!isSourced(clip) || clip.inMs + by * clip.speed >= 0);
    if (!ending.every(canEnd) || !starting.every(canStart)) continue;

    const ends = ending.map((clip) => update(clip, lasting(clip, clip.durationMs + by)));
    const starts = starting.map((clip) =>
      update(clip, {
        startMs: clip.startMs + by,
        ...lasting(clip, clip.durationMs - by),
        // A video goes on where it would have been. Everything else begins with its beginning.
        ...(isSourced(clip) && { inMs: clip.inMs + by * clip.speed }),
      }),
    );
    // Whoever gives way goes first, because clips never overlap.
    draft.do(...(by > 0 ? [...starts, ...ends] : [...ends, ...starts]));
    draft.do(...effects.map((clip) => update(clip, { startMs: clip.startMs + by })));
    result.moved++;
    result.on++;
  }
  return result;
}

const update = (clip: Clip, patch: Record<string, unknown>) => ({
  type: "clip.update" as const,
  clipId: clip.id,
  patch,
});

/** A slow zoom that ended with its picture still does, so nothing stands still before the cut. */
function lasting(clip: Clip, durationMs: number): Record<string, unknown> {
  if (!("transform" in clip)) return { durationMs };
  const [was, is] = [clip.offsetMs + clip.durationMs, clip.offsetMs + durationMs];
  const changed = Object.entries(clip.transform.keyframes).flatMap(([name, frames]) => {
    const last = frames?.at(-1);
    if (!last || Math.abs(last.atMs - was) > TOGETHER_MS) return [];
    return [[name, [...frames!.slice(0, -1).filter((f) => f.atMs < is), { ...last, atMs: is }]]];
  });
  if (!changed.length) return { durationMs };
  return { durationMs, transform: { keyframes: Object.fromEntries(changed) } };
}

const isFree = (all: Clip[], clip: Clip, by: number) =>
  clip.startMs + by >= 0 &&
  all.every(
    (c) => c.id === clip.id || c.startMs >= clipEnd(clip) + by || clipEnd(c) <= clip.startMs + by,
  );

/** What to tell the model. */
export function sayOnBeat({ cuts, on, spoken }: OnBeat): string {
  const rest = cuts - on - spoken;
  const why = [
    spoken && `${spoken} stay because somebody speaks there`,
    rest && `${rest} had no room to move`,
  ].filter(Boolean);
  return `${on} of ${cuts} cuts are on a beat of the music${why.length ? `; ${why.join(", ")}` : ""}.`;
}

/** Where the pictures, texts, and voices end. */
export const filmEnd = (doc: ProjectDoc) =>
  Math.max(
    0,
    ...doc.tracks
      .filter((t) => t.role !== "music" && t.role !== "sfx")
      .flatMap((t) => t.clips.map(clipEnd)),
  );

/** Whether some music ends together with the film. */
export const endsTogether = (doc: ProjectDoc) => endingMusic(doc).length > 0;

function endingMusic(doc: ProjectDoc) {
  const end = filmEnd(doc);
  if (!end) return [];
  return doc.tracks
    .filter((t) => t.role === "music" && !t.locked)
    .flatMap((track) => {
      const clip = track.clips.at(-1);
      if (!clip || !isSourced(clip) || Math.abs(clipEnd(clip) - end) > TOGETHER_MS) return [];
      return [{ clip, track }];
    });
}

/**
 * Music that ended with the film still does after an edit made the film longer or shorter. Music that
 * the edit itself changed is left alone.
 */
export function followFilm(
  { library }: EditSession,
  before: ProjectDoc,
  after: ProjectDoc,
): OpInput[] {
  const endMs = filmEnd(after);
  return endingMusic(before).flatMap(({ clip: was, track }): OpInput[] => {
    const now = after.tracks.find((t) => t.id === track.id);
    const clip = now?.clips.at(-1);
    if (!clip || !isSourced(clip) || clip.id !== was.id || now!.locked) return [];
    if (clipEnd(clip) !== clipEnd(was) || clipEnd(clip) === endMs) return [];
    const wanted = endMs - clip.startMs;
    if (wanted < SHORTEST_MS) return [];
    const asset = library.find((a) => a.id === clip.assetId);
    const [first, ...more] = goingRound(
      clip,
      wanted,
      after.assets[clip.assetId]?.durationMs,
      asset,
    );
    if (first!.durationMs === clip.durationMs && !more.length) return [];
    const fadeOutMs = clip.fadeOutMs;
    return [
      update(clip, { durationMs: first!.durationMs, fadeOutMs: more.length ? 0 : fadeOutMs }),
      ...more.map((next, i) => ({
        type: "clip.add" as const,
        trackId: track.id,
        clip: {
          ...{ ...clip, ...next, id: newId("clip"), startMs: clip.startMs + next.startMs },
          ...{ fadeInMs: 0, fadeOutMs: i === more.length - 1 ? fadeOutMs : 0 },
        },
      })),
    ];
  });
}

/** The parts of a file that play it from where a clip begins, again and again, for so long. */
function goingRound(
  { inMs, speed }: SourcedClip,
  wantedMs: number,
  fileMs: number | null | undefined,
  asset: Asset | undefined,
) {
  const end = fileMs ?? inMs + wantedMs * speed;
  const loop = loopOf(asset, end);
  const parts: { startMs: number; inMs: number; durationMs: number }[] = [];
  let from = inMs;
  for (let startMs = 0; startMs < wantedMs; from = loop.startMs) {
    const left = wantedMs - startMs;
    // The last round may use the ending after the loop.
    const rest = (end - from) / speed;
    const isLast = left <= rest || from >= loop.endMs;
    const durationMs = Math.floor(Math.min(left, isLast ? rest : (loop.endMs - from) / speed));
    if (durationMs < 1) break;
    parts.push({ startMs, inMs: from, durationMs });
    startMs += durationMs;
  }
  return parts;
}
