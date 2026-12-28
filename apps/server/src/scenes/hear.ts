import { rm } from "node:fs/promises";
import { join } from "node:path";
import { type Clip, clipEnd, isSourced, type ProjectDoc, plain } from "@picassio/core";
import { type FilmPlan, FPS } from "@picassio/scenes";
import type { Draft } from "../agent/draft.ts";
import type { Asset } from "../assets/service.ts";
import { mixSound, type SourceFile } from "../media/mix.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { timed } from "./seen.ts";

/** Listens to a film as it lies on the timeline, for what a viewer would miss. */

const RATE = 12_000;
const EACH = RATE / FPS;
/** Quieter than this, a phone plays nothing. */
const SILENT_DB = -55;
/** A voice below this drowns. */
const VOICE_DB = -40;
/** Silence before a big moment is meant. This much is a hole, in seconds. */
const HOLE = 1.2;
/** And this much at the beginning, where people decide whether to stay. */
const LATE = 0.6;
const FRAME_MS = 1000 / FPS;
/** What speech recognition may get wrong of a line. */
const SAME_WORDS = 0.6;

export interface OnTimeline {
  doc: ProjectDoc;
  plan: Pick<FilmPlan, "seconds" | "sound">;
  /** The clips of this film. */
  placed: string[];
  library: Asset[];
}
export interface Holes {
  /** In words, what is wrong. */
  wrong: string[];
  /** Where nothing is heard, in seconds of the film. */
  silent: { from: number; to: number }[];
}

