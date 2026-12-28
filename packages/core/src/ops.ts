import { freeze, produce } from "immer";
import { z } from "zod";
import { isTall, newCaptionStyle } from "./caption-style.ts";
import {
  AssetRef,
  Canvas,
  CaptionClip,
  CaptionStyle,
  type CaptionWord,
  Clip,
  Ducking,
  MAX_CLIPS,
  MAX_MARKERS,
  MAX_MS,
  MAX_TRACKS,
  Marker,
  ProjectDoc,
  Track,
  TrackRole,
} from "./schema.ts";
import {
  clipEnd,
  findClip,
  graphicLengthMs,
  isFree,
  isSourced,
  isVisual,
  maxDurationMs,
  mergeRanges,
  type SourcedClip,
} from "./timeline.ts";

export { freeze };

/**
 * Every change to a project is one of these operations. They refer to things by id, so an operation
 * made against a slightly older revision usually still means the same thing on a newer one.
 * Applying one is deterministic: random ids come with the operation, and ids for pieces created by
 * cutting are derived from the document, so client and server get the same result.
 */

const id = z.string().min(1).max(64);
const at = z.number().int().min(0).max(86_400_000);
const Ripple = z
  .enum(["none", "track", "all"])
  .default("none")
  .describe("Close or open the gap: on no track, on this track, or on every unlocked track");

const Overwrite = z
  .boolean()
  .default(false)
  .describe("Cut away whatever is in the way. Otherwise a collision is an error");

/**
 * One edit must not keep the server busy for long. An hour with captions needs about 5000 operations,
 * and the pauses of a talk of two hours about 2400.
 */
export const MAX_OPS = 10_000;
export const TOO_MANY_OPS = "That is too much for one edit. Do it in smaller parts.";

export const Op = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("project.update"),
    canvas: Canvas.partial().strict().optional(),
    masterGainDb: z.number().min(-60).max(24).optional(),
    ducking: z
      .strictObject({
        enabled: z.boolean(),
        amountDb: Ducking.shape.amountDb.unwrap(),
        attackMs: Ducking.shape.attackMs.unwrap(),
        releaseMs: Ducking.shape.releaseMs.unwrap(),
      })
      .partial()
      .optional(),
  }),
  z.strictObject({ type: z.literal("asset.add"), asset: AssetRef }),
  z.strictObject({ type: z.literal("asset.remove"), assetId: id }),
  z.strictObject({
    type: z.literal("track.add"),
    track: Track,
    index: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    type: z.literal("track.update"),
    trackId: id,
    patch: z
      .strictObject({
        name: z.string().max(100),
        role: TrackRole,
        muted: z.boolean(),
        hidden: z.boolean(),
        locked: z.boolean(),
        gainDb: z.number().min(-60).max(24),
        captionStyle: CaptionStyle.nullable(),
      })
      .partial(),
  }),
  z.strictObject({ type: z.literal("track.move"), trackId: id, index: z.number().int().min(0) }),
  z.strictObject({ type: z.literal("track.remove"), trackId: id }),
  z.strictObject({
    type: z.literal("clip.add"),
    trackId: id,
    clip: Clip,
    ripple: Ripple,
    overwrite: Overwrite,
  }),
  z.strictObject({
    type: z.literal("clip.update"),
    clipId: id,
    /** Fields of the clip to change. Nested objects are merged, arrays are replaced. */
    patch: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    type: z.literal("clip.move"),
    moves: z
      .array(z.strictObject({ clipId: id, trackId: id, startMs: at }))
      .min(1)
      .max(5000),
    overwrite: Overwrite,
  }),
  z.strictObject({
    type: z.literal("clip.reorder"),
    clipId: id,
    index: z.number().int().min(0),
  }),
  z.strictObject({
    type: z.literal("clip.trim"),
    clipId: id,
    edge: z.enum(["start", "end"]),
    toMs: at,
    ripple: Ripple,
  }),
  z.strictObject({ type: z.literal("clip.split"), clipId: id, atMs: at, newClipId: id }),
  z.strictObject({
    type: z.literal("clip.duplicate"),
    clipId: id,
    newClipId: id,
    trackId: id.optional(),
    startMs: at.optional(),
  }),
  z.strictObject({
    type: z.literal("clip.detachAudio"),
    clipId: id,
    newClipId: id,
    trackId: id,
  }),
  z.strictObject({
    type: z.literal("clip.remove"),
    clipIds: z.array(id).min(1).max(5000),
    ripple: Ripple,
  }),
  z.strictObject({ type: z.literal("range.delete"), startMs: at, endMs: at }),
  z.strictObject({
    type: z.literal("captions.set"),
    trackId: id,
    clips: z.array(CaptionClip).max(5000),
  }),
  z.strictObject({ type: z.literal("markers.set"), markers: z.array(Marker).max(MAX_MARKERS) }),
  z.strictObject({ type: z.literal("doc.restore"), doc: ProjectDoc }),
]);
export type Op = z.infer<typeof Op>;
export type OpInput = z.input<typeof Op>;
export type OpType = Op["type"];

export type OpErrorCode =
  | "not_found"
  | "overlap"
  | "locked"
  | "wrong_track"
  | "out_of_source"
  | "in_use"
  | "duplicate_id"
  | "invalid";

