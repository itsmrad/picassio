import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetRef, AudioClip, type ClipOf, newId, type ProjectDoc } from "@picassio/core";
import { type Asset, Assets } from "../assets/service.ts";
import type { FilmPhase } from "../db/schema.ts";
import { changeFilm, type Film, type Take } from "../films/store.ts";
import {
  fullnessOf,
  goTogether,
  keyName,
  type Piece,
  readPiece,
  STEP_MS,
  sameTempo,
} from "../style/measure/music.ts";
import { decode } from "../style/measure/sound.ts";
import { Draft } from "./draft.ts";
import { momentOf } from "./film-effects.ts";
import { setLevel } from "./level.ts";
import { filmEnd } from "./music.ts";
import type { EditSession } from "./session.ts";
import { sec } from "./time.ts";
import { quoted } from "./view.ts";

/** Music that follows the story of a film: each part has its passage, and parts meet on a beat. */

type WithTakes = Film & { takes: Take[] };

/** A part is at least so long. */
export const SHORTEST_PART_MS = 1500;
/** A part may begin so late and still be meant to begin with the film. */
const AT_ONCE_MS = 500;
/** So much slower or faster, nobody hears, and a beat falls on the turn. */
const MOST_PACE = 0.03;
/** The old music dies away so long after the turn, when neither piece has a beat. */
const SLOW_JOIN_MS = 1000;
/** Where two pieces do not go together, there is at least this much silence between them. */
const BREATH_MS = 150;
/** The first moments of a part tell that the story has turned. */
const TURN_MS = 1500;
const KEPT_PIECES = 30;

/** A part of the music with its place on the timeline. */
export interface Part {
  shotId: string;
  phase: FilmPhase;
  fromMs: number;
  toMs: number;
}
export type JoinKind = "first" | "goes on" | "on the beat" | "slowly" | "after a stop";
/** What is heard in a part, for the answer. */
export interface Heard extends Part {
  asset?: Asset;
  piece?: Piece;
  bpm?: number | null;
  fullness: number;
  join?: JoinKind;
}

/** Where in its file a part is. The beats of the file fall on its beginning and, if `onBeat`, on its end. */
interface Passage {
  inMs: number;
  speed: number;
  onBeat: boolean;
  /** A file that is too short begins again at `inMs` after so long, on a bar. */
  roundMs: number;
}

/** The parts in the order in which they are heard. Those whose shot is not on the timeline are left out. */
export async function partsOf(session: EditSession, film: WithTakes): Promise<Part[]> {
  const { doc } = session;
  const parts: Omit<Part, "toMs">[] = [];
  for (const { id: shotId, music = [] } of film.shots) {
    for (const phase of music) {
      const exact = await momentOf(session, doc, film.takes, shotId, phase);
      // A word that is not said any more: the story still turns in this shot.
      const at =
        typeof exact === "number" ? exact : await momentOf(session, doc, film.takes, shotId, {});
      if (typeof at === "number") parts.push({ shotId, phase, fromMs: at });
    }
  }
  parts.sort((a, b) => a.fromMs - b.fromMs);
  if (parts[0] && parts[0].fromMs < AT_ONCE_MS) parts[0].fromMs = 0;
  const end = filmEnd(doc);
  return parts.map((part, i) => ({ ...part, toMs: parts[i + 1]?.fromMs ?? end }));
}

const pieces = new Map<string, Piece>();

