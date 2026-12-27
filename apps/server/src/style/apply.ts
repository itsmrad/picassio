import {
  applyOps,
  type Clip,
  captionCues,
  captionWords,
  clipEnd,
  findCleanUp,
  findClip,
  frameMs,
  type Keyframe,
  newId,
  type Op,
  type ProjectDoc,
  projectDurationMs,
  type SpokenWord,
  snapToFrame,
  spokenWords,
  type Track,
  type Transcripts,
  TransitionType,
} from "@picassio/core";
import type { CutKind, FieldKey, StyleValues } from "./fields.ts";
import { gradeFor, type PictureLook } from "./grade.ts";
import { captionStyleFor, lettering, themeFor } from "./make.ts";
import { FASTEST_ZOOM } from "./measure/motion.ts";
import { clamp, median, round } from "./measure/numbers.ts";

/** Edits a project so that it looks, moves, and sounds like a style. */

export const PARTS = [
  "pauses",
  "shots",
  "transitions",
  "color",
  "captions",
  "titles",
  "music",
] as const;
export type Part = (typeof PARTS)[number];

export interface StyleContext {
  /** Words per asset. Without them, pauses and new captions are left out. */
  transcripts?: Transcripts;
  /** How each video or picture looks before any change. Without it, colours are left alone. */
  looks?: Map<string, PictureLook>;
  /** Usual level of each asset in dB. Without it, the music's level is left alone. */
  levels?: Map<string, number>;
  /** Beats in each piece of music, timed in its file, for styles that cut on them. */
  beats?: Map<string, number[]>;
  parts?: readonly Part[];
  /** What was measured, but not clearly enough to be in the style. */
  unsure?: readonly FieldKey[];
}

/** What each part cannot do without. */
const NEEDS: Record<Part, { name: string; keys: FieldKey[] }> = {
  pauses: { name: "pauses", keys: ["voice.pauseMs"] },
  shots: { name: "shot lengths", keys: ["pace.shotMs"] },
  transitions: { name: "transitions", keys: ["cuts.mix"] },
  color: { name: "colours", keys: ["look.kind", "color.brightness", "color.saturation"] },
  captions: { name: "captions", keys: ["captions.on"] },
  titles: { name: "titles", keys: ["color.palette"] },
  music: { name: "music level", keys: ["music.on", "music.underVoiceDb"] },
};

export interface StyleEdit {
  ops: Op[];
  doc: ProjectDoc;
  /** What could not be done, and what would make it possible. For the person. */
  notes: string[];
}

export const applyStyle = (doc: ProjectDoc, style: StyleValues, context: StyleContext = {}): Op[] =>
  planStyle(doc, style, context).ops;

export function planStyle(
  doc: ProjectDoc,
  style: StyleValues,
  context: StyleContext = {},
): StyleEdit {
  const edit = new Edit(doc, style, context);
  const steps: Record<Part, () => void> = {
    pauses: () => cutPauses(edit),
    shots: () => {
      setShots(edit);
      setSlowZooms(edit);
    },
    transitions: () => setTransitions(edit),
    color: () => setColors(edit),
    captions: () => setCaptions(edit),
    titles: () => setTitles(edit),
    music: () => setMusic(edit),
  };
  const chosen = context.parts ?? PARTS;
  const unclear = (part: Part) => NEEDS[part].keys.some((key) => context.unsure?.includes(key));
  const left = PARTS.filter((part) => chosen.includes(part) && unclear(part));
  const clear = PARTS.filter((part) => chosen.includes(part) && !unclear(part));
  if (clear.includes("shots")) rejoin(edit);
  for (const part of clear) steps[part]();
  if (left.length) {
    const names = left.map((part) => NEEDS[part].name).join(", ");
    edit.notes.push(
      `Left as it was, because the videos do not show it clearly: ${names}. To change it, set it in the style yourself.`,
    );
  }
  return { ops: edit.ops, doc: edit.doc, notes: edit.notes };
}

/** Collects operations. Each step sees the project as the steps before it left it. */
class Edit {
  doc: ProjectDoc;
  readonly style: StyleValues;
  readonly context: StyleContext;
  readonly ops: Op[] = [];
  readonly notes: string[] = [];