/** The message is written for people and for agents: it says what is wrong and what would work. */
export class OpError extends Error {
  readonly code: OpErrorCode;
  constructor(code: OpErrorCode, message: string) {
    super(message);
    this.name = "OpError";
    this.code = code;
  }
}

/** Checks an edit that a person makes. Throws OpError with a message that can be shown to them. */
export function readOps(input: readonly OpInput[]): Op[] {
  if (input.length > MAX_OPS) throw new OpError("invalid", TOO_MANY_OPS);
  try {
    return input.map((op) => Op.parse(op));
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    // The lists of an operation itself, such as its clips. Lists inside a clip are something else.
    const full = error.issues.find((issue) => issue.code === "too_big" && issue.path.length === 1);
    const message =
      full?.code === "too_big" && full.origin === "array"
        ? `One edit can hold ${full.maximum} parts, and this has more. Choose fewer, or split the video into shorter projects.`
        : "One of the values is not possible here, so nothing was changed. Try another one.";
    throw new OpError("invalid", message);
  }
}

/** Applies all operations or none. Throws OpError. What did not change is the same object as before. */
export function applyOps(doc: ProjectDoc, ops: readonly Op[]): ProjectDoc {
  // Drafts cost nothing for what an edit leaves alone, but a lot for each thing it looks at. That
  // suits a step of a drag. Copying everything once suits an agent that makes a thousand cuts.
  if (size(ops) <= SMALL) {
    const next = produce(doc, (draft: ProjectDoc) => applyAll(draft, ops));
    assertWithinLimits(doc, next);
    return next;
  }
  const work = workingCopy(doc);
  applyAll(work, ops);
  const next = keepUnchanged(doc, work);
  assertWithinLimits(doc, next);
  return freeze(next, true);
}

/** Many small edits can add up to a project that is too large to be read again. */
export function assertWithinLimits(before: ProjectDoc, after: ProjectDoc) {
  if (after.tracks.length > MAX_TRACKS) {
    throw new OpError("invalid", `A project can have ${MAX_TRACKS} tracks. Use one that is there.`);
  }
  const known = new Set(before.tracks);
  for (const track of after.tracks) {
    if (known.has(track)) continue;
    if (track.clips.length > MAX_CLIPS) {
      throw new OpError(
        "invalid",
        `Track "${track.name}" would have ${track.clips.length} clips. It can have ${MAX_CLIPS}. Use another track.`,
      );
    }
    if (track.clips.some((clip) => clip.startMs > MAX_MS || clip.durationMs > MAX_MS)) {
      throw new OpError("invalid", `"${track.name}" would be longer than 24 hours. Remove a part.`);
    }
  }
  if (after.markers.length > MAX_MARKERS) {
    throw new OpError("invalid", `A project can have ${MAX_MARKERS} markers. Remove some first.`);
  }
  if (after.markers.some((marker) => marker.atMs > MAX_MS)) {
    throw new OpError("invalid", "A marker would be later than 24 hours. Remove it first.");
  }
}

const SMALL = 3;
const size = (ops: readonly Op[]) => ops.reduce((sum, op) => sum + clipsIn(op), 0);
function clipsIn(op: Op): number {
  switch (op.type) {
    case "clip.move":
      return op.moves.length;
    case "clip.remove":
      return op.clipIds.length;
    case "captions.set":
      return op.clips.length;
    case "track.add":
      return op.track.clips.length;
    default:
      return 1;
  }
}

function applyAll(doc: ProjectDoc, ops: readonly Op[]) {
  for (const op of ops) {
    apply(doc, op);
    if (!KEEPS_NAMES.has(op.type)) namesInUse.delete(doc);
  }
}

/**
 * A copy whose clips, tracks, and markers can be changed in place. Things inside a clip are shared
 * with the original, so they are replaced and never changed.
 */
const workingCopy = (doc: ProjectDoc): ProjectDoc => ({
  ...doc,
  canvas: { ...doc.canvas },
  audio: { ...doc.audio, ducking: { ...doc.audio.ducking } },
  assets: { ...doc.assets },
  markers: doc.markers.map((marker) => ({ ...marker })),
  tracks: doc.tracks.map((track) => ({ ...track, clips: track.clips.map((c) => ({ ...c })) })),
});

/** Puts the original objects back where nothing changed, so that nothing is drawn or saved twice. */
function keepUnchanged(before: ProjectDoc, after: ProjectDoc): ProjectDoc {
  const oldTracks = new Map(before.tracks.map((track) => [track.id, track]));
  let oldClips: Map<string, Clip> | undefined;
  for (const track of after.tracks) {
    const old = oldTracks.get(track.id);
    track.clips = track.clips.map((clip, i) => {
      let was = old?.clips[i];
      if (was?.id !== clip.id) {
        oldClips ??= new Map(before.tracks.flatMap((t) => t.clips.map((c) => [c.id, c])));
        was = oldClips.get(clip.id);
      }
      return older(was, clip);
    });
    track.clips = older(old?.clips, track.clips);
  }
  after.tracks = older(
    before.tracks,
    after.tracks.map((track) => older(oldTracks.get(track.id), track)),
  );
  after.markers = older(
    before.markers,
    after.markers.map((marker, i) => older(before.markers[i], marker)),
  );
  after.assets = older(before.assets, after.assets);
  after.canvas = older(before.canvas, after.canvas);
  after.audio.ducking = older(before.audio.ducking, after.audio.ducking);
  after.audio = older(before.audio, after.audio);
  return older(before, after);
}

