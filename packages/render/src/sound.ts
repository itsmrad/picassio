import { type Clip, clipEnd, type ProjectDoc, type Track } from "@picassio/core";
import { clamp01 } from "./animate.ts";

const fromDb = (db: number) => 10 ** (db / 20);

/**
 * Linear gain of an audible clip at a time: clip and track volume, mute, fades, and ducking.
 * The project's master gain is not included; apply it once to the finished mix.
 */
export function clipGain(doc: ProjectDoc, clip: Clip, timeMs: number): number {
  if (clip.type !== "audio" && clip.type !== "video") return 0;
  const track = trackOf(doc, clip);
  if (!track || track.muted || clip.muted) return 0;
  const sinceStart = timeMs - clip.startMs;
  const untilEnd = clipEnd(clip) - timeMs;
  if (sinceStart < 0 || untilEnd < 0) return 0;

  const duckDb = track.role === "music" ? duckingDb(doc, timeMs) : 0;
  return (
    fromDb(clip.gainDb + track.gainDb + duckDb) *
    fade(sinceStart, clip.fadeInMs) *
    fade(untilEnd, clip.fadeOutMs)
  );
}

const tracksOf = new WeakMap<ProjectDoc["tracks"], Map<string, Track>>();

/** Looked up once for each version of a project, because this is asked 200 times a second. */
function trackOf(doc: ProjectDoc, clip: Clip): Track | undefined {
  let found = tracksOf.get(doc.tracks);
  if (!found) {
    found = new Map(doc.tracks.flatMap((t) => t.clips.map((c) => [c.id, t] as const)));
    tracksOf.set(doc.tracks, found);
  }
  return found.get(clip.id);
}

/** Equal-power curve, so two clips fading across each other keep their loudness. */
const fade = (elapsedMs: number, lengthMs: number) =>
  lengthMs > 0 ? Math.sin((clamp01(elapsedMs / lengthMs) * Math.PI) / 2) : 1;

function duckingDb(doc: ProjectDoc, timeMs: number): number {
  const { enabled, amountDb, attackMs, releaseMs } = doc.audio.ducking;
  if (!enabled) return 0;
  let depth = 0;
  const ranges = speech(doc);
  // Backwards from the last one that has begun to matter, until one that is over.
  let [low, high] = [0, ranges.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle]![0] - attackMs > timeMs) high = middle;
    else low = middle + 1;
  }
  for (let i = low - 1; i >= 0; i--) {
    const [start, end] = ranges[i]!;
    if (end + releaseMs < timeMs) break;
    // The music is already down when the first word starts.
    const falling = attackMs > 0 ? (timeMs - (start - attackMs)) / attackMs : 1;
    const rising = releaseMs > 0 ? (end + releaseMs - timeMs) / releaseMs : timeMs < end ? 1 : 0;
    depth = Math.max(depth, clamp01(Math.min(falling, rising)));
  }
  return amountDb * depth;
}

const speechOf = new WeakMap<ProjectDoc["tracks"], Array<[number, number]>>();

/**
 * When someone speaks: clips on voice tracks, and captions, which cover people talking on camera.
 * In order, with those that touch joined, so that their ends are in order too.
 */
function speech(doc: ProjectDoc): Array<[number, number]> {
  let ranges = speechOf.get(doc.tracks);
  if (!ranges) {
    ranges = [];
    for (const track of doc.tracks) {
      if (track.role === "voice" && track.muted) continue;
      if (track.role !== "voice" && track.role !== "captions") continue;
      for (const clip of track.clips) {
        if (clip.type === "audio" && clip.muted) continue;
        ranges.push([clip.startMs, clipEnd(clip)]);
      }
    }
    ranges = joined(ranges);
    speechOf.set(doc.tracks, ranges);
  }
  return ranges;
}

function joined(ranges: Array<[number, number]>): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else result.push([start, end]);
  }
  return result;
}