  constructor(doc: ProjectDoc, style: StyleValues, context: StyleContext) {
    this.doc = doc;
    this.style = style;
    this.context = context;
  }
  do(...ops: Op[]) {
    this.doc = applyOps(this.doc, ops);
    this.ops.push(...ops);
  }
  update(clip: Clip, patch: Record<string, unknown>) {
    this.do({ type: "clip.update", clipId: clip.id, patch });
  }
  tracks(...roles: Track["role"][]) {
    return this.doc.tracks.filter((t) => roles.includes(t.role) && !t.locked);
  }
  get words(): SpokenWord[] {
    return spokenWords(this.doc, this.context.transcripts ?? new Map());
  }
}

// Time ----------------------------------------------------------------------------------------

/** Pauses longer than the style's longest become as long as its usual one. */
function cutPauses(edit: Edit) {
  // Speech that never stops leaves no pauses to measure.
  const nonstop = (edit.style["voice.share"] ?? 0) > 0.85;
  const usual = edit.style["voice.pauseMs"] ?? (nonstop ? 120 : undefined);
  const longest = edit.style["voice.longPauseMs"] ?? (nonstop ? 300 : undefined);
  if (usual === undefined && longest === undefined) return;
  const { words } = edit;
  if (!words.length) {
    edit.notes.push("Pauses were not changed, because the speech is not written down yet.");
    return;
  }
  if (edit.doc.tracks.some((t) => t.locked && t.clips.length)) {
    edit.notes.push("Pauses were not cut, because a locked track would fall out of step.");
    return;
  }
  const leaveMs = Math.max(100, Math.min(usual ?? 300, longest ?? 1e9));
  const pausesOverMs = Math.max(leaveMs + 100, longest ?? leaveMs * 1.8);
  const quick = pausesOverMs < 600;
  const cuts = findCleanUp(edit.doc, words, { pausesOverMs, leaveMs, fillers: quick });
  for (const { startMs, endMs } of cuts.reverse()) {
    if (endMs - startMs < projectDurationMs(edit.doc)) {
      edit.do({ type: "range.delete", startMs, endMs });
    }
  }
}

// Shots ---------------------------------------------------------------------------------------

type Shot = Extract<Clip, { type: "video" | "image" }>;
const isShot = (clip: Clip): clip is Shot => clip.type === "video" || clip.type === "image";

/** Marks the pieces a style cut a clip into, so that another style can start from the whole clip. */
const PIECE = /~\d+$/;
function pieceId(doc: ProjectDoc, clipId: string, n: number): string {
  const stem = clipId.replace(PIECE, "").slice(0, 56);
  let free = n;
  while (findClip(doc, `${stem}~${free}`)) free++;
  return `${stem}~${free}`;
}

/** Puts back together what an earlier style split. */
function rejoin(edit: Edit) {
  for (const { id } of edit.tracks("main")) {
    const track = () => edit.doc.tracks.find((t) => t.id === id)!;
    for (let i = track().clips.length - 1; i > 0; i--) {
      const [before, piece] = [track().clips[i - 1]!, track().clips[i]!];
      if (!PIECE.test(piece.id) || before.type !== "video" || piece.type !== "video") continue;
      const same = before.assetId === piece.assetId && before.speed === piece.speed;
      const next = before.inMs + before.durationMs * before.speed;
      if (!same || Math.abs(next - piece.inMs) > 3 || clipEnd(before) !== piece.startMs) continue;
      const { fadeOutMs } = piece;
      edit.do({ type: "clip.remove", clipIds: [piece.id], ripple: "none" });
      edit.update(before, { durationMs: before.durationMs + piece.durationMs, fadeOutMs });
    }
  }
}

/**
 * Splits long takes at the style's pace and changes the framing at each split, which is how one
 * take gets a rhythm. Splits go between words, after sentences when one ends nearby, or on beats.
 */
