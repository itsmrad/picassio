import type { World } from "./blocks.ts";
import { SQUARE } from "./town.ts";

/** Ready places with everything that stands around and everybody who belongs there. */
export const WORLDS: Record<string, World> = {
  square: SQUARE,
};
