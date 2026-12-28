import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  applyOps,
  type CaptionStyle,
  type Clip,
  captionCues,
  captionWords,
  clipEnd,
  Ducking,
  findCleanUp,
  frameMs,
  isChosenStyle,
  type Keyframe,
  newId,
  type Op,
  type ProjectDoc,
  projectDurationMs,
  type SpokenWord,
  snapToFrame,
  spokenWords,
  TextStyle,
  type Track,
  type Transcripts,
  TransitionType,
} from "@picassio/core";
import type { CutKind, StyleValues } from "./fields.ts";
import { gradeFor, type PictureLook } from "./grade.ts";
import {
  byHand,
  isShot,
  type Look,
  type Made,
  madeAny,
  madeLook,
  remember,
  rememberLook,
  type Setting,
  sizeBefore,
  untouched,
} from "./made.ts";
import { captionStyleFor, lettering, themeFor } from "./make.ts";
import { FASTEST_ZOOM } from "./measure/motion.ts";
import { clamp, round } from "./measure/numbers.ts";
import {
  ABOUT,
  PARTS,
  type Part,
  type PartReport,
  partDistance,
  partsOf,
  readProject,
  sameTake,
  usualLevel,
} from "./parts.ts";

/** Edits a project so that it looks, moves, and sounds like a style. */

export interface StyleContext {
  /** Words per asset. Without them, pauses and new captions are left out. */
  transcripts?: Transcripts;
  /** How each video or picture looks before any change. Without it, colours are left alone. */
  looks?: Map<string, PictureLook>;
  /** Usual level of each asset in dB. Without it, the music's level is left alone. */
  levels?: Map<string, number>;
  /** Beats in each piece of music, timed in its file, for styles that cut on them. */
  beats?: Map<string, number[]>;
  /** Only these. A part that is asked for by name is also changed when the style is unsure of it. */
  parts?: readonly Part[];
  /** What was measured, but not clearly enough to be in the style. */
  guesses?: StyleValues;
  /** What styles set here before. Any other change to a clip was made by hand, and stays. */
  made?: Made;
}

export interface StyleReport {
  /** How many operations it took. */
  changes: number;
  parts: PartReport[];
  /** What could not be done, and what would make it possible. For the person. */
  notes: string[];
}

export interface StyleEdit extends Omit<StyleReport, "changes"> {
  ops: Op[];
  doc: ProjectDoc;
  /** `made` of the context, with what this edit set. */
  made: Made;
}

export const applyStyle = (doc: ProjectDoc, style: StyleValues, context: StyleContext = {}): Op[] =>
  planStyle(doc, style, context).ops;

export function planStyle(...about: Parameters<typeof planParts>): StyleEdit {
  const parts = planParts(...about);
  for (;;) {
    const { done, value } = parts.next();
    if (done) return value;
  }
}

/** The same, but a server can answer others between the parts. A long video takes a while. */
export async function planStyleInTurns(...about: Parameters<typeof planParts>): Promise<StyleEdit> {
  const parts = planParts(...about);
  for (;;) {
    const { done, value } = parts.next();
    if (done) return value;
    await setImmediate();
  }
}