function setShots(edit: Edit) {
  const { style } = edit;
  const usual = style["pace.shotMs"];
  if (!usual) return;
  // Splitting one take makes jump cuts and punch-ins, so there are no more splits than the style has
  // of those. Its other cuts go to another shot, which takes footage that is not here.
  const jumpsPerMin = (style["cuts.jump"] ?? 0) * (60_000 / usual);
  const splitsPerMin = Math.max(2 * (style["zoom.punchesPerMin"] ?? 0), jumpsPerMin);
  const reframes = splitsPerMin >= 2;
  const allowed = 60_000 / splitsPerMin;
  const apart = allowed < usual * 1.5 ? usual : allowed;
  const closer = clamp(style["zoom.punchScale"] ?? 1.18, 1.08, 1.5);
  const totalMs = projectDurationMs(edit.doc);
  const { words } = edit;
  const beats = (style["pace.onBeat"] ?? 0) > 0.4 ? beatsOf(edit) : [];
  let tooLong = 0;

  for (const track of edit.tracks("main")) {
    for (const clip of track.clips) {
      if (clip.type !== "video" || animates(clip) || clip.durationMs < usual * 1.5) continue;
      if (clip.durationMs > usual * 3 && (!reframes || apart > usual)) tooLong++;
      if (!reframes) continue;
      const inside = (t: number) => t > clip.startMs + 300 && t < clipEnd(clip) - 300;
      const gaps = words.slice(1).flatMap((word, i) => {
        const before = words[i]!;
        const atMs = (before.endMs + word.startMs) / 2;
        return inside(atMs) ? [{ atMs, bonus: /[.?!।,]$/.test(before.text) ? 0.2 : 0 }] : [];
      });
      const places = beats.length ? beats.filter(inside).map((atMs) => ({ atMs, bonus: 0 })) : gaps;
      const times: number[] = [];
      let from = clip.startMs;
      for (let n = 0; n < 1000; n++) {
        const length = apart * paceAt(style, from / totalMs) * vary(style, n);
        const ideal = from + length;
        if (ideal > clipEnd(clip) - Math.max(300, length * 0.5)) break;
        const score = (p: (typeof places)[number]) => Math.abs(p.atMs - ideal) / length - p.bonus;
        const near = places
          .filter((p) => p.atMs > from + 300 && Math.abs(p.atMs - ideal) < length * 0.45)
          .sort((a, b) => score(a) - score(b))[0];
        from = snapToFrame(near?.atMs ?? ideal, edit.doc.canvas);
        times.push(from);
      }
      const base = clip.transform.scale;
      // From the end, so that the clip being split always keeps its id.
      times.reverse().forEach((atMs, i) => {
        const n = times.length - i;
        const newClipId = pieceId(edit.doc, clip.id, n);
        edit.do({ type: "clip.split", clipId: clip.id, atMs, newClipId });
        const scale = n % 2 ? round(base * closer) : base;
        edit.do({ type: "clip.update", clipId: newClipId, patch: { transform: { scale } } });
      });
    }
  }
  if (tooLong) {
    edit.notes.push(
      `This style changes the picture about every ${seconds(usual)}. ${tooLong === 1 ? "One shot is" : `${tooLong} shots are`} much longer: add more footage or pictures.`,
    );
  }
}

/** Beats of the music as they fall on the timeline. */
const beatsOf = ({ doc, context }: Edit): number[] =>
  doc.tracks
    .filter((t) => t.role === "music" && !t.muted)
    .flatMap((t) =>
      t.clips.flatMap((clip) =>
        clip.type === "audio"
          ? (context.beats?.get(clip.assetId) ?? [])
              .map((ms) => clip.startMs + (ms - clip.inMs) / clip.speed)
              .filter((ms) => ms >= clip.startMs && ms < clipEnd(clip))
          : [],
      ),
    );

const seconds = (ms: number) => {
  const s = round(ms / 1000, 1);
  return s === 1 ? "second" : `${s} seconds`;
};

function paceAt(style: StyleValues, part: number): number {
  return clamp(style["pace.curve"]?.[Math.min(9, Math.floor(part * 10))] ?? 1, 0.4, 2.5);
}
/** A fixed pattern of longer and shorter shots, as uneven as the style's. */
const vary = (style: StyleValues, n: number) =>
  1 + [0, 1, -0.8, 0.4, -1.1, 0.6][n % 6]! * clamp(style["pace.variety"] ?? 0.2, 0, 0.6);

/** Whether a person or an earlier step already moves this clip's size. */
const animates = (clip: Shot) => !!clip.transform.keyframes.scale?.length && !isSlowZoom(clip);

function isSlowZoom({ transform }: Shot): boolean {
  const keys = transform.keyframes.scale ?? [];
  return (
    keys.length === 2 &&
    keys[1]!.ease === "linear" &&
    keys.some((k) => Math.abs(k.value - transform.scale) < 1e-3)
  );
}

