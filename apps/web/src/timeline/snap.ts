import { clipEnd, type ProjectDoc } from "@picassio/core";

const CATCH_PX = 8;
/** Further than the catch distance, so a snapped edge does not flicker. */
const RELEASE_PX = 12;
const SECOND_CATCH_PX = 4;
/** Whole seconds attract only when they are far enough apart to aim between them. */
const SECOND_MIN_PX = 40;

export interface Snap {
  shiftMs: number;
  /** Where to draw the line. */
  lineMs: number | null;
}

function nearest(sorted: number[], t: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! < t) low = middle + 1;
    else high = middle;
  }
  const after = sorted[low] ?? Number.POSITIVE_INFINITY;
  const before = sorted[low - 1] ?? Number.NEGATIVE_INFINITY;
  return t - before <= after - t ? before : after;
}

/**
 * Collects the points once, when a drag starts, and then answers for every step of it how far to
 * nudge the dragged edges so that one of them lands on a point.
 */
export function createSnapper(
  doc: ProjectDoc,
  dragged: ReadonlySet<string>,
  playheadMs: number | null,
) {
  const points = new Set([0, ...doc.markers.map((m) => m.atMs)]);
  if (playheadMs !== null) points.add(Math.round(playheadMs));
  for (const track of doc.tracks) {
    // One starts every second or two, so anything else would stick to them and miss the cuts.
    if (track.role === "captions" && !track.clips.some((c) => dragged.has(c.id))) continue;
    for (const clip of track.clips) {
      if (dragged.has(clip.id)) continue;
      points.add(clip.startMs);
      points.add(clipEnd(clip));
    }
  }
  const sorted = [...points].sort((a, b) => a - b);
  let held: number | null = null;

  return (edges: number[], pxPerMs: number, on: boolean): Snap => {
    const none = { shiftMs: 0, lineMs: null };
    if (!on) {
      held = null;
      return none;
    }
    const best = { distance: Number.POSITIVE_INFINITY, shiftMs: 0, point: 0 };
    const offer = (edge: number, point: number, reachPx: number) => {
      const distance = Math.abs(point - edge) * pxPerMs;
      if (distance > reachPx || distance >= best.distance) return;
      Object.assign(best, { distance, shiftMs: point - edge, point });
    };
    if (held !== null) for (const edge of edges) offer(edge, held, RELEASE_PX);
    if (best.distance === Number.POSITIVE_INFINITY) {
      for (const edge of edges) offer(edge, nearest(sorted, edge), CATCH_PX);
    }
    if (best.distance === Number.POSITIVE_INFINITY && pxPerMs * 1000 >= SECOND_MIN_PX) {
      for (const edge of edges) offer(edge, Math.round(edge / 1000) * 1000, SECOND_CATCH_PX);
    }
    held = best.distance === Number.POSITIVE_INFINITY ? null : best.point;
    return held === null ? none : { shiftMs: best.shiftMs, lineMs: held };
  };
}
