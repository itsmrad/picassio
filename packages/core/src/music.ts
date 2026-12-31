import { SOUNDS, type Sound, soundClips } from "./sounds.ts";

/** Which music fits a film, where its beats fall, and where to start it so that the two meet. */

/** The kinds of film the assistant makes. */
export const FILMS = [
  "talk",
  "shorts",
  "footage",
  "photos",
  "ad",
  "explainer",
  "facts",
  "toys",
  "clips",
] as const;
export type Film = (typeof FILMS)[number];

/** Moods that fit a film of a kind when nobody has named one. */
const MOODS: Record<Film, string[]> = {
  talk: ["chill", "calm"],
  shorts: ["chill", "calm"],
  footage: ["adventurous", "happy", "energetic"],
  photos: ["adventurous", "happy", "nostalgic"],
  ad: ["happy", "elegant", "energetic"],
  explainer: ["curious", "chill"],
  facts: ["curious", "playful"],
  toys: ["funny", "playful"],
  clips: ["epic", "adventurous", "dreamy"],
};

/** Films without anybody speaking all along are cut to their music. */
export const isCutToMusic = (film: Film | undefined) =>
  film === "photos" || film === "footage" || film === "ad";

export const hasBeat = (sound: Sound) => sound.tempo !== null && sound.firstBeatMs !== undefined;

/**
 * A piece for a film. `seed` picks among those that fit, so that two films do not sound the same and
 * one film always gets the same answer. Pieces in `not` were tried already.
 */
export function chooseMusic(
  from: readonly Sound[],
  { film, mood, seed, not = [] }: { film?: Film; mood?: string; seed: string; not?: string[] },
): Sound {
  const music = from.filter((s) => s.kind === "music");
  const moods = mood ? [mood] : ((film && MOODS[film]) ?? ["calm", "chill"]);
  const inMood = music.filter((s) => moods.includes(s.group));
  const fitting = inMood.length ? inMood : music;
  const best = [
    fitting.filter((s) => !not.includes(s.id) && (!isCutToMusic(film) || hasBeat(s))),
    fitting.filter((s) => !not.includes(s.id)),
    fitting,
  ].find((some) => some.length)!;
  let sum = 0;
  for (const letter of seed) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
  return best[sum % best.length]!;
}

/** Times of the beats on the timeline, while a clip plays this piece. */
export function beatsIn(
  sound: Sound,
  { startMs, inMs, durationMs, speed = 1 }: Placed & { speed?: number },
): number[] {
  if (!hasBeat(sound)) return [];
  const every = 60_000 / sound.tempo!;
  const beats: number[] = [];
  for (let n = Math.ceil((inMs - sound.firstBeatMs!) / every); ; n++) {
    const atMs = startMs + (sound.firstBeatMs! + n * every - inMs) / speed;
    if (atMs >= startMs + durationMs) return beats;
    beats.push(atMs);
  }
}

interface Placed {
  startMs: number;
  inMs: number;
  durationMs: number;
}

/**
 * Where in its file music should start, so that the cuts of the film fall near its beats, and its rise
 * comes at `riseMs`. Times count from where the music starts.
 */
export function musicStart(
  sound: Sound,
  { cutsMs, riseMs }: { cutsMs: number[]; riseMs?: number },
): number {
  if (riseMs !== undefined && sound.risesMs?.length) {
    const { startMs, endMs } = sound.loop ?? { startMs: 0, endMs: sound.durationMs };
    const round = endMs - startMs;
    // A rise that comes too early in the piece is taken from a later round of it.
    const starts = sound.risesMs.map((ms) => {
      const repeats = sound.loop && ms >= startMs;
      const rounds = repeats ? Math.max(0, Math.ceil((riseMs - ms) / round)) : 0;
      return ms + rounds * round - riseMs;
    });
    const possible = starts.filter((ms) => ms >= 0 && ms < endMs);
    if (possible.length) return Math.round(possible[0]!);
  }
  if (!hasBeat(sound)) return 0;
  const every = 60_000 / sound.tempo!;
  const away = (ms: number, start: number) => {
    const since = (((ms + start - sound.firstBeatMs!) % every) + every) % every;
    return Math.min(since, every - since);
  };
  // The first beat of the film counts as a cut: that is where it begins.
  const moments = [0, ...cutsMs];
  let best = { start: 0, off: Number.POSITIVE_INFINITY };
  for (let start = 0; start < every; start += 5) {
    const off = moments.reduce((sum, ms) => sum + away(ms, start), 0);
    if (off < best.off - 0.001) best = { start, off };
  }
  return best.start;
}

/** The clips that play a piece from `inMs` on, for `lengthMs`. */
export function musicClips(sound: Sound, lengthMs: number, inMs = 0): Placed[] {
  // As if it had played before the film began.
  return soundClips(sound, inMs + lengthMs).flatMap((clip) => {
    const early = Math.min(clip.durationMs, Math.max(0, inMs - clip.startMs));
    if (early === clip.durationMs) return [];
    return [
      {
        startMs: Math.max(0, clip.startMs - inMs),
        inMs: clip.inMs + early,
        durationMs: Math.min(clip.durationMs - early, lengthMs - Math.max(0, clip.startMs - inMs)),
      },
    ];
  });
}

export const MUSIC_MOODS = [
  ...new Set(SOUNDS.filter((s) => s.kind === "music").map((s) => s.group)),
] as [string, ...string[]];
