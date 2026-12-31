import {
  type AssetRef,
  applyOps,
  CaptionStyle,
  type Clip,
  clipEnd,
  findClip,
  Op,
  type OpInput,
  overlaps,
  type ProjectDoc,
  projectDurationMs,
  type Sound,
  soundClips,
  type Track,
  type TrackRole,
  type Transition,
} from "@picassio/core";
import {
  type GraphicSpec,
  paletteFor,
  resolveTheme,
  type SpokenWord,
  type ThemeRef,
} from "@picassio/graphics";
import { shortestMs, type Timing } from "./artist.ts";
import { cameraMove } from "./camera.ts";
import { HEAD_MS, type Scene, type Shot, TAIL_MS } from "./plan.ts";

/** The narration of a scene. Without a file, the captions carry the words. */
export interface Voiced {
  asset: AssetRef | null;
  words: SpokenWord[];
  durationMs: number;
  /** Instead of `asset`: pieces of recordings, when several people speak or one goes on over a cut. */
  parts?: VoicePart[];
  /** Silence before and after. */
  headMs?: number;
  tailMs?: number;
  /** The scene lasts at least this long. */
  leastMs?: number;
}
export interface VoicePart {
  asset: AssetRef;
  /** Where it starts in the recording. */
  inMs: number;
  /** When it is heard, from the first word of the scene. */
  startMs: number;
  durationMs: number;
}

/** Everything one scene needs to stand on the timeline. */
export interface Piece {
  scene: Scene;
  /** Left out only when there is a picture. */
  graphic?: GraphicSpec;
  voiced: Voiced;
  /** Used instead of the graphic. */
  picture?: AssetRef;
  /** Heard from the start of the scene. */
  sound?: AssetRef;
  /** How it comes in, when it is not a plain cut. */
  transitionIn?: Transition;
  /** Heard when the figure of the scene lands. */
  hit?: LibrarySound;
}

/** A sound from the library, and its asset in this project. */
export interface LibrarySound {
  asset: AssetRef;
  sound: Sound;
}

export interface Look {
  captions: boolean;
  captionStyle?: CaptionStyle;
  /** Between chapters. Scenes within a chapter follow each other directly. */
  transition: Transition | null;
}

/** Captions in the letters and colours of the theme, in the room that the graphics leave free. */
export function captionStyleFor(ref: ThemeRef, canvas: { width: number; height: number }) {
  const theme = resolveTheme(ref);
  const { bg, ink, accent } = paletteFor(theme, "base");
  const wide = canvas.width > canvas.height;
  return CaptionStyle.parse({
    text: {
      font: theme.fonts.text.family,
      weight: 700,
      size: wide ? 0.05 : 0.032,
      color: ink,
      // Only seen where a caption crosses the artwork.
      stroke: { color: bg, width: 0.16 },
    },
    highlightColor: accent,
    y: wide ? 0.865 : 0.76,
    wordsPerCue: wide ? 7 : 4,
  });
}

/** Gives each scene another background than the one before, unless it continues that one. */
export function varyLooks(pieces: Piece[]): Piece[] {
  let look = 0;
  return pieces.map((piece, i) => {
    if (i && !piece.scene.continues) look++;
    return { ...piece, ...(piece.graphic && { graphic: { ...piece.graphic, look } }) };
  });
}

/** When the last figure of a scene is there, or null when none lands. */
function landingMs({ template, beats }: GraphicSpec, durationMs: number): number | null {
  if (!beats?.length) return null;
  if (template === "number")
    return Math.min(Math.max(durationMs * 0.6, durationMs - 1300), Math.max(700, beats[0]!));
  return template === "travel" ? beats.at(-1)! + 260 : null;
}

const HIT_EVERY_MS = 60_000;

