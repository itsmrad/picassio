import { z } from "zod";
import { GESTURES } from "../run/tell.ts";
import { Board, type Camera, FEELINGS, type FilmInput, type MOODS } from "../schema.ts";
import { BOARD, boardProp, MIDDLE } from "./board.ts";
import { phrasesOf, startsOn } from "./phrases.ts";

/** Makes a film of two who explain something to one another. Code chooses the shots, not the model. */

export const TALK_PLACES = ["park", "square", "stage", "beach", "playground"] as const;

export const TwoLine = z.strictObject({
  who: z.string().max(31).describe("One of the two"),
  text: z.string().min(1).max(200).describe("3 to 14 words. *This* is stressed"),
  board: Board.omit({ isNew: true })
    .optional()
    .describe(
      "What is drawn while this is said. Without it the last one stays. {} is an empty one",
    ),
  feeling: z.enum(FEELINGS).optional(),
  does: z.enum(GESTURES).optional(),
  reacts: z.enum(FEELINGS).optional().describe("The face of the other one at that"),
});
export type TwoLine = z.infer<typeof TwoLine>;

export interface TwoStory {
  title: string;
  cast: Record<string, Record<string, unknown>>;
  lines: TwoLine[];
  place?: (typeof TALK_PLACES)[number] | undefined;
  mood?: (typeof MOODS)[number] | undefined;
}

const TEMPO = 112;
const TUNE = {
  play: ["marimba", "pluck", "bass"] as const,
  chords: "C Am Dm G C Am F G",
  tune: "E5 - G5 - E5 C5 - - C5 - E5 - C5 A4 - - D5 - F5 - D5 A4 - - B4 - D5 - G4 - - -",
  loud: 0.8,
};
/** Both from the front, and between and over them the board. */
const BOTH = {
  from: [0, 3.05, 8.3],
  to: [0, 3.05, 7.7],
  look: [0, 2.85, 0],
  lookTo: [0, 2.85, 0],
  ...{ lens: 36, size: "place" },
};
/** The board alone, with the tops of their heads. */
const NEAR_BOARD = {
  from: [0, 3.9, 5.1],
  to: [0, 3.95, 4.7],
  look: [0, MIDDLE - 0.7, -1.5],
  lookTo: [0, MIDDLE - 0.65, -1.5],
  ...{ lens: 36, size: "place", on: BOARD },
};
const HALF = 1.12;

export function twoFilm({ title, cast, lines, place = "park", mood = "day" }: TwoStory): FilmInput {
  const [left, right] = Object.keys(cast) as [string, string];
  const other = (who: string) => (who === left ? right : left);
  let board: TwoLine["board"];
  let turn = 0;
  const shots = lines.flatMap(({ who, text, board: own, feeling, does, reacts }, i) => {
    if (own) board = own;
    const hasBoard = !!board && Object.keys(board).length > 0;
    return phrasesOf(text).map((phrase, n, all) => {
      const isNew = !!own && !n && hasBoard;
      // The face of the one who hears it is the joke, so it gets the end of the line.
      const isReaction = !!reacts && n > 0 && n === all.length - 1;
      const isLarge = !!(own?.bars || own?.list);
      const alone = (on: string, size: Camera["size"], angle: number) => ({ on, size, angle });
      const views = [
        alone(who, "medium", who === left ? 12 : -12),
        alone(who, "close", who === left ? -10 : 10),
        { ...alone(who, "medium", 0), over: other(who) },
      ];
      const camera =
        isNew && isLarge
          ? NEAR_BOARD
          : isNew || (!i && !n)
            ? BOTH
            : isReaction
              ? { ...alone(other(who), "close", 0), move: "push" }
              : views[turn++ % views.length]!;
      const isOver = "over" in camera;
      const faces = (id: string) => ({
        at: [id === left ? -HALF : HALF, 0.3],
        facing: isOver ? other(id) : id === left ? 24 : -24,
        ...(id === who && feeling && { feeling }),
        ...(id !== who && reacts && { feeling: reacts }),
      });
      const looks = hasBoard && isNew;
      return {
        ...{ id: `s${i + 1}${n ? String.fromCharCode(97 + n) : ""}`, place, on: startsOn(phrase) },
        people: { [left]: faces(left), [right]: faces(right) },
        ...("from" in camera || isOver ? {} : { only: [camera.on] }),
        camera: { shake: 0.2, ...camera },
        does: [
          ...(does && !n ? [{ who, do: does, at: 0.05 }] : []),
          ...(looks && !does ? [{ who, do: "point", to: BOARD, at: 0.05, for: 1.3 }] : []),
          ...(looks ? [{ who: other(who), do: "look", to: BOARD, at: 0.1 }] : []),
        ],
        effects: [],
        ...(hasBoard && { board: { ...board, isNew } }),
      };
    });
  });
  return {
    ...{ title, way: "two", shape: "9:16", cast },
    places: { [place]: { from: place, mood, crowd: 5, props: [boardProp] } },
    narration: lines.map(({ who, text }, i) => ({ who, text, pause: i ? 0.2 : 0.02 })),
    score: { tempo: TEMPO, parts: [{ ...TUNE, shot: shots[0]!.id }] },
    shots,
  } as unknown as FilmInput;
}