/** What a file is like. The last ones are remembered, because a film is changed many times. */
export async function pieceOf(
  { services }: EditSession,
  asset: Asset,
  signal: AbortSignal,
): Promise<Piece> {
  const { assets, ffmpeg, storage } = services;
  const known = pieces.get(asset.id);
  if (known) return known;
  const folder = await mkdtemp(join(tmpdir(), "picassio-music-"));
  try {
    const path = join(folder, "music");
    await storage.getFile(assets.fileKey(asset, "original"), path, signal);
    const piece = await readPiece(await decode(ffmpeg, path, signal));
    if (pieces.size >= KEPT_PIECES) pieces.delete(pieces.keys().next().value!);
    pieces.set(asset.id, piece);
    return piece;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * The passage of a piece that is as full as the story wants it, from its first moment on. `goesOnMs`
 * is where the part before stops in the same file: going on is better than a jump that wins little.
 */
export function passageFor(
  piece: Piece,
  fullness: number,
  lengthMs: number,
  goesOnMs?: number,
): Passage & { off: number } {
  const { bars, beats, bpm, fromMs, endMs } = piece;
  const steps = Math.max(1, Math.ceil((endMs - fromMs) / 500));
  const all = bars.length > 1 ? bars : Array.from({ length: steps }, (_, i) => fromMs + i * 500);
  const starts = all.filter((ms) => ms >= fromMs - STEP_MS);
  if (goesOnMs !== undefined) starts.push(goesOnMs);
  if (!starts.length) starts.push(fromMs);
  const longest = endMs - Math.min(...starts);
  // One that is too short is played again, from the place that leaves most of it.
  const needed = lengthMs <= longest ? lengthMs : longest * 0.7;
  const offOf = (ms: number) => {
    const to = Math.min(endMs, ms + lengthMs);
    const seconds = Array.from({ length: Math.max(1, Math.round((to - ms) / 1000)) }, (_, i) =>
      Math.abs(fullnessOf(piece, ms + i * 1000, Math.min(to, ms + (i + 1) * 1000)) - fullness),
    );
    const first = Math.abs(fullnessOf(piece, ms, Math.min(to, ms + TURN_MS)) - fullness);
    const all = seconds.reduce((a, b) => a + b, 0) / seconds.length;
    return all + first / 2 - (ms === goesOnMs ? 1 : 0);
  };
  const best = starts
    .filter((ms) => ms + needed <= endMs)
    .map((inMs) => ({ inMs, off: offOf(inMs) }))
    .reduce((a, b) => (b.off < a.off ? b : a), { inMs: starts[0]!, off: Number.POSITIVE_INFINITY });

  const after = beats.filter((ms) => ms > best.inMs + 1);
  const fits = best.inMs + lengthMs <= endMs;
  if (!bpm || !after.length) {
    return { ...best, speed: 1, onBeat: false, roundMs: fits ? lengthMs : endMs - best.inMs };
  }
  if (!fits) {
    const bar = (4 * 60_000) / bpm;
    const roundMs = Math.max(bar, Math.floor((endMs - best.inMs) / bar) * bar);
    return { ...best, speed: 1, onBeat: false, roundMs: Math.min(roundMs, endMs - best.inMs) };
  }
  const wanted = best.inMs + lengthMs;
  const end = after.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a));
  const speed = (end - best.inMs) / lengthMs;
  const onBeat = Math.abs(speed - 1) <= MOST_PACE && end <= endMs;
  return { ...best, speed: onBeat ? speed : 1, onBeat, roundMs: lengthMs };
}

/** A piece and the pace at which it plays in a part. */
interface Playing extends Passage {
  part: Part;
  asset: Asset;
  piece: Piece;
}
const bpmOf = ({ piece, speed }: Playing) => piece.bpm && piece.bpm * speed;

function joinOf(before: Playing | undefined, now: Playing): JoinKind {
  if (!before) return "first";
  if (now.part.phase.pause) return "after a stop";
  const isSame = before.asset.id === now.asset.id;
  const beforeEnd = before.inMs + (before.part.toMs - before.part.fromMs) * before.speed;
  if (isSame && Math.abs(now.inMs - beforeEnd) < 5) return "goes on";
  if (!isSame && !goTogether(before.piece.key, now.piece.key)) return "after a stop";
  if (before.onBeat && sameTempo(bpmOf(before), bpmOf(now))) return "on the beat";
  return before.piece.bpm || now.piece.bpm ? "after a stop" : "slowly";
}

/** Sparse music is a little lower than full music. Both are first made equally loud. */
const louder = (fullness: number) => 0.7 * fullness - 5;

/**
 * Puts the music of a film on the timeline as its shots say, and takes away what was there of it.
 * What a person did stays: a part that they deleted stays silent, and a volume that they changed is
 * changed as much again.
 */