/** Gives a sound to a few moments, the last ones first, because a story builds up to them. */
export function withHits(pieces: Piece[], hit: LibrarySound): Piece[] {
  let after = Number.POSITIVE_INFINITY;
  let total = 0;
  const starts = pieces.map((p) => {
    const startMs = total;
    total += timingOf(p.voiced, p.graphic).durationMs;
    return startMs;
  });
  const chosen = new Set<Piece>();
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i]!;
    if (piece.picture || !piece.graphic || landingMs(piece.graphic, 0) === null) continue;
    if (after - starts[i]! < HIT_EVERY_MS) continue;
    chosen.add(piece);
    after = starts[i]!;
  }
  return pieces.map((p) => (chosen.has(p) ? { ...p, hit } : p));
}

/** The narrator sets the length of a scene, unless its picture needs longer. */
export function timingOf(voiced: Voiced, graphic?: GraphicSpec): Timing {
  // Some providers time the last words after the end of the sound.
  const { headMs = HEAD_MS, tailMs = TAIL_MS, leastMs = 0 } = voiced;
  const at = (ms: number) => Math.min(ms, voiced.durationMs) + headMs;
  return {
    words: voiced.words.map((w) => ({
      text: w.text,
      startMs: at(w.startMs),
      endMs: at(w.endMs),
    })),
    durationMs: Math.max(
      Math.round(voiced.durationMs + headMs + tailMs),
      leastMs,
      graphic ? shortestMs(graphic) : 0,
    ),
  };
}

const TRACKS: Partial<Record<TrackRole, { kind: "visual" | "audio"; name: string }>> = {
  main: { kind: "visual", name: "Main" },
  captions: { kind: "visual", name: "Captions" },
  overlay: { kind: "visual", name: "Text" },
  voice: { kind: "audio", name: "Voice" },
  music: { kind: "audio", name: "Music" },
  sfx: { kind: "audio", name: "Effects" },
};

/** Collects operations and shows what the project looks like after them. */
class Draft {
  readonly ops: Op[] = [];
  doc: ProjectDoc;
  private readonly runId: string;

  constructor(doc: ProjectDoc, runId: string) {
    this.doc = doc;
    this.runId = runId;
  }

  add(...inputs: OpInput[]) {
    const ops = inputs.map((op) => Op.parse(op));
    this.doc = applyOps(this.doc, ops);
    this.ops.push(...ops);
  }

  /** Ids follow from the run and the scene, so the same work always gives the same project. */
  id(scene: string, part: string) {
    return `${this.runId}_${scene}_${part}`;
  }

  /** The first unlocked track for a purpose. Adds one when there is none. */
  track(role: TrackRole): string {
    const found = this.doc.tracks.find((t) => t.role === role && !t.locked);
    return found?.id ?? this.newTrack(role);
  }

  private newTrack(role: TrackRole): string {
    const first = `${this.runId}_${role}`;
    let id = first;
    for (let n = 2; this.doc.tracks.some((t) => t.id === id); n++) id = `${first}_${n}`;
    this.add({ type: "track.add", track: { id, role, ...TRACKS[role]! } });
    return id;
  }

  asset(asset: AssetRef) {
    if (!this.doc.assets[asset.id]) this.add({ type: "asset.add", asset });
  }

  place(piece: Piece, startMs: number, look: Look, transitionIn: Transition | null) {
    const { durationMs } = timingOf(piece.voiced, piece.graphic);
    this.show(piece, this.track("main"), { startMs, durationMs, transitionIn });
    this.speak(piece, startMs, look);
    this.hit(piece, startMs, durationMs);
    this.extras(piece, startMs, durationMs);
    return durationMs;
  }

  show(
    piece: Piece,
    trackId: string,
    at: { startMs: number; durationMs: number; transitionIn: Transition | null },
  ) {
    const { scene, picture } = piece;
    if (picture) this.asset(picture);
    const base = { id: this.id(scene.id, "picture"), name: scene.headline };
    const opens = !picture && !at.startMs;
    const shown = opens ? { ...piece, graphic: opened(piece.graphic!) } : piece;
    const offsetMs = opens ? OPENED_MS : 0;
    const clip = { ...pictureClip(shown, at.durationMs), offsetMs, ...base, ...at } as Clip;
    this.add({ type: "clip.add", trackId, clip });
  }

