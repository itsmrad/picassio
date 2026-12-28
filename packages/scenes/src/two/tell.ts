import { z } from "zod";
import { GESTURES } from "../run/tell.ts";
import { Board, FEELINGS, type FilmInput, type MOODS } from "../schema.ts";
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
/** The board, and under it both heads. */
const UNDER_BOARD = {
  from: [0, 3.9, 6.3],
  to: [0, 3.9, 5.9],
  look: [0, MIDDLE - 0.72, -1.5],
  lookTo: [0, MIDDLE - 0.72, -1.5],
  ...{ lens: 36, size: "place", on: BOARD },
};
const HALF = 1.05;
/** The same place without the board. */
const NEAR = "near";

export function twoFilm({ title, cast, lines, place = "park", mood = "day" }: TwoStory): FilmInput {
  const [left, right] = Object.keys(cast) as [string, string];
  const other = (who: string) => (who === left ? right : left);
  let board: TwoLine["board"];
  let turn = 0;
  let wasWide = false;
  const shots = lines.flatMap(({ who, text, board: own, feeling, does, reacts }, i) => {
    if (own) board = own;
    const hasBoard = !!board && Object.keys(board).length > 0;
    return phrasesOf(text).map((phrase, n, all) => {
      const isNew = !!own && !n && hasBoard;
      // The face of the one who hears it is the joke, so it gets the end of the line.
      const isEnd = n === all.length - 1;
      const isReaction = !!reacts && n > 0 && isEnd;
      const side = who === left ? 1 : -1;
      // From the board to the same board is a jump, not a cut.
      const canSeeBoard = hasBoard && !wasWide && !(isEnd && lines[i + 1]?.board);
      const views = [
        { on: who, size: "medium", angle: 14 * side },
        canSeeBoard ? UNDER_BOARD : { on: who, size: "medium", angle: -8 * side },
        { on: who, size: "close", angle: 10 * side, move: "push" },
      ];
      const camera =
        isNew || (!i && !n)
          ? UNDER_BOARD
          : isReaction
            ? { on: other(who), size: "close", angle: 0, move: "push" }
            : views[turn++ % views.length]!;
      const isWide = "from" in camera;
      wasWide = isWide;
      // The last picture is no waiting face.
      const deed = i === lines.length - 1 ? isEnd && (does ?? "shrug") : !n && does;
      const faces = (id: string) => ({
        at: [id === left ? -HALF : HALF, 0.3],
        facing: id === left ? 24 : -24,
        ...(id === who && feeling && { feeling }),
        ...(id !== who && reacts && { feeling: reacts }),
      });
      return {
        // Behind a single face half a board would only disturb.
        ...{ id: `s${i + 1}${n ? String.fromCharCode(97 + n) : ""}`, on: startsOn(phrase) },
        place: isWide ? place : NEAR,
        people: { [left]: faces(left), [right]: faces(right) },
        ...(!isWide && { only: [camera.on] }),
        camera: { shake: 0.2, ...camera },
        does: [
          ...(deed ? [{ who, do: deed, at: 0.05 }] : []),
          ...(isNew && !deed ? [{ who, do: "point", to: BOARD, at: 0.05, for: 1.3 }] : []),
          ...(isNew ? [{ who: other(who), do: "look", to: BOARD, at: 0.1 }] : []),
        ],
        effects: [],
        ...(isWide && hasBoard && { board: { ...board, isNew } }),
      };
    });
  });
  const there = { from: place, mood, crowd: 5 };
  return {
    ...{ title, way: "two", shape: "9:16", cast },
    places: { [place]: { ...there, props: [boardProp] }, [NEAR]: there },
    narration: lines.map(({ who, text }, i) => ({ who, text, pause: i ? 0.2 : 0.02 })),
    score: { tempo: TEMPO, parts: [{ ...TUNE, shot: shots[0]!.id }] },
    shots,
  } as unknown as FilmInput;
}