export async function layMusic(
  session: EditSession,
  film: WithTakes,
  before: FilmPhase[],
  signal: AbortSignal,
): Promise<Heard[]> {
  const parts = await partsOf(session, film);
  const draft = new Draft(session.doc);
  const old = clipsOf(session.doc, before);
  const playing: (Playing | undefined)[] = [];
  for (const part of parts) {
    const { assetId, fullness, clipIds } = part.phase;
    const isDeleted = clipIds?.length && !clipIds.some((id) => old.some((clip) => clip.id === id));
    const asset = session.library.find(({ id, status }) => id === assetId && status === "ready");
    const lengthMs = part.toMs - part.fromMs;
    if (!asset || !fullness || isDeleted || lengthMs < SHORTEST_PART_MS) {
      playing.push(undefined);
      continue;
    }
    const piece = await pieceOf(session, asset, signal);
    const last = playing.at(-1);
    const goesOnMs =
      last?.asset.id === asset.id && last.roundMs >= last.part.toMs - last.part.fromMs
        ? last.inMs + (last.part.toMs - last.part.fromMs) * last.speed
        : undefined;
    playing.push({ part, asset, piece, ...passageFor(piece, fullness, lengthMs, goesOnMs) });
  }

  if (old.length) draft.do({ type: "clip.remove", clipIds: old.map(({ id }) => id) });
  const heard: Heard[] = [];
  const laid = new Map<FilmPhase, FilmPhase>();
  for (const [i, part] of parts.entries()) {
    const { phase, fromMs, toMs } = part;
    const now = playing[i];
    if (!now) {
      heard.push({ ...part, fullness: 0 });
      laid.set(phase, { ...phase, fromMs, toMs });
      continue;
    }
    const { asset, piece, inMs, speed } = now;
    const next = playing[i + 1];
    const join = joinOf(playing[i - 1], now);
    const end = endOf(now, next && joinOf(now, next), next?.part.phase.pause ?? 0);
    const clips = clipsFor(now, end.atMs);
    if (!draft.doc.assets[asset.id])
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
    const track = draft.trackFor("music", fromMs, end.atMs - fromMs);
    draft.do(...clips.map((clip) => ({ type: "clip.add" as const, trackId: track.id, clip })));
    const clipIds = clips.map(({ id }) => id);
    await setLevel(session, draft, asset, clipIds, signal);
    const measured = clipsOf(draft.doc, [{ ...phase, clipIds }])[0]!.gainDb;
    const mine = old.find(({ id }) => phase.clipIds?.includes(id));
    const changed = mine && phase.gainDb !== undefined ? mine.gainDb - phase.gainDb : 0;
    const gainDb = Math.round((measured + louder(phase.fullness)) * 10) / 10;
    const fadeInMs = join === "goes on" ? 0 : piece.bpm ? 20 : 300;
    draft.do(
      ...clipIds.map((clipId, c) => ({
        ...({ type: "clip.update", clipId } as const),
        patch: {
          gainDb: Math.min(24, Math.max(-60, gainDb + changed)),
          fadeInMs: c ? 0 : fadeInMs,
          fadeOutMs: c === clipIds.length - 1 ? end.fadeMs : 0,
        },
      })),
    );
    laid.set(phase, { ...phase, clipIds, gainDb, fromMs, toMs });
    const fullness = fullnessOf(piece, inMs, inMs + Math.min(now.roundMs, toMs - fromMs) * speed);
    heard.push({ ...part, asset, piece, bpm: bpmOf(now), fullness, join });
  }
  if (draft.ops.length) await session.edit("Music of the film", draft.ops);
  await changeFilm(session.services, session.options, film.name, async ({ shots }) => ({
    shots: shots.map((shot) => {
      const music = film.shots.find(({ id }) => id === shot.id)?.music;
      return music ? { ...shot, music: music.map((phase) => laid.get(phase) ?? phase) } : shot;
    }),
  }));
  return heard;
}

/** When a part stops, and how long it fades before that. */
function endOf(now: Playing, join: JoinKind | undefined, pause: number) {
  const { part, piece, inMs, speed, onBeat, roundMs } = now;
  const { fromMs, toMs } = part;
  const lengthMs = toMs - fromMs;
  const beatMs = piece.bpm && 60_000 / piece.bpm / speed;
  const left = (piece.endMs - inMs) / speed - lengthMs;
  switch (join) {
    case "goes on":
      return { atMs: toMs, fadeMs: 0 };
    case "on the beat":
    case "slowly": {
      // The new music is there at the turn. The old one dies away under it.
      const wanted = join === "slowly" ? SLOW_JOIN_MS : beatMs!;
      const tailMs = roundMs < lengthMs ? 0 : Math.max(0, Math.min(wanted, left));
      return { atMs: Math.round(toMs + tailMs), fadeMs: Math.round(tailMs || BREATH_MS) };
    }
    case "after a stop": {
      const latest = toMs - Math.max(BREATH_MS, pause * 1000);
      if (!beatMs) return { atMs: Math.max(fromMs + 500, latest), fadeMs: 400 };
      // It stops where the next beat would come.
      const first = onBeat ? toMs : fromMs;
      const beats = Math.floor((latest - first) / beatMs);
      const atMs = Math.round(first + beats * beatMs);
      return { atMs: Math.max(fromMs + 500, atMs), fadeMs: 80 };
    }
    default:
      return { atMs: toMs, fadeMs: Math.min(1500, Math.floor(lengthMs / 3)) };
  }
}

function clipsFor({ asset, inMs, speed, roundMs, part }: Playing, endMs: number) {
  const clips: ClipOf<"audio">[] = [];
  const isRound = roundMs < part.toMs - part.fromMs;
  const each = isRound ? Math.floor(roundMs) : endMs - part.fromMs;
  for (let startMs = part.fromMs; startMs < endMs; startMs += each) {
    const durationMs = Math.min(each, endMs - startMs);
    clips.push(
      AudioClip.parse({
        ...{ type: "audio", id: newId("clip"), assetId: asset.id, name: part.phase.part },
        ...{ startMs, durationMs, inMs, speed },
      }),
    );
  }
  return clips;
}