export async function hear(
  services: Services,
  whose: { ownerId: string; projectId: string },
  film: OnTimeline,
  signal: AbortSignal,
): Promise<Holes> {
  const { ffmpeg, storage, assets } = services;
  const startMs = startOf(film);
  const durationMs = Math.round(film.plan.seconds * 1000);
  const heard = film.doc.tracks.flatMap((track) =>
    track.muted ? [] : track.clips.filter((c) => c.startMs < startMs + durationMs),
  );
  const ids = new Set(heard.filter((c) => clipEnd(c) > startMs).flatMap(fileOf));
  const work = await newWork(services, "hear", whose);
  try {
    const files: Record<string, SourceFile> = {};
    for (const asset of film.library) {
      if (!ids.has(asset.id) || !asset.hasAudio || !asset.files.original) continue;
      const path = join(work, asset.id);
      await storage.getFile(assets.fileKey(asset, "original"), path, signal);
      files[asset.id] = { path, info: await ffmpeg.probe(path, { signal }) };
    }
    const tracks = film.doc.tracks.map((track) => ({
      ...track,
      clips: track.clips.filter((clip) => fileOf(clip).some((id) => files[id])),
    }));
    const to = join(work, "mix.wav");
    const doc = { ...film.doc, tracks } as ProjectDoc;
    await mixSound(ffmpeg, doc, files, { startMs, durationMs, to, signal });
    const args = ["-i", to, "-ac", "1", "-ar", String(RATE), "-f", "s16le", "pipe:1"];
    const { stdout } = await ffmpeg.run(args, { signal });
    const found = holesIn(loudIn(stdout), film.plan);
    return { ...found, wrong: [...wordsWrong(film), ...found.wrong] };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const fileOf = (clip: Clip) => (isSourced(clip) ? [clip.assetId] : []);
const itsClips = ({ doc, placed }: Pick<OnTimeline, "doc" | "placed">) =>
  doc.tracks.flatMap((track) => track.clips.filter((clip) => placed.includes(clip.id)));
const startOf = (film: OnTimeline) => Math.min(...itsClips(film).map((clip) => clip.startMs));

/** How loud each frame of the film is, in decibels. */
export function loudIn(sound: Buffer): number[] {
  const count = Math.floor(sound.length / 2 / EACH);
  return Array.from({ length: count }, (_, frame) => {
    let sum = 0;
    for (let i = frame * EACH; i < (frame + 1) * EACH; i++)
      sum += (sound.readInt16LE(i * 2) / 32768) ** 2;
    return 10 * Math.log10(sum / EACH + 1e-12);
  });
}

/** Where nothing is heard, and who is too quiet. */
export function holesIn(loud: number[], { sound }: Pick<FilmPlan, "sound">): Holes {
  const silent: Holes["silent"] = [];
  const wrong: string[] = [];
  let from = 0;
  for (let i = 0; i <= loud.length; i++) {
    if (i < loud.length && loud[i]! < SILENT_DB) continue;
    const seconds = (i - from) / FPS;
    if (seconds > (from ? HOLE : LATE)) silent.push({ from: from / FPS, to: i / FPS });
    from = i + 1;
  }
  for (const { from, to } of silent)
    wrong.push(`Nothing is heard for ${(to - from).toFixed(1)}s, from ${from.toFixed(1)}s on.`);
  for (const line of sound.lines) {
    if (!line.voice) continue;
    const [a, b] = [line.from, line.from + line.seconds].map((time) => Math.round(time * FPS));
    if (Math.max(-99, ...loud.slice(a, b)) < VOICE_DB)
      wrong.push(`"${short(line.text)}" cannot be heard.`);
  }
  return { wrong, silent };
}

/** Lines that are missing, cut off, or spoken with other words, and captions that leave words out. */
export function wordsWrong(film: OnTimeline): string[] {
  const { plan, library } = film;
  const clips = itsClips(film);
  const start = startOf(film);
  const wrong: string[] = [];
  const voiced = plan.sound.lines.filter((line) => line.voice);
  for (const line of voiced) {
    const text = short(line.text);
    const clip = clips.find(
      (one) =>
        fileOf(one)[0] === line.voice &&
        Math.abs(one.startMs - start - line.from * 1000) <= FRAME_MS,
    );
    if (!clip) wrong.push(`"${text}" is not on the timeline at ${line.from.toFixed(1)}s.`);
    else if (clip.durationMs + FRAME_MS < line.seconds * 1000)
      wrong.push(`"${text}" is cut off before its end.`);
    const told = library.find((asset) => asset.id === line.voice)?.transcript?.words;
    if (!told?.length) continue;
    const said = told.map((word) => plain(word.text));
    const known = new Set(said);
    const wanted = spokenIn(line);
    if (wanted.filter((word) => known.has(word)).length < wanted.length * SAME_WORDS)
      wrong.push(`The voice for "${text}" says something else: "${short(said.join(" "))}".`);
  }
  const shown = clips.flatMap((clip) =>
    clip.type === "caption" ? clip.words.flatMap(({ text }) => split(text)) : [],
  );
  const wanted = plan.sound.lines.flatMap(spokenIn);
  const missing = wanted.filter((word, i) => shown[i] !== word);
  if (missing.length)
    wrong.push(`The captions do not have the words that are spoken, from "${missing[0]}" on.`);
  return wrong;
}

const split = (text: string) => text.split(/\s+/).map(plain).filter(Boolean);
const spokenIn = (line: FilmPlan["sound"]["lines"][number]) =>
  timed(line).flatMap(({ text }) => split(text));
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}...` : text);

/**
 * Plays music that is shorter than its film again until the end. Answers with the new clips, or with
 * none when the silence has another reason.
 */
export function repeatMusic(draft: Draft, { plan, placed, doc }: OnTimeline, { silent }: Holes) {
  const track = doc.tracks.find((one) => one.role === "music");
  const music = track?.clips.find((clip) => placed.includes(clip.id));
  if (!track || !music || music.type !== "audio") return [];
  const all = itsClips({ doc, placed });
  const start = Math.min(...all.map((clip) => clip.startMs));
  const end = start + Math.round(plan.seconds * 1000);
  if (!silent.some(({ to }) => start + to * 1000 > clipEnd(music))) return [];
  const added: string[] = [];
  for (let at = clipEnd(music); at < end - 200; at += music.durationMs) {
    const id = `${music.id}_${added.length + 2}`;
    const durationMs = Math.min(music.durationMs, end - at);
    const free = draft.trackFor("music", at, durationMs);
    draft.do({
      type: "clip.add",
      trackId: free.id,
      clip: { ...music, id, startMs: at, durationMs },
    });
    added.push(id);
  }
  return added;
}
