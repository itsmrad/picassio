import { BAKERY } from "./bakery.ts";
import type { World } from "./blocks.ts";
import { WAR_CAMP, WINTER_GATE } from "./frontier.ts";
import { BEDROOM, KITCHEN, SHOP } from "./home.ts";
import { BEACH, BUS_STOP, FOREST_EDGE, PARK, PLAYGROUND } from "./outdoors.ts";
import { THRONE_HALL } from "./palace.ts";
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
  "throne-hall": THRONE_HALL,
  "war-camp": WAR_CAMP,
  "winter-gate": WINTER_GATE,
};

/** The names of the signs that a story can write on in a ready place. */
export function signsOf(place = ""): string[] {
  if (!Object.hasOwn(WORLDS, place)) return [];
  const { sides = [], floor = [], litter = [], loose = [] } = WORLDS[place]!.around(false);
  const all = [...floor, ...litter, ...[...sides, ...loose].flatMap((one) => one.pieces)];
  return [...new Set(all.flatMap(({ shape, name }) => (shape === "words" && name ? [name] : [])))];
}