/** What is on the timeline of these parts, also when a longer film made a piece go round. */
function clipsOf(doc: ProjectDoc, phases: FilmPhase[]) {
  const ids = new Set(phases.flatMap(({ clipIds = [] }) => clipIds));
  const files = new Set(phases.flatMap(({ clipIds, assetId }) => (clipIds && assetId) || []));
  return doc.tracks
    .filter(({ role, locked }) => role === "music" && !locked)
    .flatMap(({ clips }) => clips)
    .filter(
      (c): c is ClipOf<"audio"> => c.type === "audio" && (ids.has(c.id) || files.has(c.assetId)),
    )
    .sort((a, b) => a.startMs - b.startMs);
}

/** Fits the music to the film again after its shots have changed. Nothing when it still fits. */
export async function followStory(
  session: EditSession,
  film: WithTakes,
  signal: AbortSignal,
): Promise<Heard[]> {
  const parts = await partsOf(session, film);
  const phases = film.shots.flatMap(({ music = [] }) => music);
  const had = phases.filter(({ clipIds }) => clipIds?.length);
  const isLocked = session.doc.tracks.some(
    ({ clips, locked }) =>
      locked && clips.some(({ id }) => had.some((p) => p.clipIds!.includes(id))),
  );
  const same = parts.every(
    ({ phase, fromMs, toMs }) => phase.fromMs === fromMs && phase.toMs === toMs,
  );
  const shown = new Set(parts.map(({ phase }) => phase));
  if (isLocked || !clipsOf(session.doc, had).length) return [];
  if (same && had.every((phase) => shown.has(phase))) return [];
  return layMusic(session, film, phases, signal);
}

/** Music on the timeline that does not belong to the parts of this film. */
export const otherMusic = (doc: ProjectDoc, film: Pick<Film, "shots">) => {
  const mine = new Set(
    film.shots.flatMap(({ music = [] }) => music.flatMap((p) => p.clipIds ?? [])),
  );
  return doc.tracks
    .filter(({ role, muted }) => role === "music" && !muted)
    .flatMap(({ clips }) => clips)
    .filter(({ id }) => !mine.has(id));
};

const JOINS: Record<JoinKind, string> = {
  first: "it begins",
  "goes on": "the same music goes on",
  "on the beat": "changes on the beat",
  slowly: "one fades into the other",
  "after a stop": "begins after a stop",
};
/** A change that was asked for and is smaller than this is not heard as one. */
const [ASKED_CHANGE, HEARD_CHANGE] = [3, 1];

/** What is heard, measured, for the model. */
export function sayMusic(heard: Heard[]): string {
  const lines = heard.map(({ phase, fromMs, toMs, asset, piece, bpm, fullness, join }) => {
    const { part } = phase;
    const when = `${sec(fromMs)}s to ${sec(toMs)}s, ${part}`;
    if (!asset || !join) return `${when}: silent`;
    const pace = bpm ? `${Math.round(bpm)} beats a minute` : "no clear beat";
    const key = piece?.key ? `, ${keyName(piece.key)}` : "";
    const wanted = `${fullness.toFixed(1)} of 10 full, you asked for ${phase.fullness}`;
    return `${when}: ${quoted(asset.name)}, ${JOINS[join]}, ${pace}${key}, ${wanted}`;
  });
  const flat = heard.slice(1).flatMap((now, i) => {
    const before = heard[i]!;
    if (!before.asset || !now.asset) return [];
    const asked = Math.abs(now.phase.fullness - before.phase.fullness);
    const isHeard =
      Math.abs(now.fullness - before.fullness) >= HEARD_CHANGE || !sameTempo(now.bpm!, before.bpm!);
    return asked >= ASKED_CHANGE && !isHeard ? [now.phase.part] : [];
  });
  if (flat.length)
    lines.push(
      `The music hardly changes at: ${flat.join(", ")}. Give this part a piece of its own with find.`,
    );
  return lines.join("\n");
}

/** How well a piece fits a part, from 0 to 1, also next to the piece before it. */
export function fitOf(piece: Piece, phase: FilmPhase, lengthMs: number, before?: Piece): number {
  const { off } = passageFor(piece, phase.fullness, lengthMs);
  const isPace = sameTempo(piece.bpm, phase.bpm) ? 1 : 0;
  const isKey = !before || goTogether(before.key, piece.key) ? 1 : 0;
  return 0.4 * isPace + 0.2 * isKey + 0.4 * Math.max(0, 1 - off / 6);
}
