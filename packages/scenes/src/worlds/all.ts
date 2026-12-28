import { BAKERY } from "./bakery.ts";
import type { World } from "./blocks.ts";
import { BEDROOM, KITCHEN, SHOP } from "./home.ts";
import { BEACH, BUS_STOP, FOREST_EDGE, PARK, PLAYGROUND } from "./outdoors.ts";
import { CLASSROOM } from "./school.ts";
import { NIGHT_STREET, STREET } from "./street.ts";
import { SQUARE } from "./town.ts";
import { HOSPITAL, OFFICE, THEATRE } from "./work.ts";

/** Ready places with everything that stands around and everybody who belongs there. */
export const WORLDS: Record<string, World> = {
  square: SQUARE,
  street: STREET,
  "night-street": NIGHT_STREET,
  "bus-stop": BUS_STOP,
  park: PARK,
  playground: PLAYGROUND,
  beach: BEACH,
  "forest-edge": FOREST_EDGE,
  classroom: CLASSROOM,
  bakery: BAKERY,
  shop: SHOP,
  kitchen: KITCHEN,
  bedroom: BEDROOM,
  office: OFFICE,
  hospital: HOSPITAL,
  stage: THEATRE,
};