  /** The voice and the captions. A person's own clips that are in the way stay where they are. */
  speak({ scene, voiced, graphic }: Piece, startMs: number, look: Look) {
    const { words, durationMs } = timingOf(voiced, graphic);
    const { asset, parts, headMs = HEAD_MS } = voiced;
    const whole = asset && { asset, inMs: 0, startMs: 0, durationMs: asset.durationMs! };
    for (const [i, part] of (parts ?? (whole ? [whole] : [])).entries()) {
      this.asset(part.asset);
      const from = startMs + headMs + part.startMs;
      const room = durationMs - headMs - part.startMs;
      const length = Math.max(1, Math.min(room, part.durationMs));
      this.add({
        type: "clip.add",
        trackId: this.trackWithRoom("voice", from, length),
        clip: {
          type: "audio",
          id: this.id(scene.id, i ? `voice${i + 1}` : "voice"),
          name: scene.headline,
          assetId: part.asset.id,
          startMs: from,
          inMs: part.inMs,
          durationMs: length,
        },
      });
    }
    if (!look.captions) return;
    for (const [i, line] of captionLines(words).entries()) {
      const from = line[0]!.startMs;
      const length = Math.max(1, line.at(-1)!.endMs - from);
      const trackId = this.track("captions");
      if (!this.isFree(trackId, startMs + from, length)) continue;
      this.add({
        type: "clip.add",
        trackId,
        clip: {
          type: "caption",
          id: this.id(scene.id, `caption${i + 1}`),
          startMs: startMs + from,
          durationMs: length,
          words: line.map((w) => ({ ...w, startMs: w.startMs - from, endMs: w.endMs - from })),
        },
      });
    }
  }

  hit({ scene, graphic, hit }: Piece, startMs: number, durationMs: number) {
    const landsAt = hit && graphic && landingMs(graphic, durationMs);
    if (!hit || !landsAt) return;
    const { asset, sound } = hit;
    const from = Math.round(startMs + landsAt);
    const length = Math.min(sound.durationMs, asset.durationMs ?? sound.durationMs);
    const trackId = this.track("sfx");
    if (!this.isFree(trackId, from, length)) return;
    this.asset(asset);
    this.add({
      type: "clip.add",
      trackId,
      clip: {
        type: "audio",
        id: this.id(scene.id, "hit"),
        name: sound.name,
        assetId: asset.id,
        startMs: from,
        durationMs: length,
        gainDb: HIT_GAIN_DB,
      },
    });
  }

  /** The sound and the lettering of a shot. */
  extras({ scene, sound }: Piece, startMs: number, durationMs: number) {
    const text = scene.shot?.text;
    if (sound) {
      this.asset(sound);
      const length = Math.max(1, sound.durationMs ?? durationMs);
      this.add({
        type: "clip.add",
        trackId: this.trackWithRoom("sfx", startMs, length),
        clip: {
          type: "audio",
          id: this.id(scene.id, "sound"),
          name: sound.name.slice(0, 200),
          assetId: sound.id,
          startMs,
          durationMs: length,
          gainDb: SOUND_GAIN_DB,
        },
      });
    }
    if (text)
      this.add({
        type: "clip.add",
        trackId: this.trackWithRoom("overlay", startMs, durationMs),
        clip: {
          type: "text",
          id: this.id(scene.id, "text"),
          name: text,
          startMs,
          durationMs,
          text,
          transform: { y: TEXT_Y },
          style: { stroke: { color: "#000000", width: 0.1 } },
        },
      });
  }

  private isFree(trackId: string, startMs: number, durationMs: number) {
    const { clips } = this.doc.tracks.find((t) => t.id === trackId)!;
    return !clips.some((c) => overlaps(startMs, startMs + durationMs, c.startMs, clipEnd(c)));
  }