function* planParts(
  doc: ProjectDoc,
  known: StyleValues,
  context: StyleContext = {},
): Generator<void, StyleEdit> {
  const guesses = context.guesses ?? {};
  const style = { ...known };
  for (const part of context.parts ?? []) {
    for (const key of ABOUT[part].needs) {
      if (style[key] === undefined) Object.assign(style, { [key]: guesses[key] });
    }
  }
  const edit = new Edit(doc, style, context);
  const steps: Record<Part, () => void> = {
    pauses: () => cutPauses(edit),
    shots: () => {
      rejoin(edit);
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
  const states = partsOf(style, guesses).filter(({ part }) => chosen.includes(part));
  const parts: PartReport[] = [];
  for (const { part, name, ready, why } of states) {
    const about = { part, name, done: null, before: null, after: null };
    if (ready) parts.push({ ...about, ...attempt(edit, part, steps[part]) });
    else parts.push({ ...about, result: "left", why });
    yield;
  }
  const unclear = states.filter((p) => !p.ready);
  if (unclear.length) {
    const names = unclear.map((p) => p.name.toLowerCase()).join(", ");
    edit.notes.push(`Not changed, because the style does not say it clearly: ${names}.`);
  }
  if (edit.kept.size) {
    const counts = new Map<string, number>();
    for (const key of edit.kept) {
      const what = KEPT[key.split(" ")[0] as Kept];
      counts.set(what, (counts.get(what) ?? 0) + 1);
    }
    const list = [...counts].map(([what, n]) => many(n, what)).join(", ");
    edit.notes.push(`Kept as you set it by hand: ${list}.`);
  }
  return { ops: edit.ops, doc: edit.doc, notes: edit.notes, parts, made: edit.made };
}

/** Changes one part, and takes it back when that did not bring the project closer to the style. */
function attempt(edit: Edit, part: Part, step: () => void) {
  const far = () => {
    const { words, context, style } = edit;
    return partDistance(part, style, readProject(edit.doc, style, { ...context, words }));
  };
  const [doc, done, made, before] = [edit.doc, edit.ops.length, { ...edit.made }, far()];
  edit.did = [];
  edit.stopped = null;
  edit.turnedOff = null;
  const kept = edit.kept.size;
  step();
  const after = far();
  const distances = { before: upTo1(before), after: upTo1(after) };
  const closer = before === null || after === null || after < before - 0.005;
  if (!closer || isDeepStrictEqual(edit.doc, doc)) {
    Object.assign(edit, { doc, made });
    edit.ops.length = done;
    // What the style never asked for goes in any case, also when the distance cannot show it.
    if (part === "shots") dropFramings(edit);
    if (part === "shots" && !edit.style["zoom.driftShare"]) setSlowZooms(edit);
  }
  if (!isDeepStrictEqual(edit.doc, doc)) {
    edit.notes.push(...edit.did);
    if (!ABOUT[part].unproven && before !== null && after !== null)
      return { result: "closer" as const, why: null, done: edit.turnedOff, ...distances };
    const did = whatChanged(doc, edit.doc) || many(edit.ops.length - done, "change");
    return { result: "changed" as const, why: null, done: did, before: null, after: null };
  }
  if (ABOUT[part].unproven) Object.assign(distances, { before: null, after: null });
  const held =
    edit.stopped ?? (edit.kept.size > kept ? "You set this by hand, so it stays." : null);
  if (held) return { result: "left" as const, why: held, ...distances };
  const further = before !== null && after !== null && after > before + 0.01;
  // Only what was measured can be said to be like the style.
  if (!further && distances.before !== null) {
    return { result: "same" as const, why: null, ...distances, after: distances.before };
  }
  const why = further
    ? "Changing it would have moved your video further from the style."
    : "Nothing was found to change.";
  return { result: "left" as const, why, ...distances };
}
const upTo1 = (far: number | null) => far && Math.min(1, far);

/** The difference in shots and titles, in words: "12 cuts added, 2 titles changed". */
function whatChanged(before: ProjectDoc, after: ProjectDoc): string {
  const shots = (doc: ProjectDoc) =>
    doc.tracks.filter((t) => t.role === "main").flatMap((t) => t.clips.filter(isShot));
  const cuts = (doc: ProjectDoc) =>
    shots(doc).map((c) => `${c.assetId} ${c.type === "video" ? c.inMs : c.id}`);
  const framings = (doc: ProjectDoc) =>
    shots(doc).flatMap((c, i, all) =>
      i && sameTake(all[i - 1]!, c) && c.transform.scale > all[i - 1]!.transform.scale * 1.05
        ? [`${c.assetId} ${c.type === "video" ? c.inMs : c.id}`]
        : [],
    );
  const zooms = (doc: ProjectDoc) =>
    shots(doc).flatMap((c) => {
      // Against the size of the shot: the same zoom in a wider framing is not another zoom.
      const moves = c.transform.keyframes.scale?.map(
        (k) => `${k.atMs}=${round(k.value / c.transform.scale, 2)}${k.ease}`,
      );
      return moves?.length ? [`${c.id} ${moves}`] : [];
    });
  const clips = (type: Clip["type"]) => (doc: ProjectDoc) =>
    doc.tracks.flatMap((t) => t.clips.filter((c) => c.type === type).map((c) => JSON.stringify(c)));
  const compare = (what: string, read: (doc: ProjectDoc) => string[]) => {
    const [was, is] = [new Set(read(before)), new Set(read(after))];
    const count = (some: Set<string>, others: Set<string>) =>
      [...some].filter((one) => !others.has(one)).length;
    return { what, added: count(is, was), removed: count(was, is) };
  };
  const cutsAndZooms = [
    compare("cut", cuts),
    compare("closer framing", framings),
    compare("slow zoom", zooms),
  ];
  const written = [compare("title", clips("text")), compare("graphic", clips("graphic"))];
  return [
    ...cutsAndZooms.flatMap(({ what, added, removed }) => [
      added && `${many(added, what)} added`,
      removed && `${many(removed, what)} removed`,
    ]),
    ...written.map(({ what, added }) => added && `${many(added, what)} changed`),
  ]
    .filter(Boolean)
    .join(", ");
}

type Kept = Setting | "piece" | Look;
const KEPT: Record<Kept, string> = {
  ...{ color: "colour", transition: "transition", zoom: "zoom", framing: "framing" },
  piece: "piece of a take",
  ...{ captions: "caption look", hidden: "hidden caption track", title: "title", theme: "graphic" },
  ...{ muted: "muted music track", level: "music level", ducking: "level of music under speech" },
};
const many = (n: number, what: string) =>
  `${n} ${n === 1 ? what : /^(piece|level) /.test(what) ? what.replace(" ", "s ") : `${what}s`}`;
const update = (clip: Clip, patch: Record<string, unknown>): Op => ({
  ...{ type: "clip.update", clipId: clip.id, patch },
});

/** Collects operations. Each step sees the project as the steps before it left it. */
class Edit {
  doc: ProjectDoc;
  readonly style: StyleValues;
  readonly context: StyleContext;
  readonly ops: Op[] = [];
  readonly notes: string[] = [];
  /** Notes on what the current part did. They go when it is taken back. */
  did: string[] = [];
  /** Why some or all of the current part stays as it is. */
  stopped: string | null = null;
  /** What the current part no longer shows or plays, and how to bring it back. */
  turnedOff: string | null = null;
  made: Made;
  private heard: { doc: ProjectDoc; words: SpokenWord[] } | null = null;
  /** What was left because it was set by hand: the setting and the clip. */
  readonly kept = new Set<string>();

  constructor(doc: ProjectDoc, style: StyleValues, context: StyleContext) {
    this.doc = doc;
    this.style = style;
    this.context = context;
    this.made = { ...context.made };
  }
  /** Many at once take far less time than one by one. */
  do(...ops: Op[]) {
    if (!ops.length) return;
    const { doc } = this;
    this.doc = applyOps(doc, ops);
    if (this.heard?.doc === doc && !ops.some(movesSpeech)) this.heard.doc = this.doc;
    this.ops.push(...ops);
  }
  /** Changes one setting of clips, and remembers that a style did. */
  set(setting: Setting, ops: Op[]) {
    this.do(...ops);
    const ids = new Set(ops.map((op) => op.type === "clip.update" && op.clipId));
    for (const clip of this.shots()) if (ids.has(clip.id)) remember(this.made, clip, setting);
  }
  shots() {
    return this.tracks("main").flatMap((t) => t.clips.filter(isShot));
  }
  /** Whether a person set this. Then it stays, and the notes say so. */
  keeps(clip: Clip, setting: Setting): boolean {
    if (!isShot(clip) || !byHand(this.made, clip, setting)) return false;
    this.kept.add(`${setting} ${clip.id}`);
    return true;
  }
  /** The same for a look: it is by hand when it is neither as it was at the start nor a style's. */
  keepsLook(look: Look, value: unknown, atStart: unknown, id = ""): boolean {
    if (isDeepStrictEqual(value, atStart) || madeLook(this.made, look, value)) return false;
    this.kept.add(`${look} ${id}`);
    return true;
  }
  /** The reason when the whole part is left, and a note when the rest of it changed. */
  stop(why: string) {
    if (this.did.includes(why)) return;
    this.did.push(why);
    this.stopped = this.stopped ? `${this.stopped} ${why}` : why;
  }
  /** Says so when there are none of the clips that a part is about, or when their track is locked. */
  look(none: string, isOne: (clip: Clip) => boolean, ...roles: Track["role"][]) {
    const tracks = this.doc.tracks.filter((t) => roles.includes(t.role) && t.clips.some(isOne));
    if (!tracks.length) this.stop(none);
    else if (tracks.some((t) => t.locked)) this.stop(LOCKED);
  }
  tracks(...roles: Track["role"][]) {
    return this.doc.tracks.filter((t) => roles.includes(t.role) && !t.locked);
  }
  /** Looked up again only after a change that moves them, because that is slow in a long video. */
  get words(): SpokenWord[] {
    if (this.heard?.doc !== this.doc) {
      const words = spokenWords(this.doc, this.context.transcripts ?? new Map());
      this.heard = { doc: this.doc, words };
    }
    return this.heard.words;
  }
}
const movesSpeech = (op: Op) =>
  !["captions.set", "project.update", "track.update", "track.add"].includes(op.type) &&
  !(op.type === "clip.update" && !("durationMs" in op.patch));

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
    edit.stop("The speech is not written down yet.");
    return;
  }
  if (edit.doc.tracks.some((t) => t.locked && t.clips.length)) {
    edit.stop("A locked track would fall out of step.");
    return;
  }
  const leaveMs = Math.max(100, Math.min(usual ?? 300, longest ?? 1e9));
  const pausesOverMs = Math.max(leaveMs + 100, longest ?? leaveMs * 1.8);
  const quick = pausesOverMs < 600;
  // Pictures under a voiceover are on the main track, and say nothing.
  const talking = new Set(words.map((w) => w.clipId));
  const placed = edit.doc.tracks
    .filter((t) => !["captions", "music"].includes(t.role))
    .flatMap((t) => t.clips.filter((c) => t.role !== "main" || !talking.has(c.id)));
  // Cutting where something begins or ends would take a piece of it.
  const holds = (from: number, to: number) =>
    placed.some((c) => {
      const [start, end] = [c.startMs, clipEnd(c)];
      const inside = start >= from && end <= to;
      return inside || (start > from && start < to) || (end > from && end < to);
    });
  const [busy, silent] = [{ count: 0 }, { count: 0 }];
  let fillers = 0;
  const cuts = findCleanUp(edit.doc, words, { pausesOverMs, leaveMs, fillers: quick }).filter(
    ({ reason, startMs, endMs, pauseMs }) => {
      const why = (pauseMs ?? endMs - startMs) > LONGEST_PAUSE_MS ? silent : busy;
      if (why === silent || holds(startMs, endMs)) {
        why.count++;
        return false;
      }
      if (reason === "filler") fillers++;
      return endMs - startMs < projectDurationMs(edit.doc);
    },
  );
  if (silent.count) {
    edit.stop(
      `${many(silent.count, "silent part")} longer than ${LONGEST_PAUSE_MS / 1000} seconds stayed, because something may be shown there.`,
    );
  }
  if (busy.count) {
    edit.stop(
      `${many(busy.count, "pause")} stayed, because a title, picture, or sound begins or ends there.`,
    );
  }
  if (fillers) edit.did.push(`${many(fillers, "filler word")} such as "uh" went too.`);
  // From the end, so that the times of the others stay right.
  edit.do(
    ...cuts.reverse().map(({ startMs, endMs }): Op => ({ type: "range.delete", startMs, endMs })),
  );
}
/** Nobody stops talking for longer without a reason, such as showing something. */
const LONGEST_PAUSE_MS = 4000;

