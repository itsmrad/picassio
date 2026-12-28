import type { Camera } from "./schema.ts";

/** What each moment of a story asks of its picture. The camera takes it where the shot says nothing else. */
export interface Moment {
  camera: Partial<Pick<Camera, "size" | "height" | "angle" | "move" | "much" | "shake">>;
  /** Who moves, the light, and the sound. */
  about: string;
  /** How long it is held, in a film that is told slowly. */
  seconds: [number, number];
  /** What stands before it and after it. */
  between: [string, string];
}

/** shortcut: the degrees and seconds are set by eye, change them when films have been watched and compared. */
export const MOMENTS = {
  arrival: {
    camera: { size: "wide", height: 9, angle: 40 },
    about: "they enter and stop; the place is heard before the music",
    seconds: [1.5, 3],
    between: ["a detail", "their face"],
  },
  wish: {
    camera: { size: "medium", height: 5, angle: 35 },
    about: "the eyes go there, then a hand; warm",
    seconds: [1, 2.5],
    between: ["the thing", "what stops them"],
  },
  threat: {
    camera: { size: "medium", height: 5, angle: 25 },
    about: "it comes, they stop; darker, one sound without music",
    seconds: [1, 3],
    between: ["calm", "the hero's eyes"],
  },
  discovery: {
    camera: { size: "close", height: 3, angle: 15, move: "push", much: 0.6 },
    about: "all stop, the eyes go first; the music drops",
    seconds: [1, 2],
    between: ["a look", "the thing"],
  },
  decision: {
    camera: { size: "close", height: 3, angle: 25 },
    about: "nobody moves, then one deed; silence",
    seconds: [1, 2.5],
    between: ["both choices", "the deed, full"],
  },
  lie: {
    camera: { size: "medium", height: 5, angle: 30 },
    about: "a hand hides the truth, which we see behind; cheerful",
    seconds: [1.5, 2.5],
    between: ["the truth", "the listener's face"],
  },
  joke: {
    camera: { size: "full", height: 4, angle: 20, much: 0, shake: 0 },
    about: "cause and body in one picture, all are serious; silence, then the hit",
    seconds: [1.5, 3],
    between: ["a clear setup", "a calm face"],
  },
  loss: {
    camera: { size: "wide", height: 24, angle: 50, move: "pull", much: 0.5 },
    about: "empty space beside them, almost nobody moves; grey, no music",
    seconds: [2, 4],
    between: ["the same view, full", "the thing left behind"],
  },
  reveal: {
    camera: { size: "place", height: 5, angle: 20, move: "pull" },
    about: "the world moves, the hero does not; other light, silence, one hit",
    seconds: [1.5, 3],
    between: ["the face that sees it", "all faces"],
  },
} satisfies Record<string, Moment>;
export type MomentName = keyof typeof MOMENTS;
export const MOMENT_NAMES = Object.keys(MOMENTS) as [MomentName, ...MomentName[]];

/** The shot with the camera of its moment, under what it says itself. Anything unreadable is left to the schema. */
export function directed<S>(shot: S): S {
  const { moment, camera } = (shot ?? {}) as { moment?: string; camera?: object };
  if (!moment || !Object.hasOwn(MOMENTS, moment)) return shot;
  if (camera !== undefined && (camera === null || typeof camera !== "object")) return shot;
  return { ...shot, camera: { ...MOMENTS[moment as MomentName].camera, ...camera } };
}

/** For a model that writes a scene: one line for each. */
export const momentsText = () =>
  Object.entries<Moment>(MOMENTS)
    .map(
      ([
        name,
        {
          about,
          seconds,
          between: [before, after],
        },
      ]) => `${name}: ${about}; ${seconds.join("-")}s; ${before} > ${after}`,
    )
    .join("\n");