  private trackWithRoom(role: TrackRole, startMs: number, durationMs: number): string {
    const first = this.track(role);
    const mine = this.doc.tracks.filter((t) => t.role === role && !t.locked).map((t) => t.id);
    const free = [first, ...mine].find((id) => this.isFree(id, startMs, durationMs));
    return free ?? this.newTrack(role);
  }
}

/** Above the middle, away from the captions. */
const TEXT_Y = 0.2;
const SOUND_GAIN_DB = -8;

/** By then the first item of a graphic is there. */
const OPENED_MS = 800;

/** The video starts on a picture, not on an empty frame. Items still come as they are said. */
function opened(graphic: GraphicSpec): GraphicSpec {
  const beats = graphic.beats?.map((ms) => ms + OPENED_MS);
  const words = graphic.speech?.words?.map((word) => ({
    ...word,
    startMs: word.startMs + OPENED_MS,
    endMs: word.endMs + OPENED_MS,
  }));
  return {
    ...graphic,
    ...(beats && { beats }),
    ...(words && { speech: { ...graphic.speech, words } }),
  };
}

const ZOOM_IN = { shot: { camera: "Slow zoom in" } as Shot };
function pictureClip({ picture, graphic, scene }: Piece, durationMs: number) {
  if (!picture) return { type: "graphic", graphic: { ...graphic } };
  const transform = { fit: "cover" as const };
  if (picture.kind === "image") {
    // Without words about a camera, a slow zoom keeps a still picture alive.
    const about = scene.shot ? scene : ZOOM_IN;
    const keyframes = cameraMove(about, durationMs);
    return { type: "image", assetId: picture.id, transform: { ...transform, keyframes } };
  }
  // A clip that is too short plays slower.
  const speed = Math.min(1, Math.max(0.1, (picture.durationMs ?? durationMs) / durationMs));
  return { type: "video", assetId: picture.id, speed, muted: true, transform };
}

/** Felt more than heard: the narrator goes on speaking. */
const HIT_GAIN_DB = -12;

const LONGEST_LINE = 16;

