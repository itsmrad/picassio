/**
 * Music and sound effects that come with the app. They need no key and no upload, and everyone may
 * use them in any video: all are in the public domain or made for this library. The files are in
 * `apps/server/library`, and adding one to a project gives an ordinary asset.
 */
export interface Sound {
  id: string;
  kind: "music" | "effect";
  /** Its name in the app. */
  name: string;
  /** The mood of music, or what sort of effect it is. */
  group: string;
  /** Beats per minute, or null without a steady beat. */
  tempo: number | null;
  durationMs: number;
  /** Playing on from `endMs` at `startMs` cannot be heard as a cut. Null for a single sound. */
  loop: { startMs: number; endMs: number } | null;
  /** When the first beat of a bar comes. Left out without a steady beat. */
  firstBeatMs?: number;
  /** When music clearly gets fuller, the strongest first. They fall on a beat if there is one. */
  risesMs?: number[];
}

/** Music is levelled to -20 LUFS, ambience to -26 LUFS, and other effects to a peak of -3 dB. */
export const SOUNDS: readonly Sound[] = [
  {
    id: "easy-stroll",
    kind: "music",
    name: "Easy stroll",
    group: "calm",
    tempo: 120,
    durationMs: 57999,
    loop: { startMs: 500, endMs: 56499 },
    firstBeatMs: 1929,
  },
  {
    id: "morning-walk",
    kind: "music",
    name: "Morning walk",
    group: "playful",
    tempo: 140,
    durationMs: 56857,
    loop: { startMs: 500, endMs: 55357 },
    firstBeatMs: 4,
    risesMs: [29147],
  },
  {
    id: "small-fair",
    kind: "music",
    name: "Small fair",
    group: "playful",
    tempo: 90,
    durationMs: 66000,
    loop: { startMs: 500, endMs: 64500 },
    firstBeatMs: 9,
    risesMs: [18676],
  },
  {
    id: "looking-back",
    kind: "music",
    name: "Looking back",
    group: "nostalgic",
    tempo: 120,
    durationMs: 66000,
    loop: { startMs: 500, endMs: 64500 },
    firstBeatMs: 508,
    risesMs: [30508, 20508, 4508],
  },
  {
    id: "good-news",
    kind: "music",
    name: "Good news",
    group: "happy",
    tempo: 120,
    durationMs: 66000,
    loop: { startMs: 500, endMs: 64500 },
    firstBeatMs: 4,
  },
  {
    id: "sunny-side",
    kind: "music",
    name: "Sunny side",
    group: "happy",
    tempo: 82.5,
    durationMs: 71818,
    loop: { startMs: 500, endMs: 70318 },
    firstBeatMs: 222,
  },
  {
    id: "night-skate",
    kind: "music",
    name: "Night skate",
    group: "energetic",
    tempo: 130,
    durationMs: 62923,
    loop: { startMs: 500, endMs: 61423 },
    firstBeatMs: 1396,
  },
  {
    id: "robot-dance",
    kind: "music",
    name: "Robot dance",
    group: "energetic",
    tempo: 120,
    durationMs: 70000,
    loop: { startMs: 500, endMs: 68500 },
    firstBeatMs: 672,
  },
  {
    id: "on-the-move",
    kind: "music",
    name: "On the move",
    group: "tense",
    tempo: 85,
    durationMs: 58460,
    loop: { startMs: 500, endMs: 56960 },
    firstBeatMs: 642,
    risesMs: [20407, 48642],
  },
  {
    id: "open-question",
    kind: "music",
    name: "Open question",
    group: "tense",
    tempo: null,
    durationMs: 52346,
    loop: { startMs: 500, endMs: 50846 },
  },
  {
    id: "warm-strings",
    kind: "music",
    name: "Warm strings",
    group: "tender",
    tempo: null,
    durationMs: 58349,
    loop: { startMs: 500, endMs: 56849 },
    risesMs: [49250, 35250],
  },
  {
    id: "whoosh-soft",
    kind: "effect",
    name: "Soft whoosh",
    group: "whoosh",
    tempo: null,
    durationMs: 900,
    loop: null,
  },
  {
    id: "whoosh-fast",
    kind: "effect",
    name: "Fast whoosh",
    group: "whoosh",
    tempo: null,
    durationMs: 400,
    loop: null,
  },
  {
    id: "riser",
    kind: "effect",
    name: "Riser",
    group: "riser",
    tempo: null,
    durationMs: 3000,
    loop: null,
  },
  {
    id: "pop",
    kind: "effect",
    name: "Pop",
    group: "pop",
    tempo: null,
    durationMs: 151,
    loop: null,
  },
  {
    id: "click",
    kind: "effect",
    name: "Click",
    group: "click",
    tempo: null,
    durationMs: 107,
    loop: null,
  },
  {
    id: "tick",
    kind: "effect",
    name: "Tick",
    group: "click",
    tempo: null,
    durationMs: 71,
    loop: null,
  },
  {
    id: "thud-soft",
    kind: "effect",
    name: "Soft thud",
    group: "hit",
    tempo: null,
    durationMs: 472,
    loop: null,
  },
  {
    id: "hit-deep",
    kind: "effect",
    name: "Deep hit",
    group: "hit",
    tempo: null,
    durationMs: 446,
    loop: null,
  },
  {
    id: "bell",
    kind: "effect",
    name: "Bell",
    group: "ding",
    tempo: null,
    durationMs: 1122,
    loop: null,
  },
  {
    id: "chime",
    kind: "effect",
    name: "Bright chime",
    group: "ding",
    tempo: null,
    durationMs: 576,
    loop: null,
  },
  {
    id: "page-turn",
    kind: "effect",
    name: "Page turn",
    group: "paper",
    tempo: null,
    durationMs: 1131,
    loop: null,
  },
  {
    id: "paper",
    kind: "effect",
    name: "Paper rustle",
    group: "paper",
    tempo: null,
    durationMs: 597,
    loop: null,
  },
  {
    id: "rain",
    kind: "effect",
    name: "Rain",
    group: "ambience",
    tempo: null,
    durationMs: 20000,
    loop: { startMs: 500, endMs: 18500 },
  },
  {
    id: "night",
    kind: "effect",
    name: "Night crickets",
    group: "ambience",
    tempo: null,
    durationMs: 12452,
    loop: { startMs: 500, endMs: 10952 },
  },
  {
    id: "traffic",
    kind: "effect",
    name: "Traffic",
    group: "ambience",
    tempo: null,
    durationMs: 17668,
    loop: { startMs: 500, endMs: 16168 },
  },
];

/** Not good enough to be chosen for someone. People can still add them, and projects with them keep them. */
const SET_ASIDE = ["whoosh-soft", "whoosh-fast", "thud-soft", "traffic"];

/** What the assistant and the studio may choose from. */
export const CHOSEN_SOUNDS = SOUNDS.filter((s) => !SET_ASIDE.includes(s.id));

export const findSound = (id: string) => SOUNDS.find((s) => s.id === id);

/**
 * The clips that play a sound for `lengthMs`, repeating it when it can loop. Times count from the
 * start of the first clip.
 */
export function soundClips({ loop, durationMs }: Sound, lengthMs: number) {
  const clips: Array<{ startMs: number; inMs: number; durationMs: number }> = [];
  let inMs = 0;
  for (let startMs = 0; startMs < lengthMs; ) {
    const left = lengthMs - startMs;
    // The last clip may use the ending after the loop.
    const rest = durationMs - inMs;
    const length = Math.min(left, !loop || left <= rest ? rest : loop.endMs - inMs);
    clips.push({ startMs, inMs, durationMs: length });
    if (!loop) break;
    startMs += length;
    inMs = loop.startMs;
  }
  return clips;
}