// Shots ---------------------------------------------------------------------------------------

/** Marks the pieces a style cut a clip into, so that another style can start from the whole clip. */
const PIECE = /~\d+$/;
function pieceId(taken: Set<string>, clipId: string, n: number): string {
  const stem = clipId.replace(PIECE, "").slice(0, 56);
  let free = n;
  while (taken.has(`${stem}~${free}`)) free++;
  taken.add(`${stem}~${free}`);
  return `${stem}~${free}`;
}

/** Puts back together what an earlier style split, except pieces the person has worked on. */
function rejoin(edit: Edit) {
  const gone: string[] = [];
  const longer: Op[] = [];
  for (const { clips } of edit.tracks("main")) {
    let first = 0;
    for (let i = 1; i <= clips.length; i++) {
      const [before, piece] = [clips[i - 1]!, clips[i]];
      if (piece && goesOn(edit, before, piece)) {
        gone.push(piece.id);
        continue;
      }
      if (i - 1 > first && before.type === "video") {
        const durationMs = clipEnd(before) - clips[first]!.startMs;
        const { fadeOutMs } = before;
        longer.push(update(clips[first]!, { durationMs, fadeOutMs }));
      }
      first = i;
    }
  }
  if (gone.length) edit.do({ type: "clip.remove", clipIds: gone, ripple: "none" }, ...longer);
}