/** One caption for each sentence, or part of a long one. */
export function captionLines(words: SpokenWord[]): SpokenWord[][] {
  const lines: SpokenWord[][] = [];
  let line: SpokenWord[] = [];
  for (const { text, startMs, endMs } of words) {
    line.push({ text: text.slice(0, 80), startMs, endMs });
    const ends = /[.!?…।]["'”’)]*$/.test(text) || (line.length > 8 && /[,;:]$/.test(text));
    if (ends || line.length >= LONGEST_LINE) {
      lines.push(line);
      line = [];
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

/** Puts a whole video on the timeline, after whatever is there. */
export function assemble(
  doc: ProjectDoc,
  runId: string,
  pieces: Piece[],
  look: Look,
  music?: LibrarySound,
): Op[] {
  const draft = new Draft(doc, runId);
  const from = projectDurationMs(doc);
  const captions = look.captions && draft.track("captions");
  if (captions && look.captionStyle && !from) {
    draft.add({
      type: "track.update",
      trackId: captions,
      patch: { captionStyle: look.captionStyle },
    });
  }
  const markers = [...doc.markers];
  let at = from;
  for (const [i, piece] of pieces.entries()) {
    const { scene } = piece;
    const newChapter = i > 0 && pieces[i - 1]!.scene.chapter !== scene.chapter;
    markers.push({
      id: draft.id(scene.id, "scene"),
      atMs: at,
      name: scene.headline,
      notes: scene.show,
    });
    at += draft.place(
      piece,
      at,
      look,
      // The first scene has nothing to come from.
      i ? (piece.transitionIn ?? (newChapter ? look.transition : null)) : null,
    );
  }
  draft.add({ type: "markers.set", markers });
  if (music) layMusic(draft, music, from, at);
  return draft.ops;
}

const FADE_MS = 1500;

/** Repeats the music until the video ends. Ducking keeps it under the voice. */
function layMusic(draft: Draft, { asset, sound }: LibrarySound, from: number, to: number) {
  draft.asset(asset);
  const trackId = draft.track("music");
  const clips = soundClips(sound, to - from);
  for (const [i, { startMs, inMs, durationMs }] of clips.entries()) {
    draft.add({
      type: "clip.add",
      trackId,
      clip: {
        type: "audio",
        id: draft.id("music", String(i + 1)),
        name: sound.name,
        assetId: asset.id,
        startMs: from + startMs,
        inMs,
        durationMs,
        fadeInMs: i ? 0 : 600,
        fadeOutMs: i === clips.length - 1 ? Math.min(FADE_MS, durationMs) : 0,
      },
    });
  }
}

/** Moves in one operation, at most. */
const MOVES = 1000;

/** Why a scene cannot be made again where it is, or null. `spoken`: its words change as well. */
export function blockedScene(doc: ProjectDoc, runId: string, scene: string, spoken: boolean) {
  const mine = `${runId}_${scene}_`;
  // The sound that goes with a picture is exchanged together with it.
  const isMine = ({ id }: Clip) =>
    id.startsWith(mine) && (spoken || id === `${mine}picture` || id === `${mine}hit`);
  if (!findClip(doc, `${mine}picture`)) return "is not on the timeline any more";
  return doc.tracks.some((t) => t.locked && t.clips.some(isMine)) ? "is on a locked track" : null;
}

/**
 * Exchanges scenes that were made again. Everything a person changed stays: where the pictures and
 * voices are, and every clip of their own. Scenes with new words (`spoken`) may get another length,
 * and then what comes after them moves. Scenes that a person removed or locked are left out.
 */
export function replaceScenes(
  doc: ProjectDoc,
  runId: string,
  pieces: Piece[],
  look: Look,
  spoken: string[] = [],
): { ops: Op[]; missing: string[] } {
  const draft = new Draft(doc, runId);
  const missing: string[] = [];
  for (const piece of pieces) {
    const { id } = piece.scene;
    const words = spoken.includes(id);
    if (blockedScene(draft.doc, runId, id, words)) missing.push(id);
    else exchange(draft, piece, look, words);
  }
  endMusic(draft, projectDurationMs(doc));
  return { ops: draft.ops, missing };
}

function exchange(draft: Draft, piece: Piece, look: Look, words: boolean) {
  const { id } = piece.scene;
  const { track, clip } = findClip(draft.doc, draft.id(id, "picture"))!;
  const { startMs } = clip;
  const endMs = clipEnd(clip);
  const said = saidIn(draft, id);
  // A person may have moved the picture away from its words. Then each stays in its own place.
  const together = !said[0] || (said[0].startMs >= startMs && said[0].startMs < endMs);
  const whole = words && together;
  // Sound and lettering do not depend on the picture, so they stay as the person left them.
  const withPicture = [draft.id(id, "picture"), draft.id(id, "hit")];
  const old = clipsOf(draft.doc, draft.id(id, "")).filter(
    (c) => whole || withPicture.includes(c.id),
  );
  draft.add({ type: "clip.remove", clipIds: old.map((c) => c.id) });
  const wantedMs = whole
    ? timingOf(piece.voiced, piece.graphic).durationMs
    : Math.max(clip.durationMs, piece.graphic ? shortestMs(piece.graphic) : 0);
  // A clip of the person's can keep the next scene from moving up. Then the picture stays longer.
  const durationMs = endMs - startMs + shift(draft, endMs, startMs + wantedMs - endMs);
  const transitionIn = "transitionIn" in clip ? clip.transitionIn : null;
  draft.show(piece, track.id, { startMs, durationMs, transitionIn });
  draft.hit(piece, startMs, durationMs);
  if (whole) {
    draft.speak(piece, startMs, look);
    draft.extras(piece, startMs, durationMs);
  } else if (words) sayAgain(draft, piece, look, track.id);
}

/** New words where the old ones are, away from their picture. */
function sayAgain(draft: Draft, piece: Piece, look: Look, pictures: string) {
  const old = saidIn(draft, piece.scene.id);
  const startMs = Math.max(0, old[0]!.startMs - HEAD_MS);
  const endMs = Math.max(...old.map(clipEnd));
  draft.add({ type: "clip.remove", clipIds: old.map((c) => c.id) });
  const longerMs = startMs + HEAD_MS + Math.round(piece.voiced.durationMs) - endMs;
  if (longerMs > 0) {
    const shown = draft.doc.tracks
      .find((t) => t.id === pictures)!
      .clips.find((c) => c.startMs < endMs && clipEnd(c) >= endMs);
    shift(draft, endMs, longerMs);
    // Whatever is shown there goes on until the words end.
    if (shown?.type === "graphic" || shown?.type === "image")
      draft.add({
        ...{ type: "clip.trim", clipId: shown.id, edge: "end" },
        toMs: clipEnd(shown) + longerMs,
      });
  }
  draft.speak(piece, startMs, look);
}

/** The voice and the captions of a scene, first one first. */
const saidIn = (draft: Draft, scene: string) =>
  ["voice", "caption"]
    .flatMap((part) => clipsOf(draft.doc, draft.id(scene, part)))
    .sort((a, b) => a.startMs - b.startMs);

/**
 * Ends the music with the video again. Music that did not end there was changed by a person.
 * shortcut: it can end some seconds early when a scene grew. Lay it again if people notice.
 */
function endMusic(draft: Draft, before: number) {
  const music = clipsOf(draft.doc, draft.id("music", ""));
  if (!music.length || Math.max(...music.map(clipEnd)) !== before) return;
  const others = draft.doc.tracks.filter((t) => t.role !== "music").flatMap((t) => t.clips);
  const end = Math.max(0, ...others.map(clipEnd));
  const late = music.filter((c) => c.startMs >= end);
  if (late.length) draft.add({ type: "clip.remove", clipIds: late.map((c) => c.id) });
  const last = music.filter((c) => c.startMs < end).at(-1);
  if (last?.type !== "audio") return;
  const longest = draft.doc.assets[last.assetId]!.durationMs! - last.inMs;
  const toMs = Math.min(end, last.startMs + longest);
  draft.add(
    { type: "clip.trim", clipId: last.id, edge: "end", toMs },
    { type: "clip.update", clipId: last.id, patch: { fadeOutMs: FADE_MS } },
  );
}

const unlocked = (doc: ProjectDoc) => doc.tracks.filter((t) => !t.locked);

const clipsOf = (doc: ProjectDoc, prefix: string) =>
  unlocked(doc).flatMap((t) => t.clips.filter((c) => c.id.startsWith(prefix)));

/**
 * Moves everything that starts at or after a time, except music, which does not follow scenes.
 * Says how far: clips that start earlier stay, so there may be less room than wanted.
 */
function shift(draft: Draft, fromMs: number, wantedMs: number): number {
  const room = unlocked(draft.doc)
    .filter((t) => t.role !== "music")
    .map(({ clips }) => {
      const next = Math.min(...clips.filter((c) => c.startMs >= fromMs).map((c) => c.startMs));
      return next - Math.max(0, ...clips.filter((c) => c.startMs < fromMs).map(clipEnd));
    });
  const byMs = Math.max(wantedMs, -Math.min(...room));
  if (!byMs) return 0;
  const move = (track: Track) =>
    track.clips
      .filter((c) => c.startMs >= fromMs)
      .map((c) => ({ clipId: c.id, trackId: track.id, startMs: c.startMs + byMs }));
  // The clips that move first make room for the others.
  const moves = unlocked(draft.doc)
    .filter((t) => t.role !== "music")
    .flatMap(move)
    .sort((a, b) => (byMs > 0 ? b.startMs - a.startMs : a.startMs - b.startMs));
  for (let i = 0; i < moves.length; i += MOVES)
    draft.add({ type: "clip.move", moves: moves.slice(i, i + MOVES) });
  const markers = draft.doc.markers.map((m) =>
    m.atMs >= fromMs ? { ...m, atMs: m.atMs + byMs } : m,
  );
  draft.add({ type: "markers.set", markers });
  return byMs;
}