/** The old object when both hold the very same values. */
function older<T extends object>(old: T | undefined, now: T): T {
  if (!old) return now;
  let fields = 0;
  for (const key in now) {
    if (old[key] !== now[key]) return now;
    fields++;
  }
  for (const _ in old) fields--;
  return fields === 0 ? old : now;
}

export function emptyProject(canvas: Partial<Canvas> = {}): ProjectDoc {
  return {
    schema: 1,
    canvas: { width: 1920, height: 1080, fps: 30, background: "#000000", ...canvas },
    tracks: [
      Track.parse({ id: "trk_main", kind: "visual", role: "main", name: "Main" }),
      Track.parse({ id: "trk_overlay", kind: "visual", role: "overlay", name: "Overlay" }),
      Track.parse({
        id: "trk_captions",
        kind: "visual",
        role: "captions",
        name: "Captions",
        captionStyle: {},
      }),
      Track.parse({ id: "trk_voice", kind: "audio", role: "voice", name: "Voice" }),
      Track.parse({ id: "trk_music", kind: "audio", role: "music", name: "Music" }),
    ],
    assets: {},
    markers: [],
    audio: { masterGainDb: 0, ducking: Ducking.parse({}) },
  };
}

// ---------------------------------------------------------------------------------------------

function getTrack(doc: ProjectDoc, trackId: string): Track {
  const track = doc.tracks.find((t) => t.id === trackId);
  if (!track) {
    const known = doc.tracks.map((t) => `${t.id} (${t.name})`).join(", ");
    throw new OpError("not_found", `No track "${trackId}". Tracks: ${known || "none"}.`);
  }
  return track;
}

function getEditable(doc: ProjectDoc, clipId: string): { clip: Clip; track: Track } {
  const found = findClip(doc, clipId);
  if (!found) throw noClip(clipId);
  assertUnlocked(found.track);
  return found;
}
const noClip = (clipId: string) => new OpError("not_found", `No clip "${clipId}".`);

interface Place {
  clip: Clip;
  track: Track;
}
/** Where these clips are. Those that do not exist are left out. */
function findClips(doc: ProjectDoc, wanted: readonly { clipId: string }[]): Map<string, Place> {
  const places = new Map<string, Place>();
  if (wanted.length < 8) {
    for (const { clipId } of wanted) {
      const place = findClip(doc, clipId);
      if (place) places.set(clipId, place);
    }
    return places;
  }
  for (const track of doc.tracks) {
    for (const clip of track.clips) places.set(clip.id, { clip, track });
  }
  return places;
}

function assertUnlocked(track: Track) {
  if (track.locked)
    throw new OpError("locked", `Track "${track.name}" is locked. Unlock it first.`);
}

function assertUniqueIds(items: readonly { id: string }[], what: string) {
  const ids = new Set<string>();
  for (const { id } of items) {
    if (ids.has(id)) throw new OpError("duplicate_id", `${what} id "${id}" is used twice.`);
    ids.add(id);
  }
}

function assertNewClipId(doc: ProjectDoc, clipId: string) {
  if (findClip(doc, clipId))
    throw new OpError("duplicate_id", `Clip id "${clipId}" already exists.`);
}

