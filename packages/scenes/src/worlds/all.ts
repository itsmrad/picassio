import { BAKERY } from "./bakery.ts";
import type { World } from "./blocks.ts";
import { CLASSROOM } from "./school.ts";
import { NIGHT_STREET, STREET } from "./street.ts";
import { SQUARE } from "./town.ts";

/** Ready places with everything that stands around and everybody who belongs there. */
export const WORLDS: Record<string, World> = {
  square: SQUARE,
  street: STREET,
  "night-street": NIGHT_STREET,
  classroom: CLASSROOM,
  bakery: BAKERY,
};