function goesOn(edit: Edit, before: Clip, piece: Clip): boolean {
  if (!PIECE.test(piece.id) || before.type !== "video" || piece.type !== "video") return false;
  const next = before.inMs + before.durationMs * before.speed;
  const joined = Math.abs(next - piece.inMs) <= 3 && clipEnd(before) === piece.startMs;
  if (!joined || before.assetId !== piece.assetId) return false;
  if (untouched(edit.made, before, piece)) return true;
  edit.kept.add(`piece ${piece.id}`);
  return false;
}

/** Splitting one take makes jump cuts and punch-ins, so it is done no more often than in the style. */
function splitsPerMinute(style: StyleValues): number {
  const jumps =
    (style["cuts.jump"] ?? 0) * (60_000 / Math.max(300, style["pace.shotMs"] ?? 60_000));
  return Math.max(2 * (style["zoom.punchesPerMin"] ?? 0), jumps);
}
const FEWEST_SPLITS = 2;

/** Takes back the closer framings of an earlier style, when this one has none. */
function dropFramings(edit: Edit) {
  if (splitsPerMinute(edit.style) >= FEWEST_SPLITS) return;
  const wide = edit.shots().flatMap((clip) => {
    const { scale: near, keyframes } = clip.transform;
    const scale = sizeBefore(edit.made, clip);
    if (scale === near || edit.keeps(clip, "zoom")) return [];
    // A slow zoom decides what shows, so it moves out as far as the shot does.
    const zoom = keyframes.scale?.map((k) => ({ ...k, value: round((k.value * scale) / near, 4) }));
    const patch = { scale, ...(zoom?.length && { keyframes: { scale: zoom } }) };
    return [update(clip, { transform: patch })];
  });
  edit.set("zoom", wide);
}