/** Collects the ids in use once, because looking through the project for each clip is slow. */
function assertNewClipIds(doc: ProjectDoc, clips: readonly Clip[]) {
  const taken = new Set(doc.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
  for (const { id } of clips) {
    if (taken.has(id)) throw new OpError("duplicate_id", `Clip id "${id}" already exists.`);
    taken.add(id);
  }
}

/** The media a clip shows or plays, with the images inside a graphic. */
export function assetsOf(clip: Clip): string[] {
  if ("assetId" in clip) return [clip.assetId];
  if (clip.type !== "graphic") return [];
  const found: string[] = [];
  const walk = (value: unknown, key: string) => {
    if (typeof value === "string") {
      if (key === "image") found.push(value);
    } else if (Array.isArray(value)) for (const item of value) walk(item, key);
    else if (value && typeof value === "object")
      for (const [name, item] of Object.entries(value)) walk(item, name);
  };
  walk(clip.graphic, "");
  return found;
}

/** Which clips a track takes. */
export function assertOnRightTrack(track: Track, clip: Clip) {
  if ((clip.type === "audio") !== (track.kind === "audio")) {
    const need = clip.type === "audio" ? "an audio" : "a visual";
    throw new OpError(
      "wrong_track",
      `A ${clip.type} clip needs ${need} track; "${track.name}" is ${track.kind}.`,
    );
  }
  if ((clip.type === "caption") !== (track.role === "captions")) {
    throw new OpError(
      "wrong_track",
      `Captions, and only captions, go on a captions track; "${track.name}" is for ${track.role}.`,
    );
  }
}

function assertFits(doc: ProjectDoc, track: Track, clip: Clip) {
  assertOnRightTrack(track, clip);
  if ("assetId" in clip) {
    const asset = doc.assets[clip.assetId];
    if (!asset) throw new OpError("not_found", `No asset "${clip.assetId}" in this project.`);
    if (asset.kind !== clip.type && !(clip.type === "audio" && asset.hasAudio)) {
      throw new OpError(
        "invalid",
        `Asset "${asset.name}" is ${asset.kind}; it cannot be used as ${clip.type}.`,
      );
    }
    const max = maxDurationMs(clip, asset);
    // Containers round their durations, so forgive a few frames and shorten the clip instead.
    if (clip.durationMs > max + 100 || max < 1) {
      throw new OpError(
        "out_of_source",
        `"${asset.name}" lasts ${asset.durationMs} ms. From ${isSourced(clip) ? Math.round(clip.inMs) : 0} ms it can fill at most ${Math.max(0, max)} ms, not ${clip.durationMs} ms.`,
      );
    }
    if (clip.durationMs > max) clip.durationMs = max;
  }
}

const byStart = (a: Clip, b: Clip) => a.startMs - b.startMs;

function assertNoOverlap(track: Track) {
  // Most edits leave the order alone, and looking is much cheaper than sorting.
  let end = Number.NEGATIVE_INFINITY;
  let fits = true;
  for (const clip of track.clips) {
    if (clip.startMs < end) fits = false;
    end = clip.startMs + clip.durationMs;
  }
  if (fits) return;
  track.clips.sort(byStart);
  for (let i = 1; i < track.clips.length; i++) {
    const before = track.clips[i - 1]!;
    const after = track.clips[i]!;
    if (clipEnd(before) > after.startMs) {
      throw new OpError(
        "overlap",
        `Clips "${before.id}" (${before.startMs}-${clipEnd(before)} ms) and "${after.id}" (${after.startMs}-${clipEnd(after)} ms) would overlap on track "${track.name}". Use a free time or another track.`,
      );
    }
  }
}

/** A piece of a graphic goes on showing its part of the whole animation, however long it gets. */
function keepLength(clip: Clip) {
  if (clip.type === "graphic") clip.lengthMs = graphicLengthMs(clip);
}

/** Where in its file a clip is after `ms`, to a thousandth, so that numbers stay short. */
export const sourceAfter = ({ inMs, speed }: Pick<SourcedClip, "inMs" | "speed">, ms: number) =>
  Math.max(0, Math.round((inMs + ms * speed) * 1000) / 1000);

/** Drops `cutMs` off the front of a clip without moving it; the caller sets its new start. */
function advance(clip: Clip, cutMs: number) {
  if (cutMs > 0) keepLength(clip);
  clip.durationMs -= cutMs;
  if (isSourced(clip)) clip.inMs = sourceAfter(clip, cutMs);
  if (clip.type === "caption") {
    clip.words = cutWords(clip.words, cutMs, cutMs + clip.durationMs);
  } else if (isVisual(clip)) {
    clip.offsetMs = Math.max(0, clip.offsetMs + cutMs);
  }
}

function shorten(clip: Clip, durationMs: number) {
  if (durationMs < clip.durationMs) keepLength(clip);
  clip.durationMs = durationMs;
  if (clip.type === "caption") clip.words = cutWords(clip.words, 0, durationMs);
}

/** Words whose middle falls inside the kept part, re-timed to its start. */
function cutWords(words: CaptionWord[], fromMs: number, toMs: number) {
  return words
    .filter((w) => {
      const middle = (w.startMs + w.endMs) / 2;
      return middle >= fromMs && middle < toMs;
    })
    .map((w) => ({
      ...w,
      startMs: Math.max(0, w.startMs - fromMs),
      endMs: Math.min(toMs, w.endMs) - fromMs,
    }));
}

/** False for a caption that lost all its words, which should then be removed. */
const isUsable = (clip: Clip) =>
  clip.durationMs >= 1 && (clip.type !== "caption" || clip.words.length > 0);

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const stemOf = (clipId: string) => clipId.replace(/_\d+$/, "").slice(0, 56);

/** Names pieces cut off clips with the next unused id: "x" gives "x_2", then "x_3". */
class PieceNames {
  private readonly used: Set<string>;
  /** No free number is lower than this. */
  private readonly lowest = new Map<string, number>();
  constructor(doc: ProjectDoc) {
    this.used = new Set(doc.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
  }
  next(clipId: string): string {
    const stem = stemOf(clipId);
    let n = this.lowest.get(stem) ?? 2;
    while (this.used.has(`${stem}_${n}`)) n++;
    this.lowest.set(stem, n);
    this.used.add(`${stem}_${n}`);
    return `${stem}_${n}`;
  }
  free(clipId: string) {
    this.used.delete(clipId);
    this.lowest.delete(stemOf(clipId));
  }
}

/** Kept while a project is being worked on, because a long list of cuts would collect them each time. */
const namesInUse = new WeakMap<ProjectDoc, PieceNames>();
/** Operations that add and remove no clips, or tell the names about it. */
const KEEPS_NAMES = new Set<OpType>(["range.delete", "clip.trim", "clip.update"]);
function namesOf(doc: ProjectDoc): PieceNames {
  const names = namesInUse.get(doc) ?? new PieceNames(doc);
  namesInUse.set(doc, names);
  return names;
}

/** Clears a span by cutting whatever is there. Nothing moves. The clips are in order. */
function carve(clips: Clip[], from: number, to: number, names: PieceNames) {
  for (let i = firstEndingAfter(clips, from); i < clips.length && clips[i]!.startMs < to; ) {
    const clip = clips[i]!;
    const pieces: Clip[] = [];
    const goesOn = clipEnd(clip) > to;
    if (goesOn) {
      const right = copy(clip);
      if (clip.startMs < from) right.id = names.next(clip.id);
      cutFront(right, to - right.startMs);
      right.startMs = to;
      if (isUsable(right)) pieces.push(right);
      else if (right.id !== clip.id) names.free(right.id);
    }
    if (clip.startMs < from) {
      if (goesOn) cutBack(clip, from - clip.startMs);
      else shorten(clip, from - clip.startMs);
      if (isUsable(clip)) pieces.unshift(clip);
    }
    if (!pieces.some((piece) => piece.id === clip.id)) names.free(clip.id);
    clips.splice(i, 1, ...pieces);
    i += pieces.length;
  }
}

function firstEndingAfter(clips: Clip[], ms: number): number {
  let low = 0;
  let high = clips.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (clipEnd(clips[middle]!) <= ms) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** `advance` for a piece that no longer follows its old neighbour. */
function cutFront(clip: Clip, cutMs: number) {
  advance(clip, cutMs);
  if (clip.type !== "caption" && isVisual(clip)) clip.transitionIn = null;
  if (isSourced(clip)) clip.fadeInMs = 0;
}

/** `shorten` for a piece whose other part goes on after it, and keeps the ending. */
function cutBack(clip: Clip, durationMs: number) {
  shorten(clip, durationMs);
  if (isSourced(clip)) clip.fadeOutMs = 0;
  if (clip.type === "text") clip.animateOut = "none";
}

/** Time to read a title or see a picture. A cut inside a longer one shortens it down to this. */
const SEEN_MS = 5000;

/** Titles and pictures. One that is animated has moments of its own, so a cut takes a piece out. */
const isStill = (clip: Clip) =>
  (clip.type === "text" || clip.type === "image") &&
  Object.keys(clip.transform.keyframes).length === 0;

/** Removes a span of time from every unlocked track and closes the gap. */
function deleteRange(doc: ProjectDoc, from: number, to: number) {
  const length = to - from;
  const main = doc.tracks.find((t) => t.role === "main");
  const videoEnd = Math.max(
    0,
    ...doc.tracks
      .filter((t) => !t.locked && t.role !== "music")
      .flatMap((t) => t.clips.slice(-1).map(clipEnd)),
  );
  for (const track of doc.tracks) {
    if (track.locked) continue;
    const first = firstEndingAfter(track.clips, from);
    const kept = track.clips.slice(0, first);
    const removed: string[] = [];
    for (const [i, clip] of track.clips.slice(first).entries()) {
      const end = clipEnd(clip);
      if (clip.startMs >= to) {
        clip.startMs -= length;
        kept.push(clip);
      } else if (track !== main && clip.startMs < from && end > to && isStill(clip)) {
        // Stays one clip, for as long as before if nothing comes after it too soon.
        const next = track.clips[first + i + 1]?.startMs ?? Number.POSITIVE_INFINITY;
        const until = Math.min(next, Math.max(end, videoEnd)) - length;
        const seenMs = Math.min(clip.durationMs, SEEN_MS, until - clip.startMs);
        clip.durationMs = Math.max(clip.durationMs - length, seenMs);
        kept.push(clip);
      } else if (track.role === "music") {
        // Music plays on through a cut; it only gets shorter.
        clip.durationMs -= Math.min(end, to) - Math.max(clip.startMs, from);
        clip.startMs = Math.min(clip.startMs, from);
        if (isUsable(clip)) kept.push(clip);
        else removed.push(clip.id);
      } else {
        const right = end > to ? copy(clip) : null;
        if (clip.startMs < from) {
          if (right) cutBack(clip, from - clip.startMs);
          else shorten(clip, from - clip.startMs);
          if (isUsable(clip)) kept.push(clip);
          else removed.push(clip.id);
          if (right) right.id = namesOf(doc).next(clip.id);
        }
        if (right) {
          cutFront(right, to - right.startMs);
          right.startMs = from;
          if (isUsable(right)) kept.push(right);
          else removed.push(right.id);
        } else if (clip.startMs >= from) {
          removed.push(clip.id);
        }
      }
    }
    track.clips = kept;
    for (const id of removed) namesInUse.get(doc)?.free(id);
    assertNoOverlap(track);
  }
  moveMarkers(doc, from, to);
}

/** After a span of time is gone. A scene that was all inside it takes its marker along. */
function moveMarkers(doc: ProjectDoc, from: number, to: number) {
  const goesOn = doc.tracks.some((t) => t.clips.some((clip) => clipEnd(clip) > from));
  doc.markers = doc.markers.filter((marker, i, all) => {
    if (marker.atMs < from || marker.atMs >= to) return true;
    const next = all[i + 1];
    return next ? next.atMs > to : goesOn;
  });
  for (const marker of doc.markers) {
    if (marker.atMs >= to) marker.atMs -= to - from;
    else if (marker.atMs > from) marker.atMs = from;
  }
}

/** Moves what starts at or after `atMs` later. A marker at 0 stays: the first scene begins there. */
function insertGap(doc: ProjectDoc, atMs: number, lengthMs: number, only?: Track) {
  for (const track of only ? [only] : doc.tracks) {
    if (track.locked) continue;
    for (const clip of track.clips) if (clip.startMs >= atMs) clip.startMs += lengthMs;
  }
  if (!only) for (const m of doc.markers) if (m.atMs >= atMs && m.atMs > 0) m.atMs += lengthMs;
}

function closeGap(track: Track, from: number, to: number) {
  for (const clip of track.clips) if (clip.startMs >= to) clip.startMs -= to - from;
}

function mergePatch(target: Record<string, unknown>, patch: Record<string, unknown>, path: string) {
  for (const [key, value] of Object.entries(patch)) {
    const where = path ? `${path}.${key}` : key;
    // Keyframe maps start empty, so their keys are checked by the schema instead. "__proto__" would
    // reach the prototype that every object in the process shares.
    if (
      key === "__proto__" ||
      (!Object.hasOwn(target, key) && path !== "transform.keyframes" && !path.startsWith("graphic"))
    ) {
      throw new OpError(
        "invalid",
        `Unknown field "${where}". Known fields: ${Object.keys(target).join(", ")}.`,
      );
    }
    const current = target[key];
    if (isPlain(value) && isPlain(current) && key !== "graphic") mergePatch(current, value, where);
    else target[key] = value;
  }
}
const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const USUAL_HEIGHT = CaptionStyle.parse({}).y;
const captionHeight = ({ captionStyle }: Track) => captionStyle?.y ?? USUAL_HEIGHT;

/** Before the first captions of a track: on a phone they must not lie under the buttons of apps. */
function suitPicture(doc: ProjectDoc, track: Track) {
  if (track.clips.length || (!track.captionStyle && !isTall(doc.canvas))) return;
  track.captionStyle = newCaptionStyle(doc, track);
}

function apply(doc: ProjectDoc, op: Op): void {
  switch (op.type) {
    case "project.update": {
      if (op.canvas) {
        const { width, height, auto, ...rest } = op.canvas;
        const sized = width !== undefined || height !== undefined;
        // A shape taken from a video never replaces one that someone chose meanwhile.
        if (sized && auto && !doc.canvas.auto) Object.assign(doc.canvas, rest);
        else {
          if (sized && doc.canvas.auto) doc.canvas.auto = false;
          Object.assign(doc.canvas, op.canvas);
        }
      }
      if (op.masterGainDb !== undefined) doc.audio.masterGainDb = op.masterGainDb;
      if (op.ducking) Object.assign(doc.audio.ducking, op.ducking);
      return;
    }
    case "asset.add": {
      doc.assets[op.asset.id] = op.asset;
      return;
    }
    case "asset.remove": {
      const user = doc.tracks.find((t) => t.clips.some((c) => assetsOf(c).includes(op.assetId)));
      if (user)
        throw new OpError(
          "in_use",
          `Asset "${op.assetId}" is used on track "${user.name}". Remove those clips first.`,
        );
      delete doc.assets[op.assetId];
      return;
    }
    case "track.add": {
      if (doc.tracks.some((t) => t.id === op.track.id)) {
        throw new OpError("duplicate_id", `Track id "${op.track.id}" already exists.`);
      }
      const track = copy(op.track);
      assertUniqueIds(track.clips, "Clip");
      assertNewClipIds(doc, track.clips);
      for (const clip of track.clips) assertFits(doc, track, clip);
      assertNoOverlap(track);
      doc.tracks.splice(op.index ?? doc.tracks.length, 0, track);
      return;
    }
    case "track.update": {
      const track = getTrack(doc, op.trackId);
      const { role } = op.patch;
      if (role && (role === "captions") !== (track.role === "captions") && track.clips.length) {
        throw new OpError(
          "invalid",
          `Track "${track.name}" has clips, so it cannot switch to or from captions.`,
        );
      }
      const height = captionHeight(track);
      Object.assign(track, op.patch);
      // Whoever moves the captions moves all of them, also those that had a height of their own.
      if (captionHeight(track) !== height)
        for (const clip of track.clips) if (clip.type === "caption") delete clip.y;
      return;
    }
    case "track.move": {
      const from = doc.tracks.indexOf(getTrack(doc, op.trackId));
      const [track] = doc.tracks.splice(from, 1);
      doc.tracks.splice(op.index, 0, track!);
      return;
    }
    case "track.remove": {
      const track = getTrack(doc, op.trackId);
      assertUnlocked(track);
      doc.tracks.splice(doc.tracks.indexOf(track), 1);
      return;
    }
    case "clip.add": {
      const track = getTrack(doc, op.trackId);
      assertUnlocked(track);
      assertNewClipId(doc, op.clip.id);
      const clip = copy(op.clip);
      assertFits(doc, track, clip);
      if (op.ripple !== "none") {
        insertGap(doc, clip.startMs, clip.durationMs, op.ripple === "track" ? track : undefined);
      }
      if (op.overwrite) carve(track.clips, clip.startMs, clipEnd(clip), new PieceNames(doc));
      if (clip.type === "caption") suitPicture(doc, track);
      track.clips.push(clip);
      assertNoOverlap(track);
      return;
    }
    case "clip.update": {
      const { clip, track } = getEditable(doc, op.clipId);
      for (const key of ["id", "type"]) {
        if (key in op.patch) throw new OpError("invalid", `A clip's ${key} cannot be changed.`);
      }
      const merged = copy(clip) as unknown as Record<string, unknown>;
      mergePatch(merged, op.patch, "");
      const parsed = Clip.safeParse(merged);
      if (!parsed.success) throw new OpError("invalid", z.prettifyError(parsed.error));
      assertFits(doc, track, parsed.data);
      track.clips[track.clips.indexOf(clip)] = parsed.data;
      assertNoOverlap(track);
      return;
    }
    case "clip.move": {
      const places = findClips(doc, op.moves);
      const touched = new Set<Track>();
      const left = new Set<Track>();
      const gone = new Set<Clip>();
      const arrived = new Map<Track, Set<Clip>>();
      for (const move of op.moves) {
        const place = places.get(move.clipId);
        if (!place) throw noClip(move.clipId);
        const { clip, track } = place;
        assertUnlocked(track);
        const target = getTrack(doc, move.trackId);
        assertUnlocked(target);
        assertFits(doc, target, clip);
        clip.startMs = move.startMs;
        if (target !== track) {
          left.add(track);
          gone.add(clip);
          arrived.get(track)?.delete(clip);
          arrived.set(target, (arrived.get(target) ?? new Set()).add(clip));
          place.track = target;
        }
        touched.add(target);
      }
      for (const track of left) track.clips = track.clips.filter((clip) => !gone.has(clip));
      for (const [track, clips] of arrived) track.clips.push(...clips);
      if (op.overwrite) {
        const moved = new Set(op.moves.map((m) => places.get(m.clipId)!));
        const carried = new Set([...moved].map((m) => m.clip));
        const names = new PieceNames(doc);
        const others = new Map(
          [...touched].map((track) => [track, track.clips.filter((c) => !carried.has(c))]),
        );
        for (const { clip, track } of moved) {
          carve(others.get(track)!, clip.startMs, clipEnd(clip), names);
        }
        for (const [track, rest] of others) {
          const next = [...rest, ...track.clips.filter((c) => carried.has(c))].sort(byStart);
          const same = next.length === track.clips.length;
          if (!same || next.some((clip, i) => clip !== track.clips[i])) track.clips = next;
        }
      }
      for (const track of touched) assertNoOverlap(track);
      return;
    }
    case "clip.reorder": {
      const { clip, track } = getEditable(doc, op.clipId);
      let cursor = track.clips[0]!.startMs;
      track.clips.splice(track.clips.indexOf(clip), 1);
      track.clips.splice(op.index, 0, clip);
      for (const c of track.clips) {
        c.startMs = cursor;
        cursor = clipEnd(c);
      }
      return;
    }
    case "clip.trim": {
      const { clip, track } = getEditable(doc, op.clipId);
      const end = clipEnd(clip);
      const start = clip.startMs;
      if (op.edge === "end" ? op.toMs <= start : op.toMs >= end) {
        throw new OpError(
          "invalid",
          `Trimming the ${op.edge} of "${clip.id}" to ${op.toMs} ms leaves nothing; it runs ${start}-${end} ms.`,
        );
      }
      const only = op.ripple === "track" ? track : undefined;
      if (op.edge === "end") {
        const change = op.toMs - end;
        if (op.ripple === "all" && change < 0) {
          deleteRange(doc, op.toMs, end);
          return;
        }
        if (op.ripple !== "none" && change > 0) insertGap(doc, end, change, only);
        shorten(clip, op.toMs - start);
        if (op.ripple === "track" && change < 0) closeGap(track, op.toMs, end);
      } else {
        const cut = op.toMs - start;
        if (isSourced(clip) && clip.inMs + cut * clip.speed < -0.001) {
          throw new OpError(
            "out_of_source",
            `Clip "${clip.id}" can start at most ${Math.floor(clip.inMs / clip.speed)} ms earlier.`,
          );
        }
        if (op.ripple === "all" && cut > 0) {
          // The clip still follows the same neighbour, so its opening stays.
          const transitionIn = "transitionIn" in clip ? clip.transitionIn : null;
          const fadeInMs = isSourced(clip) ? clip.fadeInMs : 0;
          // Elsewhere music only gets shorter, but here its beginning is what has to go.
          if (track.role === "music" && isSourced(clip)) clip.inMs = sourceAfter(clip, cut);
          deleteRange(doc, start, op.toMs);
          const trimmed = findClip(doc, op.clipId)?.clip;
          if (trimmed && "transitionIn" in trimmed) trimmed.transitionIn = transitionIn;
          if (trimmed && isSourced(trimmed)) trimmed.fadeInMs = fadeInMs;
          return;
        }
        if (op.ripple !== "none" && cut < 0) {
          // Growing leftwards with ripple keeps the start and pushes everything after it.
          insertGap(doc, end, -cut, only);
          advance(clip, cut);
        } else {
          advance(clip, cut);
          clip.startMs = op.toMs;
          if (op.ripple === "track") {
            clip.startMs = start;
            closeGap(track, start + clip.durationMs, end);
          }
        }
      }
      if (!isUsable(clip))
        throw new OpError(
          "invalid",
          `That trim removes every word of caption "${clip.id}". Remove the clip instead.`,
        );
      assertFits(doc, track, clip);
      assertNoOverlap(track);
      return;
    }
    case "clip.split": {
      const { clip, track } = getEditable(doc, op.clipId);
      assertNewClipId(doc, op.newClipId);
      if (op.atMs <= clip.startMs || op.atMs >= clipEnd(clip)) {
        throw new OpError(
          "invalid",
          `Split point ${op.atMs} ms is outside clip "${clip.id}" (${clip.startMs}-${clipEnd(clip)} ms).`,
        );
      }
      const right = copy(clip);
      right.id = op.newClipId;
      cutFront(right, op.atMs - clip.startMs);
      right.startMs = op.atMs;
      cutBack(clip, op.atMs - clip.startMs);
      if (!isUsable(clip) || !isUsable(right)) {
        throw new OpError("invalid", "A caption can only be split between two of its words.");
      }
      track.clips.splice(track.clips.indexOf(clip) + 1, 0, right);
      return;
    }
    case "clip.duplicate": {
      const { clip, track } = getEditable(doc, op.clipId);
      assertNewClipId(doc, op.newClipId);
      const target = op.trackId ? getTrack(doc, op.trackId) : track;
      assertUnlocked(target);
      const twin = copy(clip);
      twin.id = op.newClipId;
      twin.startMs = op.startMs ?? clipEnd(clip);
      assertFits(doc, target, twin);
      // With no explicit time, make room right after the original.
      if (op.startMs === undefined && !isFree(target, twin.startMs, twin.durationMs)) {
        insertGap(doc, twin.startMs, twin.durationMs, target);
      }
      target.clips.push(twin);
      assertNoOverlap(target);
      return;
    }
    case "clip.detachAudio": {
      const { clip } = getEditable(doc, op.clipId);
      assertNewClipId(doc, op.newClipId);
      if (clip.type !== "video" || !doc.assets[clip.assetId]?.hasAudio) {
        throw new OpError("invalid", `Clip "${clip.id}" has no sound to detach.`);
      }
      const target = getTrack(doc, op.trackId);
      assertUnlocked(target);
      const { name, startMs, durationMs, assetId, inMs, speed, gainDb, fadeInMs, fadeOutMs } = clip;
      const audio = Clip.parse({
        type: "audio",
        id: op.newClipId,
        name,
        startMs,
        durationMs,
        assetId,
        inMs,
        speed,
        gainDb,
        fadeInMs,
        fadeOutMs,
      });
      assertFits(doc, target, audio);
      clip.muted = true;
      target.clips.push(audio);
      assertNoOverlap(target);
      return;
    }
    case "clip.remove": {
      const found = [...new Set(op.clipIds)].map((clipId) => getEditable(doc, clipId));
      const gone = found.map(({ clip, track }) => ({
        track,
        from: clip.startMs,
        to: clipEnd(clip),
      }));
      for (const { clip, track } of found) {
        track.clips.splice(
          track.clips.findIndex((c) => c.id === clip.id),
          1,
        );
        namesInUse.get(doc)?.free(clip.id);
      }
      // Latest first, so closing one gap does not move the next one to close.
      gone.sort((a, b) => b.from - a.from);
      if (op.ripple === "all") {
        // Clips that play at the same time leave one gap, not two.
        const spans = mergeRanges(gone.map(({ from, to }) => [from, to]));
        for (const [from, to] of spans.reverse()) deleteRange(doc, from, to);
      } else if (op.ripple === "track") {
        for (const { track, from, to } of gone) closeGap(track, from, to);
      }
      return;
    }
    case "range.delete": {
      if (op.endMs <= op.startMs) throw new OpError("invalid", "endMs must be after startMs.");
      deleteRange(doc, op.startMs, op.endMs);
      return;
    }
    case "captions.set": {
      const track = getTrack(doc, op.trackId);
      assertUnlocked(track);
      if (track.role !== "captions") {
        throw new OpError("wrong_track", `Track "${track.name}" is not a captions track.`);
      }
      if (op.clips.length) suitPicture(doc, track);
      track.clips = [];
      assertNewClipIds(doc, op.clips);
      for (const clip of op.clips) {
        assertFits(doc, track, clip);
        track.clips.push(copy(clip));
      }
      assertNoOverlap(track);
      return;
    }
    case "markers.set": {
      assertUniqueIds(op.markers, "Marker");
      doc.markers = op.markers.map((marker) => ({ ...marker })).sort((a, b) => a.atMs - b.atMs);
      return;
    }
    case "doc.restore": {
      const { tracks, markers } = op.doc;
      assertUniqueIds(tracks, "Track");
      assertUniqueIds(markers, "Marker");
      assertUniqueIds(
        tracks.flatMap((track) => track.clips),
        "Clip",
      );
      Object.assign(doc, copy(op.doc));
      // Cuts look for clips in order, and a project saved elsewhere may not be.
      for (const track of doc.tracks) assertNoOverlap(track);
      return;
    }
  }
}
