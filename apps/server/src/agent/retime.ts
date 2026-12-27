import { type Clip, clipEnd, isSourced, type Op, type ProjectDoc } from "@picassio/core";
import { AppError } from "../errors.ts";
import type { Range } from "./speech.ts";

/**
 * Plays some clips faster or slower and moves everything else to match, so captions, text, and
 * overlays stay with the words they belong to. Music keeps its speed and is only shortened.
 */
export function retime(
  doc: ProjectDoc,
  ranges: Range[],
  factor: number,
  isTarget: (clip: Clip) => boolean,
): Op[] {
  /** Where a moment ends up once the ranges before it have been stretched or squeezed. */
  const moved = (ms: number) => {
    let shift = 0;
    for (const [start, end] of ranges) {
      if (ms > start) shift += (Math.min(ms, end) - start) * (1 / factor - 1);
    }
    return Math.round(ms + shift);
  };

  const ops: Op[] = [];
  for (const track of doc.tracks) {
    if (track.locked) continue;
    const patches = track.clips.flatMap((clip): Op[] => {
      if (track.role === "music") {
        const durationMs = Math.min(clip.durationMs, moved(clipEnd(clip)) - clip.startMs);
        if (durationMs < 1) return [{ type: "clip.remove", clipIds: [clip.id], ripple: "none" }];
        return durationMs === clip.durationMs ? [] : [patch(clip, { durationMs })];
      }
      const startMs = moved(clip.startMs);
      const room = Math.max(1, moved(clipEnd(clip)) - startMs);
      if (isTarget(clip) && isSourced(clip)) {
        const speed = Math.round(clip.speed * factor * 1000) / 1000;
        if (speed < 0.1 || speed > 10) {
          throw new AppError(422, "bad_speed", "Speed can be from 0.1 to 10 times normal.");
        }
        return [patch(clip, { startMs, durationMs: room, speed })];
      }
      if (clip.type === "caption") {
        const words = clip.words.map((w) => ({
          ...w,
          startMs: moved(clip.startMs + w.startMs) - startMs,
          endMs: moved(clip.startMs + w.endMs) - startMs,
        }));
        return [patch(clip, { startMs, durationMs: room, words })];
      }
      const durationMs = isSourced(clip) ? Math.min(clip.durationMs, room) : room;
      if (startMs === clip.startMs && durationMs === clip.durationMs) return [];
      return [patch(clip, { startMs, durationMs })];
    });
    // Clips must never overlap, not even between two operations: make room from the far end first.
    ops.push(...(factor < 1 ? patches.reverse() : patches));
  }
  if (doc.markers.length) {
    ops.push({
      type: "markers.set",
      markers: doc.markers.map((m) => ({ ...m, atMs: moved(m.atMs) })),
    });
  }
  return ops;
}

const patch = (clip: Clip, change: Record<string, unknown>): Op => ({
  type: "clip.update",
  clipId: clip.id,
  patch: change,
});
