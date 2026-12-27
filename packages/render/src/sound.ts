import { type Clip, clipEnd, isSourced, type ProjectDoc, type SourcedClip } from "@picassio/core";
import { clamp01 } from "./animate.ts";

const fromDb = (db: number) => 10 ** (db / 20);

/**
 * Linear gain of an audible clip at a time: clip and track volume, mute, fades, and ducking.
 * The project's master gain is not included; apply it once to the finished mix.
 */
export function clipGain(doc: ProjectDoc, clip: Clip, timeMs: number): number {
  if (clip.type !== "audio" && clip.type !== "video") return 0;
  const track = doc.tracks.find((t) => t.clips.some((c) => c.id === clip.id));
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

/** Equal-power curve, so two clips fading across each other keep their loudness. */
const fade = (elapsedMs: number, lengthMs: number) =>
  lengthMs > 0 ? Math.sin((clamp01(elapsedMs / lengthMs) * Math.PI) / 2) : 1;

function duckingDb(doc: ProjectDoc, timeMs: number): number {
  const { enabled, amountDb, attackMs, releaseMs } = doc.audio.ducking;
  if (!enabled) return 0;
  let depth = 0;
  for (const [start, end] of speech(doc)) {
    if (start - attackMs > timeMs) break;
    // The music is already down when the first word starts.
    const falling = attackMs > 0 ? (timeMs - (start - attackMs)) / attackMs : 1;
    const rising = releaseMs > 0 ? (end + releaseMs - timeMs) / releaseMs : timeMs < end ? 1 : 0;
    depth = Math.max(depth, clamp01(Math.min(falling, rising)));
  }
  return amountDb * depth;
}

const speechOf = new WeakMap<ProjectDoc["tracks"], Array<[number, number]>>();

/** When someone speaks: clips on voice tracks, and captions, which cover people talking on camera. */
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
    ranges.sort((a, b) => a[0] - b[0]);
    speechOf.set(doc.tracks, ranges);
  }
  return ranges;
}

/** Where sound starts or stops it is faded this long, so that it does not click. */
export const EDGE_MS = 5;

/** Clips that play on in the same file without a jump. They are read, and heard, as one. */
export interface SoundRun {
  clips: SourcedClip[];
  startMs: number;
  /**
   * Where the last sound stops. When the same file goes on right after with a jump, such as music
   * that repeats, that is a little past the end of the last clip: the two fade into each other.
   */
  endMs: number;
}

const runsOf = new WeakMap<ProjectDoc["tracks"], SoundRun[]>();

/** Everything that is heard, track by track. */
export function soundRuns(doc: ProjectDoc): SoundRun[] {
  const known = runsOf.get(doc.tracks);
  if (known) return known;
  const runs: SoundRun[] = [];
  for (const track of doc.tracks) {
    if (track.muted) continue;
    let open: SoundRun | undefined;
    for (const clip of track.clips) {
      if (!isSourced(clip) || clip.muted || !doc.assets[clip.assetId]?.hasAudio) continue;
      const last = open?.clips.at(-1);
      if (open && last && playsOn(last, clip)) {
        open.clips.push(clip);
        open.endMs = clipEnd(clip);
        continue;
      }
      if (open && last?.assetId === clip.assetId && clipEnd(last) === clip.startMs) {
        // Only when the file has that much more sound. Otherwise it has to fade before its end.
        const sourceEndMs = last.inMs + (last.durationMs + EDGE_MS) * last.speed;
        if (sourceEndMs <= (doc.assets[clip.assetId]!.durationMs ?? 0)) open.endMs += EDGE_MS;
      }
      open = { clips: [clip], startMs: clip.startMs, endMs: clipEnd(clip) };
      runs.push(open);
    }
  }
  runsOf.set(doc.tracks, runs);
  return runs;
}

/** Splitting a clip rounds to whole milliseconds, so the parts may be off by a little. */
const playsOn = (a: SourcedClip, b: SourcedClip) =>
  a.assetId === b.assetId &&
  a.speed === b.speed &&
  clipEnd(a) === b.startMs &&
  Math.abs(a.inMs + a.durationMs * a.speed - b.inMs) <= Math.max(1, b.speed) + 0.5;

/** `clipGain` for a run, with soft edges. `endMs` is earlier than the run's when playing stops there. */
export function runGain(doc: ProjectDoc, run: SoundRun, timeMs: number, endMs = run.endMs): number {
  const edge = Math.min(1, (timeMs - run.startMs) / EDGE_MS, (endMs - timeMs) / EDGE_MS);
  if (edge <= 0) return 0;
  const clip = run.clips.find((c) => timeMs < clipEnd(c)) ?? run.clips.at(-1)!;
  return clipGain(doc, clip, Math.min(timeMs, clipEnd(clip))) * edge;
}
