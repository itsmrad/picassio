import type { Range } from "../pace.ts";
import type { WAY_NAMES } from "../schema.ts";
import { quiet } from "./quiet.ts";
import { town } from "./town.ts";

/** One way to tell a story: a line to choose it by, the text that is read once it is chosen, and its numbers. */
export interface Way {
  about: string;
  text: string;
  pace: Range;
}
export type WayName = (typeof WAY_NAMES)[number];

export const WAYS: Record<WayName, Way> = { town, quiet };

interface Spoken {
  text: string;
}
/** All that is said in a film, so that the next story becomes another one. */
export const toldIn = (film: { narration?: Spoken[]; shots: { says?: Spoken[] }[] }) =>
  [...(film.narration ?? []), ...film.shots.flatMap(({ says }) => says ?? [])]
    .map(({ text }) => text)
    .join(" ");
