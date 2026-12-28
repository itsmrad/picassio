import type { Range } from "../pace.ts";
import type { WAY_NAMES } from "../schema.ts";
import { quiet } from "./quiet.ts";
import { run } from "./run.ts";
import { town } from "./town.ts";
import { two } from "./two.ts";

/** One way to tell a story: a line to choose it by, the text that is read once it is chosen, and its numbers. */
export interface Way {
  about: string;
  text: string;
  pace: Range;
  /** The courses that a story can take, by the names that the text gives them. */
  shapes?: string[];
  /** Its shots are chosen by code from the words, so only the words can be repaired. */
  byCode?: true;
}
export type WayName = (typeof WAY_NAMES)[number];

export const WAYS: Record<WayName, Way> = { town, quiet, run, two };

/** The words a minute that a voice has when nobody says. */
export const usualPace = (name: WayName) => {
  const [slow, fast] = WAYS[name].pace.wordsAMinute;
  return (slow + fast) / 2;
};

/** What a model reads once it chose. For a request that leaves all open it names a shape, or each project would begin with the same one. */
export function wayText(name: WayName, by = Math.random()): string {
  const { text, shapes } = WAYS[name];
  if (!shapes) return text;
  return `${text}\n\nIf the request fits several shapes, take ${shapes[Math.floor(by * shapes.length)]}, unless one of the last four has it.`;
}

interface Spoken {
  text: string;
}
/** All that is said in a film, so that the next story becomes another one. */
export const toldIn = (film: { narration?: Spoken[]; shots: { says?: Spoken[] }[] }) =>
  [...(film.narration ?? []), ...film.shots.flatMap(({ says }) => says ?? [])]
    .map(({ text }) => text)
    .join(" ");