/**
 * Splits long takes at the style's pace and changes the framing at each cut inside a take, which is
 * how one take gets a rhythm. Splits go between words, after sentences when one ends nearby, or on beats.
 */
function setShots(edit: Edit) {
  const { style } = edit;
  dropFramings(edit);
  if (!style["pace.shotMs"]) return;
  edit.look(NO_FOOTAGE, isShot, "main");
  const usual = Math.max(300, style["pace.shotMs"]);
  // The style's other cuts go to another shot, which takes footage that is not here.
  const splitsPerMin = splitsPerMinute(style);
  const reframes = splitsPerMin >= FEWEST_SPLITS;
  const allowed = 60_000 / splitsPerMin;
  const apart = allowed < usual * 1.5 ? usual : allowed;
  const closer = clamp(style["zoom.punchScale"] ?? 1.18, 1.1, 1.5);
  const totalMs = projectDurationMs(edit.doc);
  const { words } = edit;
  const gaps = words.slice(1).map((word, i) => {
    const before = words[i]!;
    const bonus = /[.?!।,]$/.test(before.text) ? 0.2 : 0;
    return { atMs: (before.endMs + word.startMs) / 2, bonus };
  });
  const onBeat = (style["pace.onBeat"] ?? 0) > 0.4;
  const beats = onBeat ? beatsOf(edit).map((atMs) => ({ atMs, bonus: 0 })) : [];
  // Beats are only known for the first minutes of a song. After them, words show where to split.
  const lastBeatMs = beats.reduce((last, { atMs }) => Math.max(last, atMs), 0);
  const all = [...beats, ...gaps.filter(({ atMs }) => atMs > lastBeatMs)];
  const taken = new Set(edit.doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const splits: Op[] = [];
  const bases = new Map<string, number>();
  let tooLong = 0;

  for (const track of edit.tracks("main")) {
    // Whether the shot is closer, and since when.
    let [near, since] = [false, 0];
    for (const [i, clip] of track.clips.entries()) {
      const goesOn = i > 0 && sameTake(track.clips[i - 1]!, clip);
      // The cuts of the style's own pauses, or of the person, can come more often than it reframes.
      if (goesOn && clip.startMs - since < apart * 0.6) near = near && reframes;
      else [near, since] = [goesOn && reframes && !near, clip.startMs];
      if (
        clip.type !== "video" ||
        edit.keeps(clip, "zoom") ||
        (near && edit.keeps(clip, "framing"))
      ) {
        near = false;
        continue;
      }
      const base = sizeBefore(edit.made, clip);
      const sizes = [base, round(base * closer)];
      const scale = sizes[+near]!;
      if (scale !== clip.transform.scale) {
        splits.push(update(clip, { transform: { scale } }));
        if (near) bases.set(clip.id, base);
      }
      if (clip.durationMs < usual * 1.5) continue;
      if (clip.durationMs > usual * 3 && (!reframes || apart > usual)) tooLong++;
      if (!reframes) continue;
      const inside = (t: number) => t > clip.startMs + 300 && t < clipEnd(clip) - 300;
      const places = all.filter((p) => inside(p.atMs));
      const times: number[] = [];
      let from = clip.startMs;
      for (let n = 0; n < 1000; n++) {
        const length = apart * paceAt(style, from / totalMs) * vary(style, n);
        const ideal = from + length;
        if (ideal > clipEnd(clip) - Math.max(300, length * 0.5)) break;
        const score = (p: (typeof places)[number]) => Math.abs(p.atMs - ideal) / length - p.bonus;
        const place = places
          .filter((p) => p.atMs > from + 300 && Math.abs(p.atMs - ideal) < length * 0.45)
          .sort((a, b) => score(a) - score(b))[0];
        from = snapToFrame(place?.atMs ?? ideal, edit.doc.canvas);
        times.push(from);
      }
      const starts = near;
      if (times.length % 2) near = !near;
      since = times.at(-1) ?? since;
      // From the end, so that the clip being split always keeps its id.
      times.reverse().forEach((atMs, i) => {
        const n = times.length - i;
        const newClipId = pieceId(taken, clip.id, n);
        const isNear = n % 2 ? !starts : starts;
        const scale = sizes[+isNear]!;
        splits.push({ type: "clip.split", clipId: clip.id, atMs, newClipId });
        splits.push({ type: "clip.update", clipId: newClipId, patch: { transform: { scale } } });
        if (isNear) bases.set(newClipId, base);
      });
    }
  }
  edit.do(...splits);
  for (const clip of edit.shots()) {
    const base = bases.get(clip.id);
    if (base) remember(edit.made, clip, "framing", base);
  }
  if (tooLong) {
    edit.stop(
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

function setSlowZooms(edit: Edit) {
  // Without it, only the slow zooms of an earlier style go.
  const share = edit.style["zoom.driftShare"] ?? 0;
  const speed = clamp(edit.style["zoom.drift"] ?? 2, -FASTEST_ZOOM, FASTEST_ZOOM);
  const zooms: Op[] = [];
  let due = 0.5;
  for (const clip of edit.shots()) {
    if (edit.keeps(clip, "zoom")) continue;
    due += share;
    const moves = due >= 1 && clip.durationMs > 800;
    if (due >= 1) due--;
    if (!moves) {
      if (clip.transform.keyframes.scale?.length)
        zooms.push(update(clip, { transform: { keyframes: { scale: [] } } }));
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
    zooms.push(update(clip, { transform: { keyframes: { scale } } }));
  }
  edit.set("zoom", zooms);
}

/** Shares the style's kinds of cut out evenly over the changes of scene. */
function setTransitions(edit: Edit) {
  const mix = edit.style["cuts.mix"];
  const kinds = Object.entries(mix ?? {}) as Array<[CutKind, number]>;
  if (!mix || !kinds.length) return;
  edit.look(NO_FOOTAGE, isShot, "main");
  const changes: Op[] = [];
  const due = new Map(kinds.map(([kind]) => [kind, 0]));
  let scenes = 0;
  for (const track of edit.tracks("main")) {
    track.clips.forEach((clip, i) => {
      const before = track.clips[i - 1];
      if (!before || clip.type === "caption" || clip.type === "audio") return;
      if (clip.startMs - clipEnd(before) > frameMs(edit.doc.canvas) || sameTake(before, clip))
        return;
      scenes++;
      if (edit.keeps(clip, "transition")) return;
      for (const [kind, share] of kinds) due.set(kind, due.get(kind)! + share);
      const [kind] = [...due].sort((a, b) => b[1] - a[1])[0]!;
      due.set(kind, due.get(kind)! - 1);
      const type = TransitionType.safeParse(kind).data;
      const room = Math.min(before.durationMs, clip.durationMs) / 2;
      const length = clamp(edit.style["cuts.transitionMs"] ?? 400, 100, Math.min(2000, room));
      const transitionIn = type && room >= 100 ? { type, durationMs: Math.round(length) } : null;
      if (transitionIn || clip.transitionIn) changes.push(update(clip, { transitionIn }));
    });
  }
  edit.set("transition", changes);
  if (!scenes && edit.shots().length && (mix.cut ?? 0) < 0.7) {
    edit.stop(
      "This style moves between scenes with transitions, and this project has only one scene.",
    );
  }
}

// Look ----------------------------------------------------------------------------------------

function setColors(edit: Edit) {
  const { style, context } = edit;
  if (style["look.kind"] === "animated" || style["look.kind"] === "screen") {
    edit.stop("The style is drawn, so its colours go to titles and graphics, not to footage.");
    return;
  }
  if (style["color.brightness"] === undefined && style["color.saturation"] === undefined) {
    edit.stop("The style does not say how light or colourful its footage is.");
    return;
  }
  edit.look(NO_FOOTAGE, isShot, "main");
  let unknown = 0;
  const grades: Op[] = [];
  for (const clip of edit.shots()) {
    if (edit.keeps(clip, "color")) continue;
    const look = context.looks?.get(clip.assetId);
    if (look) grades.push(update(clip, { color: gradeFor(look, style) }));
    else unknown++;
  }
  edit.set("color", grades);
  if (unknown) edit.stop("Some colours stay, because the footage was not measured.");
}

function setCaptions(edit: Edit) {
  const { style, doc } = edit;
  const on = style["captions.on"];
  if (on === undefined) return;
  let track = edit.tracks("captions")[0];
  if (!track && doc.tracks.some((t) => t.role === "captions" && (on || !t.hidden))) {
    edit.stop("Their track is locked.");
    return;
  }
  const yours = (look: CaptionStyle | null) =>
    !!look && isChosenStyle(look) && edit.keepsLook("captions", look, null);
  if (!on) {
    if (!track || track.hidden || (track.clips.length && yours(track.captionStyle))) return;
    hide(edit, track, true);
    edit.turnedOff = `Your captions are hidden, as in the style. "Show ${track.name}" in the timeline brings them back.`;
    return;
  }
  if (!track) {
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
  if (track.hidden) {
    if (edit.keepsLook("hidden", true, false)) return;
    hide(edit, track, false);
  }
  const keep = yours(track.captionStyle);
  if (keep && track.clips.length) return;
  const captionStyle = keep
    ? track.captionStyle!
    : captionStyleFor(style, edit.doc.canvas, track.captionStyle ?? undefined);
  if (!keep) {
    edit.do({ type: "track.update", trackId: track.id, patch: { captionStyle } });
    rememberLook(edit.made, "captions", edit.tracks("captions")[0]!.captionStyle);
  }
  // Captions that are there may have been corrected by hand, so their words are kept.
  const written = captionWords(edit.doc, track.id);
  const words = written.length ? written : edit.words;
  if (words.length) {
    let { wordsPerCue } = captionStyle;
    let clips = captionCues(words, wordsPerCue);
    while (clips.length > MOST_CAPTIONS && wordsPerCue < 12) {
      clips = captionCues(words, ++wordsPerCue);
    }
    if (wordsPerCue > captionStyle.wordsPerCue) {
      edit.did.push(`This video is long, so captions show up to ${wordsPerCue} words at a time.`);
    }
    edit.do({ type: "captions.set", trackId: track.id, clips: clips.slice(0, MOST_CAPTIONS) });
  } else {
    edit.stop("Captions appear once the speech is written down.");
  }
}

/** As many as one operation takes. */
const MOST_CAPTIONS = 5000;

function hide(edit: Edit, track: Track, hidden: boolean) {
  edit.do({ type: "track.update", trackId: track.id, patch: { hidden } });
  if (hidden) rememberLook(edit.made, "hidden", true);
}

const NO_FOOTAGE = "There is no footage yet.";
const LOCKED = "What is on a locked track stays as it is.";

/** Titles take the style's lettering, and graphics its whole theme. */
function setTitles(edit: Edit) {
  const { style } = edit;
  if (!style["text.face"] && !style["color.palette"]) return;
  const isWritten = ({ type }: Clip) => type === "text" || type === "graphic";
  edit.look("There are no titles or graphics yet.", isWritten, "main", "overlay");
  const theme = themeFor(style);
  const { family, weight } = lettering(style).title;
  const clips = edit.tracks("main", "overlay").flatMap((t) => t.clips);
  const plain = TextStyle.parse({});
  // New graphics take the theme of the others. So after a style, another built-in theme is by hand.
  const themed = madeAny(edit.made, "theme");
  const before: unknown[] = [];
  const ops = clips.flatMap((clip) => {
    if (clip.type === "graphic") {
      const now = clip.graphic.theme;
      const atStart = typeof now === "string" && !themed ? now : null;
      if (edit.keepsLook("theme", now, atStart, clip.id)) return [];
      before.push(now);
      return [update(clip, { graphic: { ...clip.graphic, theme } })];
    }
    if (clip.type !== "text") return [];
    if (!style["text.face"]) {
      edit.stop("The style does not say what lettering its titles have.");
      return [];
    }
    const now = [clip.style.font, clip.style.weight];
    if (edit.keepsLook("title", now, [plain.font, plain.weight], clip.id)) return [];
    return [update(clip, { style: { font: family, weight } })];
  });
  edit.do(...ops);
  rememberLook(edit.made, "title", [family, weight]);
  // The themes from before come back when the person undoes this style, and are not by hand then.
  if (before.length) for (const one of [...before, theme]) rememberLook(edit.made, "theme", one);
}

// Sound ---------------------------------------------------------------------------------------

function setMusic(edit: Edit) {
  const { style, context } = edit;
  const on = style["music.on"];
  if (on === undefined) {
    edit.stop("The style does not say whether it has music.");
    return;
  }
  const all = edit.doc.tracks.filter((t) => t.role === "music" && t.clips.length);
  const tracks = all.filter((t) => !t.locked);
  if (all.some((t) => t.locked && (on || !t.muted))) edit.stop(LOCKED);
  if (!tracks.length) {
    if (on && !all.length)
      edit.stop(`This style has music${tempo(style)}. Add a track to get its sound.`);
    return;
  }
  for (const { id, muted, name } of tracks) {
    if (muted !== on || edit.keepsLook("muted", muted && id, false, id)) continue;
    edit.do({ type: "track.update", trackId: id, patch: { muted: !on } });
    if (on) continue;
    rememberLook(edit.made, "muted", id);
    edit.turnedOff = `Your music is off, as in the style. "Unmute ${name}" in the timeline brings it back.`;
  }
  const heard = edit.tracks("music").filter((t) => t.clips.length && !t.muted);
  if (!on || !heard.length) return;
  const dip = style["music.duckDb"];
  const ducks = ({ enabled, amountDb }: Ducking) => [enabled, amountDb];
  const now = ducks(edit.doc.audio.ducking);
  if (dip !== undefined && !edit.keepsLook("ducking", now, ducks(Ducking.parse({})))) {
    const amountDb = -round(clamp(dip, 0, 40), 1);
    edit.do({ type: "project.update", ducking: { enabled: dip >= 1, amountDb } });
    rememberLook(edit.made, "ducking", [dip >= 1, amountDb]);
    // Captions tell the renderer when to lower the music, also when nobody sees them.
    const [captions] = edit.tracks("captions");
    if (dip >= 1 && captions && !captions.clips.length && edit.words.length) {
      if (!captions.hidden) hide(edit, captions, true);
      const clips = captionCues(edit.words, 5).slice(0, MOST_CAPTIONS);
      edit.do({ type: "captions.set", trackId: captions.id, clips });
    }
  }
  const below = style["music.underVoiceDb"];
  if (below === undefined) return;
  const voice = usualLevel(edit.doc, edit.words, ["voice", "main"], context.levels);
  for (const track of heard) {
    if (edit.keepsLook("level", track.gainDb, 0, track.id)) continue;
    const music = usualLevel(edit.doc, edit.words, ["music"], context.levels, track);
    if (voice === null || music === null) {
      edit.stop("The music's level stays, because the sound was not measured.");
      return;
    }
    const { enabled, amountDb } = edit.doc.audio.ducking;
    const lowered = enabled ? amountDb : 0;
    const gainDb = round(clamp(voice - below - music - lowered, -50, 12), 1);
    edit.do({ type: "track.update", trackId: track.id, patch: { gainDb } });
    rememberLook(edit.made, "level", gainDb);
  }
}

const tempo = (style: StyleValues) =>
  style["music.bpm"] ? ` at about ${Math.round(style["music.bpm"])} beats a minute` : "";
