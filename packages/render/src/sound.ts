import {
  type Clip,
  clipEnd,
  isSourced,
  type ProjectDoc,
  type SourcedClip,
  type Track,
} from "@picassio/core";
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

/** How much music is turned down at a time because someone speaks: 0 or less. */
export function duckingDb(doc: ProjectDoc, timeMs: number): number {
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

const speechOf = new WeakMap<
  ProjectDoc["tracks"],
  { assets: ProjectDoc["assets"]; ranges: Array<[number, number]> }
>();

/**
 * When someone speaks: clips on voice tracks, and captions over a picture with sound, which cover
 * people talking on camera. In order, with those that touch joined, so that their ends are in order too.
 */
function speech(doc: ProjectDoc): Array<[number, number]> {
  const known = speechOf.get(doc.tracks);
  if (known?.assets === doc.assets) return known.ranges;
  const rangesOf = (role: Track["role"], counts: (clip: Clip) => boolean) =>
    doc.tracks
      .filter((track) => track.role === role && (role === "captions" || !track.muted))
      .flatMap((track) => track.clips.filter(counts))
      .map((clip): [number, number] => [clip.startMs, clipEnd(clip)]);
  const isHeard = (clip: Clip) =>
    isSourced(clip) && !clip.muted && !!doc.assets[clip.assetId]?.hasAudio;
  const seen = joined([...rangesOf("main", isHeard), ...rangesOf("overlay", isHeard)]);
  const ranges = joined([
    ...rangesOf("voice", (clip) => clip.type !== "audio" || !clip.muted),
    // Where nobody is heard, captions are only read.
    ...rangesOf("captions", (clip) =>
      seen.some(([start, end]) => start < clipEnd(clip) && end > clip.startMs),
    ),
  ]);
  speechOf.set(doc.tracks, { assets: doc.assets, ranges });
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

const runsOf = new WeakMap<
  ProjectDoc["tracks"],
  { assets: ProjectDoc["assets"]; runs: SoundRun[] }
>();

/** Everything that is heard, track by track. */
export function soundRuns(doc: ProjectDoc): SoundRun[] {
  const known = runsOf.get(doc.tracks);
  if (known?.assets === doc.assets) return known.runs;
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
  runsOf.set(doc.tracks, { assets: doc.assets, runs });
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
