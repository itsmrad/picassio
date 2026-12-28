import { z } from "zod";
import { type Camera, FEELINGS, type FilmInput, type MOODS } from "../schema.ts";
import { phrasesOf, startsOn } from "../two/phrases.ts";
import { SPEED } from "./course.ts";

/** Makes a film of a story that is told over an endless run. Code chooses the shots, not the model. */

export const GESTURES = [
  ...(["wave", "laugh", "shrug", "nod", "shake-head", "clap", "dance"] as const),
  ...(["cover-face", "raise-arms", "jump", "shiver"] as const),
] as const;

const Beside = z.strictObject({
  who: z.string().max(31).describe("A name from cast"),
  how: z
    .enum(["runs", "stands"])
    .describe("runs along with the runner, or stands beside the course and is passed"),
  does: z.enum(GESTURES).optional(),
  holds: z.string().max(30).optional().describe("A small ready prop, such as bowl or phone"),
  feeling: z.enum(FEELINGS).optional(),
});
export const RunLine = z.strictObject({
  text: z
    .string()
    .min(1)
    .max(300)
    .describe("One or two sentences, as they are spoken. *This* is stressed"),
  shows: z.array(Beside).max(2).optional().describe("Whom the words speak of: they appear then"),
  feeling: z.enum(FEELINGS).optional().describe("The runner's face, which is seen then"),
});
export type RunLine = z.infer<typeof RunLine>;

export interface RunStory {
  title: string;
  /** The name on the post that opens it. */
  from?: string | undefined;
  runner: Record<string, unknown>;
  cast?: Record<string, Record<string, unknown>> | undefined;
  lines: RunLine[];
  mood?: (typeof MOODS)[number] | undefined;
}
export const RUNNER = "me";
/** The picture is not cut inside a sentence, unless that has more words than this. */
const SENTENCE = 18;

type View = Pick<Camera, "angle" | "size"> & { height?: number; move?: Camera["move"] };
/** From behind we see where it goes, from the front the face, and from the side the jumps. */
const BEHIND: View[] = [
  { angle: 180, size: "place" },
  { angle: 202, size: "full" },
  { angle: 160, size: "place", height: 30 },
  { angle: 180, size: "full", height: 12 },
];
const FRONT: View[] = [
  { angle: 24, size: "medium" },
  { angle: -30, size: "full" },
  { angle: 8, size: "close", move: "push" },
];
const SIDE: View[] = [
  { angle: 84, size: "wide", height: 8 },
  { angle: -84, size: "wide", height: 8 },
];
/** Which of them comes next when nothing asks for one. */
const ORDER = [BEHIND, FRONT, BEHIND, SIDE] as const;

/** Beside the runner, and ahead of them: always on the far side of the lens, or they would hide the runner. */
const ALONG = {
  behind: [
    [1.35, 1.6],
    [-1.35, 2.6],
  ],
  front: [
    [1.6, -0.9],
    [-1.6, -1.3],
  ],
} as const;
const PASSED = [
  [3.5, 11],
  [-3.5, 13],
] as const;

/** Two beats for each jump. */
const TEMPO = 120;
const TUNE = {
  play: ["marimba", "pluck", "bass"] as const,
  chords: "Am F C G Am F Dm E",
  tune: "A4 - C5 E5 - D5 C5 - A4 - F4 A4 - C5 - - G4 - C5 E5 - G5 E5 - D5 - B4 D5 - B4 G4 -",
};

/** Which phrase names somebody, and how many of its words come before that. Without a name, the first. */
function namedIn(phrases: string[], who: string) {
  const name = who.toLowerCase();
  const plain = (word: string) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "");
  const places = phrases.map((phrase) =>
    phrase.split(/\s+/).findIndex((word) => plain(word).startsWith(name)),
  );
  const phrase = Math.max(
    0,
    places.findIndex((before) => before >= 0),
  );
  return { phrase, before: Math.max(0, places[phrase]!) };
}
/** Blocks that somebody runs while one word is spoken, and the farthest that a face still counts. */
const EACH_WORD = SPEED / 2.7;
const FARTHEST = 26;

export function runFilm({ title, from, runner, cast = {}, lines, mood = "day" }: RunStory) {
  const last = lines.length - 1;
  const taken = { behind: 0, front: 0, side: 0 };
  const next = (of: View[], name: keyof typeof taken) => of[taken[name]++ % of.length]!;
  let turn = 0;
  const shots = lines.flatMap(({ text, shows = [], feeling }, i) =>
    phrasesOf(text, SENTENCE).map((phrase, n, all) => {
      const id = `s${i + 1}${n ? String.fromCharCode(97 + n) : ""}`;
      // Whoever runs along stays for the whole line. Whoever is passed is passed once, right after they are named.
      const there = shows.filter(
        ({ who, how }) => how === "runs" || namedIn(all, who).phrase === n,
      );
      const isPassing = there.some(({ how }) => how === "stands");
      const kind = isPassing
        ? BEHIND
        : !i && !n
          ? FRONT
          : (feeling && !n) || (there.length && n % 2 === 0) || i === last
            ? FRONT
            : ORDER[turn++ % ORDER.length]!;
      const name = kind === BEHIND ? "behind" : kind === FRONT ? "front" : "side";
      // Under the post there is room for one who is small, and from the front.
      const view: View =
        !i && !n
          ? { angle: 14, size: "wide" }
          : there.length && kind === FRONT
            ? { angle: i % 2 ? 12 : -12, size: "full" }
            : next(kind, name);
      const count = { runs: 0, stands: 0 };
      const people = Object.fromEntries(
        there.map(({ who, how, holds, feeling: own }) => {
          const place = count[how]++ % 2;
          const [beside, ahead] = (
            how === "runs" ? ALONG[kind === FRONT ? "front" : "behind"] : PASSED
          )[place]!;
          const later = how === "runs" ? 0 : namedIn(all, who).before * EACH_WORD;
          const at = [beside, Math.min(FARTHEST, ahead + later)];
          const own_ = { at, ...(holds && { holds }), ...(own && { feeling: own }) };
          return [who, how === "runs" ? own_ : { ...own_, facing: RUNNER }];
        }),
      );
      return {
        ...{ id, place: "course", on: startsOn(phrase) },
        only: [RUNNER, ...Object.keys(people)],
        people: { [RUNNER]: feeling ? { at: [0, 0], feeling } : { at: [0, 0] }, ...people },
        camera: { on: RUNNER, move: "still", ...view },
        does: there.flatMap(({ who, how, does }) => {
          const at = how === "runs" ? 0 : (namedIn(all, who).before * EACH_WORD) / SPEED;
          return does ? [{ who, do: does, at, for: 2.2 }] : [];
        }),
        effects: [],
      };
    }),
  );
  const [first] = phrasesOf(lines[0]!.text, 40);
  return {
    ...{ title, way: "run", shape: "9:16" },
    card: { name: from ?? "Anonymous", text: first!.replaceAll("*", "").slice(0, 200) },
    cast: { ...cast, [RUNNER]: { kind: "person", ...runner } },
    places: {
      course: { mood, ground: "paving", course: { name: title.slice(0, 40), runner: RUNNER } },
    },
    narration: [{ who: RUNNER, text: lines.map(({ text }) => text.trim()).join(" "), pause: 0 }],
    score: { tempo: TEMPO, parts: [{ ...TUNE, shot: shots[0]!.id }] },
    shots,
  } as unknown as FilmInput;
}
