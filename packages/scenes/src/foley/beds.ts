import type { PlannedShot } from "../plan.ts";
import type { BEDS } from "./takes.ts";

/** Which recordings of places are heard under a shot. */

export type Bed = (typeof BEDS)[number];
/** Each bed goes round without a seam, left and right, at 48 kHz. */
export type Beds = Partial<Record<Bed, [Float32Array, Float32Array]>>;
type Loud = Partial<Record<Bed, number>>;

/** Of ready places: by day or with its lights on, when all have gone, and at night. */
const PLACES: Record<string, { full: Loud; empty?: Loud; night?: Loud }> = {
  square: { full: { square: 1 }, empty: { park: 0.8 }, night: { night: 0.35, street: 0.3 } },
  street: { full: { street: 1 }, night: { street: 0.5, night: 0.25 } },
  "night-street": { full: { street: 0.6, night: 0.25 }, night: { street: 0.5, night: 0.25 } },
  "bus-stop": { full: { "bus-stop": 1 }, empty: { street: 1 }, night: { street: 0.5 } },
  park: { full: { park: 1 }, night: { night: 0.6 } },
  playground: { full: { playground: 1 }, empty: { park: 0.8 }, night: { night: 0.6 } },
  beach: { full: { beach: 1 } },
  "forest-edge": { full: { forest: 1 }, night: { night: 0.6 } },
  classroom: { full: { classroom: 0.9 }, empty: { bedroom: 0.6 } },
  bakery: { full: { bakery: 0.9 }, empty: { kitchen: 0.5 } },
  shop: { full: { shop: 0.9 }, empty: { kitchen: 0.6 } },
  kitchen: { full: { kitchen: 0.7 } },
  bedroom: { full: { bedroom: 0.6 } },
  office: { full: { office: 0.9 } },
  hospital: { full: { hospital: 0.7 } },
  stage: { full: { stage: 0.8 }, empty: { bedroom: 0.6 } },
};
const DAY = ["day", "golden", "grey", "cosy", "warm"];

export function bedsOf({ place, mood, weather }: PlannedShot): Loud {
  const has = (like: RegExp) => place.props.some((p) => like.test(p.prop));
  const isDay = DAY.includes(mood);
  const loud: Loud = {};
  const ready = PLACES[place.from ?? ""];
  if (ready) {
    const isNight = !isDay && !place.inside;
    // Nobody murmurs where nobody is, nor in a place that has turned dark.
    const isEmpty = place.crowd === 0 || !isDay;
    Object.assign(loud, (isNight && ready.night) || (isEmpty && ready.empty) || ready.full);
  } else if (place.inside) {
    if (mood !== "underground" && place.wall !== "stone")
      loud[has(/^fridge$/) ? "kitchen" : "bedroom"] = 0.6;
  } else if (place.ground === "sand" || place.ground === "water") loud.beach = 1;
  else if (place.ground !== "snow" && weather !== "snow") {
    const isTown =
      has(/^(house|tower|streetlight|car)$/) ||
      ["road", "paving", "cobbles"].includes(place.ground ?? "");
    if (isTown && place.ground !== "dirt") loud.street = isDay ? 1 : 0.5;
    else if (isDay) loud[has(/^(tree|pine)$/) ? "forest" : "park"] = 1;
    if (!isDay) loud.night = 0.5;
  }
  if (weather === "rain") {
    // Birds and crickets hide, and people are drowned.
    for (const bed of Object.keys(loud) as Bed[]) loud[bed]! *= place.inside ? 0.8 : 0.25;
    delete loud.night;
    loud.rain = place.inside ? 0.35 : 1;
  }
  if (has(/^(fireplace|campfire)$/)) loud.fire = 0.6;
  return loud;
}