function setSlowZooms(edit: Edit) {
  const share = edit.style["zoom.driftShare"];
  if (share === undefined) return;
  const speed = clamp(edit.style["zoom.drift"] ?? 2, -FASTEST_ZOOM, FASTEST_ZOOM);
  let due = 0.5;
  for (const track of edit.tracks("main")) {
    for (const clip of track.clips) {
      if (!isShot(clip) || animates(clip)) continue;
      due += share;
      const moves = due >= 1 && clip.durationMs > 800;
      if (due >= 1) due--;
      if (!moves) {
        if (isSlowZoom(clip)) edit.update(clip, { transform: { keyframes: { scale: [] } } });
        continue;
      }
      const base = clip.transform.scale;
      const most = (1 + Math.abs(speed) / 100) ** (clip.durationMs / 1000);
      const far = round(base * Math.min(most, 1.4), 4);
      const [from, to] = speed > 0 ? [base, far] : [far, base];
      const scale: Keyframe[] = [
        { atMs: clip.offsetMs, value: from, ease: "linear" },
        { atMs: clip.offsetMs + clip.durationMs, value: to, ease: "linear" },
      ];
      edit.update(clip, { transform: { keyframes: { scale } } });
    }
  }
}

/** Shares the style's kinds of cut out evenly over the changes of scene. */
function setTransitions(edit: Edit) {
  const mix = edit.style["cuts.mix"];
  if (!mix) return;
  const kinds = Object.entries(mix) as Array<[CutKind, number]>;
  const due = new Map(kinds.map(([kind]) => [kind, 0]));
  let scenes = 0;
  for (const track of edit.tracks("main")) {
    track.clips.forEach((clip, i) => {
      const before = track.clips[i - 1];
      if (!before || clip.type === "caption" || clip.type === "audio") return;
      if (clip.startMs - clipEnd(before) > frameMs(edit.doc.canvas) || sameTake(before, clip))
        return;
      scenes++;
      for (const [kind, share] of kinds) due.set(kind, due.get(kind)! + share);
      const [kind] = [...due].sort((a, b) => b[1] - a[1])[0]!;
      due.set(kind, due.get(kind)! - 1);
      const type = TransitionType.safeParse(kind).data;
      const room = Math.min(before.durationMs, clip.durationMs) / 2;
      const length = clamp(edit.style["cuts.transitionMs"] ?? 400, 100, Math.min(2000, room));
      const transitionIn = type && room >= 100 ? { type, durationMs: Math.round(length) } : null;
      if (transitionIn || clip.transitionIn) edit.update(clip, { transitionIn });
    });
  }
  if (!scenes && (mix.cut ?? 0) < 0.7) {
    edit.notes.push(
      "This style moves between scenes with transitions, and this project has only one scene.",
    );
  }
}

/** One take with a piece taken out: a transition there would look like a mistake. */
const sameTake = (before: Clip, after: Clip) =>
  before.type === "video" &&
  after.type === "video" &&
  before.assetId === after.assetId &&
  after.inMs >= before.inMs &&
  after.inMs - (before.inMs + before.durationMs * before.speed) < 5000;

// Look ----------------------------------------------------------------------------------------

function setColors(edit: Edit) {
  const { style, context } = edit;
  if (style["color.brightness"] === undefined && style["color.saturation"] === undefined) return;
  if (style["look.kind"] === "animated" || style["look.kind"] === "screen") {
    edit.notes.push(
      "The style is drawn, so its colours go to titles and graphics, not to footage.",
    );
    return;
  }
  let unknown = 0;
  for (const track of edit.tracks("main")) {
    for (const clip of track.clips) {
      if (!isShot(clip)) continue;
      const look = context.looks?.get(clip.assetId);
      if (look) edit.update(clip, { color: gradeFor(look, style) });
      else unknown++;
    }
  }
  if (unknown)
    edit.notes.push("Some colours were not changed, because the footage was not measured.");
}

