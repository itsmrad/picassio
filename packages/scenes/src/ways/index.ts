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
