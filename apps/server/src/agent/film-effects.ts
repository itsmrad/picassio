import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ClipOf, clipEnd, isVisual, type ProjectDoc } from "@picassio/core";
import type { Asset } from "../assets/service.ts";
import type { FilmEffect, FilmMoment } from "../db/schema.ts";
import { type Film, madeFor, noteShot, type Take } from "../films/store.ts";
import { Draft } from "./draft.ts";
import type { EditSession } from "./session.ts";
import { sec } from "./time.ts";
import { shownOf } from "./tools/film-place.ts";

type AudioClip = ClipOf<"audio">;

/** Shorter than this, nothing is heard. */
const SHORTEST_MS = 50;
/** An ear hears how loud something is over about this time. */
const [RATE, WINDOW_MS, STEP_MS] = [8000, 30, 5];
/** The deed is the first moment that is nearly as loud as the loudest: a hit that echoes has many. */
const NEARLY = 0.7;

/** As `film.at` compares words in a page. */
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** The millisecond of the timeline at which something happens in a shot, or why there is none. */
export async function momentOf(
  { services }: EditSession,
  doc: ProjectDoc,
  takes: Take[],
  shotId: string,
  { word, nth = 1, after = 0 }: FilmMoment,
): Promise<number | string> {
  const shown = shownOf(doc, takes, shotId);
  const made = shown[0] && (await madeFor(services.database.db, shown[0].take.assetId));
  if (!made) return `Shot ${shotId} is not on the timeline. Film it with film_render first.`;
  const { words } = made;
  const said = word ? words.filter(({ text }) => plain(text) === plain(word))[nth - 1]?.from : 0;
  if (said === undefined) {
    const spoken = words.map(({ text }) => text).join(" ");
    return `Shot ${shotId} does not say "${word}"${nth > 1 ? ` ${nth} times` : ""}. Its words are: ${spoken}`;
  }
  const inMs = Math.max(0, (said + after) * 1000);
  const clips = shown.map(({ clip }) => clip);
  const clip = clips.find((c) => inMs >= c.inMs && inMs < c.inMs + c.durationMs * c.speed);
  if (!clip) return `Shot ${shotId} does not show ${sec(inMs)}s of itself: it is shorter, or cut.`;
  return Math.round(clip.startMs + (inMs - clip.inMs) / clip.speed);
}

/** Where in a file it is loudest, in milliseconds. */
export async function hitOf({ services }: EditSession, asset: Asset, signal: AbortSignal) {
  const { assets, ffmpeg, storage } = services;
  const folder = await mkdtemp(join(tmpdir(), "picassio-hit-"));
  try {
    const path = join(folder, "sound");
    await storage.getFile(assets.fileKey(asset, "original"), path, signal);
    const mono = ["-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"];
    const { stdout } = await ffmpeg.run(["-t", "60", "-i", path, "-map", "0:a:0", ...mono], {
      signal,
    });
    return loudestAt(
      new Float32Array(stdout.buffer.slice(stdout.byteOffset).slice(0, stdout.length & ~3)),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export function loudestAt(samples: Float32Array): number {
  const [window, step] = [(WINDOW_MS * RATE) / 1000, (STEP_MS * RATE) / 1000];
  const levels: number[] = [];
  for (let at = 0; at < samples.length; at += step) {
    let power = 0;
    for (const value of samples.subarray(at, at + window)) power += value * value;
    levels.push(Math.sqrt(power));
  }
  const loudest = levels.reduce((a, b) => Math.max(a, b), 0);
  const first = levels.findIndex((level) => level >= loudest * NEARLY);
  // A sudden sound begins at the end of the first window that hears it.
  return Math.round(Math.max(0, first) * STEP_MS + WINDOW_MS / 2);
}

/** The clip put so that its loudest moment is at `atMs`, inside the film. Null when nothing is left. */
export function putAt(doc: ProjectDoc, clip: AudioClip, hitMs: number, atMs: number) {
  const early = Math.max(0, hitMs - clip.inMs - atMs);
  const startMs = Math.max(0, atMs - (hitMs - clip.inMs));
  const filmEnd = Math.max(0, ...doc.tracks.flatMap((t) => t.clips.filter(isVisual).map(clipEnd)));
  const durationMs = Math.min(clip.durationMs - early, filmEnd - startMs);
  if (durationMs < SHORTEST_MS) return null;
  return { ...clip, startMs, inMs: clip.inMs + early, durationMs };
}

/** Puts a clip that is on the timeline to another time, on a track that is free then. */
export function moveClip(draft: Draft, clip: AudioClip) {
  draft.do({ type: "clip.remove", clipIds: [clip.id] });
  const track = draft.trackFor("sfx", clip.startMs, clip.durationMs);
  draft.do({ type: "clip.add", trackId: track.id, clip });
}

export const clipOf = (doc: ProjectDoc, { clipId }: FilmEffect) =>
  doc.tracks
    .filter((t) => !t.locked)
    .flatMap((t) => t.clips)
    .find((clip): clip is AudioClip => clip.id === clipId && clip.type === "audio");

/**
 * Takes the effects of these shots to where their deeds are now. Those that a person deleted stay
 * away. Returns those whose deed is gone.
 */
export async function moveEffects(
  session: EditSession,
  film: Film & { takes: Take[] },
  shotIds: string[],
): Promise<string[]> {
  const { services, options } = session;
  const lost: string[] = [];
  const draft = new Draft(session.doc);
  const changed = new Map<string, FilmEffect[]>();
  for (const { id, effects = [] } of film.shots.filter((shot) => shotIds.includes(shot.id))) {
    const kept: FilmEffect[] = [];
    for (const effect of effects) {
      const clip = clipOf(draft.doc, effect);
      if (!clip) continue;
      const at = await momentOf(session, draft.doc, film.takes, id, effect);
      const moved = typeof at === "number" ? putAt(draft.doc, clip, effect.hitMs, at) : null;
      if (moved) {
        if (moved.startMs !== clip.startMs) moveClip(draft, moved);
        kept.push(effect);
        continue;
      }
      draft.do({ type: "clip.remove", clipIds: [clip.id] });
      lost.push(`${effect.name}: ${typeof at === "string" ? at : "The film is over by then."}`);
    }
    if (kept.length < effects.length) changed.set(id, kept);
  }
  if (draft.ops.length) await session.edit("Sounds follow the film", draft.ops);
  for (const [id, effects] of changed)
    await noteShot(services, options, film.name, id, { effects });
  return lost;
}