function setCaptions(edit: Edit) {
  const { style } = edit;
  const on = style["captions.on"];
  if (on === undefined) return;
  let track = edit.tracks("captions")[0];
  if (!on) {
    if (!track) return;
    if (!track.hidden) hide(edit, track, true);
    // Hidden captions still tell the renderer when to lower the music.
    if (!track.clips.length && edit.words.length && (style["music.duckDb"] ?? 0) >= 1) {
      const clips = captionCues(edit.words, 5);
      edit.do({ type: "captions.set", trackId: track.id, clips });
    }
    return;
  }
  if (!track) {
    if (edit.doc.tracks.some((t) => t.role === "captions")) {
      edit.notes.push("Captions were not changed, because their track is locked.");
      return;
    }
    const added = { id: newId("trk"), kind: "visual" as const, role: "captions" as const };
    edit.do({
      type: "track.add",
      track: {
        ...{ ...added, name: "Captions", muted: false, hidden: false, locked: false, gainDb: 0 },
        ...{ captionStyle: null, clips: [] },
      },
    });
    track = edit.tracks("captions")[0]!;
  }
  if (track.hidden) hide(edit, track, false);
  const captionStyle = captionStyleFor(style, edit.doc.canvas, track.captionStyle ?? undefined);
  edit.do({ type: "track.update", trackId: track.id, patch: { captionStyle } });
  // Captions that are there may have been corrected by hand, so their words are kept.
  const written = captionWords(edit.doc, track.id);
  const words = written.length ? written : edit.words;
  if (words.length) {
    const clips = captionCues(words, captionStyle.wordsPerCue);
    edit.do({ type: "captions.set", trackId: track.id, clips });
  } else {
    edit.notes.push("Captions appear once the speech is written down.");
  }
}

const hide = (edit: Edit, track: Track, hidden: boolean) =>
  edit.do({ type: "track.update", trackId: track.id, patch: { hidden } });

/** Titles take the style's lettering, and graphics its whole theme. */
function setTitles(edit: Edit) {
  const { style } = edit;
  if (!style["text.face"] && !style["color.palette"]) return;
  const theme = themeFor(style);
  const { family, weight } = lettering(style).title;
  for (const track of edit.tracks("main", "overlay")) {
    for (const clip of track.clips) {
      if (clip.type === "graphic") edit.update(clip, { graphic: { ...clip.graphic, theme } });
      else if (clip.type === "text" && style["text.face"]) {
        edit.update(clip, { style: { font: family, weight } });
      }
    }
  }
}

// Sound ---------------------------------------------------------------------------------------

function setMusic(edit: Edit) {
  const { style, context } = edit;
  const on = style["music.on"];
  if (on === undefined) return;
  const tracks = edit.tracks("music").filter((t) => t.clips.length);
  if (!tracks.length) {
    if (on) edit.notes.push(`This style has music${tempo(style)}. Add a track to get its sound.`);
    return;
  }
  for (const track of tracks) {
    if (track.muted === on) {
      edit.do({ type: "track.update", trackId: track.id, patch: { muted: !on } });
    }
  }
  if (!on) return;
  const dip = style["music.duckDb"];
  if (dip !== undefined) {
    const amountDb = -round(clamp(dip, 0, 40), 1);
    edit.do({ type: "project.update", ducking: { enabled: dip >= 1, amountDb } });
  }
  const below = style["music.underVoiceDb"];
  if (below === undefined) return;
  const voice = usualLevel(edit, ["voice", "main"], context.levels);
  for (const track of tracks) {
    const music = usualLevel(edit, ["music"], context.levels, track);
    if (voice === null || music === null) {
      edit.notes.push("The music's level was not changed, because the sound was not measured.");
      return;
    }
    const { enabled, amountDb } = edit.doc.audio.ducking;
    const lowered = enabled ? amountDb : 0;
    const gainDb = round(clamp(voice - below - music - lowered, -50, 12), 1);
    edit.do({ type: "track.update", trackId: track.id, patch: { gainDb } });
  }
}

const tempo = (style: StyleValues) =>
  style["music.bpm"] ? ` at about ${Math.round(style["music.bpm"])} beats a minute` : "";

/** Level in dB of the clips on these tracks. Clips in which somebody speaks count first. */
function usualLevel(
  edit: Edit,
  roles: Track["role"][],
  levels = new Map<string, number>(),
  only?: Track,
): number | null {
  const said = new Set(edit.words.map((w) => w.clipId));
  for (const role of roles) {
    const speaks = role !== "music" && said.size > 0;
    const found = edit.doc.tracks
      .filter((t) => t.role === role && !t.muted && (!only || t.id === only.id))
      .flatMap((t) =>
        t.clips.flatMap((clip) => {
          if ((clip.type !== "audio" && clip.type !== "video") || clip.muted) return [];
          if (speaks && !said.has(clip.id)) return [];
          const level = levels.get(clip.assetId);
          // The music track's own gain is what gets set, so it does not count.
          return level === undefined ? [] : [level + clip.gainDb + (only ? 0 : t.gainDb)];
        }),
      );
    if (found.length) return median(found);
  }
  return null;
}
