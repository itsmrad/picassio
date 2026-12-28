import type { AssetRef, Canvas, Clip, ClipOf, ProjectDoc, Track } from "./schema.ts";

/** Read-only questions about a project. Shared by the editor, the agents, and the renderer. */

export type SourcedClip = ClipOf<"video"> | ClipOf<"audio">;

export const clipEnd = (clip: Pick<Clip, "startMs" | "durationMs">) =>
  clip.startMs + clip.durationMs;

export const isSourced = (clip: Clip): clip is SourcedClip =>
  clip.type === "video" || clip.type === "audio";

export const isVisual = (clip: Clip): clip is Exclude<Clip, { type: "audio" }> =>
  clip.type !== "audio";

export function projectDurationMs(doc: Pick<ProjectDoc, "tracks">): number {
  let end = 0;
  for (const track of doc.tracks) {
    const last = track.clips.at(-1);
    if (last) end = Math.max(end, clipEnd(last));
  }
  return end;
}

export function findClip(doc: ProjectDoc, clipId: string): { clip: Clip; track: Track } | null {
  for (const track of doc.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  return null;
}

/** Half a millisecond of slack, because clip edges are rounded to whole milliseconds. */
export const isActiveAt = (clip: Clip, tMs: number) =>
  tMs >= clip.startMs - 0.5 && tMs < clipEnd(clip) - 0.5;

export const clipAt = (track: Track, tMs: number): Clip | null =>
  track.clips.find((c) => isActiveAt(c, tMs)) ?? null;

/** Position inside the source file, in milliseconds, for a point on the timeline. */
export const sourceTimeMs = (clip: SourcedClip, tMs: number) =>
  clip.inMs + (tMs - clip.startMs) * clip.speed;

/** Length of a graphic's whole animation. A cut keeps it, so later changes to a piece do not re-time it. */
export const graphicLengthMs = (clip: ClipOf<"graphic">) =>
  clip.lengthMs ?? clip.offsetMs + clip.durationMs;

/** Of a picture with a clear background that is put on top. The video stays visible around it. */
export const STICKER_SCALE = 0.35;

export const frameMs = (canvas: Pick<Canvas, "fps">) => 1000 / canvas.fps;

/**
 * The preview writes frames after the dot, so 0:05.12 at 30 fps is 0:05.400. Text in quotes stays,
 * because it may be meant for the screen, and so does a number that no frame has.
 */
export const framesToDecimals = (text: string, { fps }: Pick<Canvas, "fps">): string =>
  text.replace(
    /"[^"]*"|“[^”]*”|(?<![\d:.])(\d+(?::\d\d){1,2})\.(\d\d)(?![\d:]|\.\d)/g,
    (whole, start?: string, frame?: string) =>
      start && Number(frame) < fps
        ? `${start}.${String(Math.round((Number(frame) * 1000) / fps)).padStart(3, "0")}`
        : whole,
  );

/** Nearest frame boundary, in whole milliseconds. */
export function snapToFrame(tMs: number, canvas: Pick<Canvas, "fps">): number {
  const step = frameMs(canvas);
  return Math.max(0, Math.round(Math.round(tMs / step) * step));
}

/** Longest this clip may be, given where it starts in its source. Infinity when nothing limits it. */
export function maxDurationMs(clip: Clip, asset: AssetRef | undefined): number {
  if (!isSourced(clip) || asset?.durationMs == null) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((asset.durationMs - clip.inMs) / clip.speed));
}

export const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && bStart < aEnd;

/** True when nothing on the track is in the way. */
export function isFree(track: Track, startMs: number, durationMs: number, ignore?: Set<string>) {
  return !track.clips.some(
    (c) => !ignore?.has(c.id) && overlaps(startMs, startMs + durationMs, c.startMs, clipEnd(c)),
  );
}

/** An overlay track that is shown and unlocked, with room for a clip, where only captions would be drawn over it. */
export const freeOnTop = ({ tracks }: ProjectDoc, startMs: number, durationMs: number) =>
  tracks.find(
    (t, i) =>
      t.role === "overlay" &&
      !t.locked &&
      !t.hidden &&
      tracks
        .slice(i)
        .every(
          (over) =>
            over.kind !== "visual" || over.role === "captions" || isFree(over, startMs, durationMs),
        ),
  );

/** Where a new track goes to be drawn over every picture, and under captions. */
export const topIndex = ({ tracks }: ProjectDoc) =>
  tracks.findLastIndex((t) => t.kind === "visual" && t.role !== "captions") + 1;

/** A span of time that is about to be removed from every track. */
type Span = { startMs: number; endMs: number };

/** Locked tracks with clips that would have moved along or lost their middle. Music plays on. */
export const leftBehind = (doc: ProjectDoc, { startMs, endMs }: Span) =>
  doc.tracks.filter(
    (t) =>
      t.locked &&
      t.clips.some((c) => clipEnd(c) > endMs && (c.startMs >= startMs || t.role !== "music")),
  );

/** Videos and sounds that go on after the span, without the part that lay in it. */
export const cutThrough = (doc: ProjectDoc, { startMs, endMs }: Span) =>
  doc.tracks
    .filter((t) => !t.locked && t.role !== "music")
    .flatMap((t) => t.clips)
    .filter((c) => isSourced(c) && c.startMs < startMs && clipEnd(c) > endMs);

/** First start time at or after `fromMs` where a clip of this length fits. */
export function nextFreeStart(track: Track, fromMs: number, durationMs: number): number {
  let start = fromMs;
  for (const clip of track.clips) {
    if (clipEnd(clip) <= start) continue;
    if (clip.startMs >= start + durationMs) break;
    start = clipEnd(clip);
  }
  return start;
}

/** Merged, sorted time ranges covered by clips on audible tracks with the given role. */
export const roleRanges = (doc: ProjectDoc, role: Track["role"]) =>
  mergeRanges(
    doc.tracks
      .filter((t) => t.role === role && !t.muted)
      .flatMap((t) => t.clips.map((c) => [c.startMs, clipEnd(c)] as const)),
  );

/** Sorted ranges without overlaps. Empty ones are left out. */
export function mergeRanges(ranges: ReadonlyArray<readonly [number, number]>) {
  const merged: Array<[number, number]> = [];
  for (const [start, end] of ranges.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}
