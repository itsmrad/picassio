import { Acting } from "../act.ts";
import { isFourLegged } from "../animals.ts";
import { thingOf } from "../deeds/table.ts";
import type { PlannedDeed, PlannedShot, PlannedSound } from "../plan.ts";
import type { Pose } from "../pose.ts";
import { PROPS } from "../ready.ts";
import type { GROUNDS, Place, Prop } from "../schema.ts";
import { clamp, seeded } from "../sums.ts";
import { tried } from "../tried.ts";
import { WORLDS } from "../worlds/all.ts";
import type { Piece } from "../worlds/blocks.ts";
import type { Stuff } from "./make.ts";
import type { SoundName } from "./sounds.ts";

/**
 * Finds every moment of a shot at which something touches something, from the same sums that move
 * the figures. So a foot is heard when the drawn foot lands, whatever the words of the scene say.
 */

export interface Contact {
  /** Seconds from the start of the shot. */
  at: number;
  sound: SoundName;
  stuff: Stuff;
  size: number;
  /** For what goes on for a while. */
  seconds: number;
  /** In dB, on top of how loud such a sound is. */
  louder: number;
  who: string;
  do: string;
}
type Touch = Partial<Contact> & Pick<Contact, "at" | "sound">;

const FLOOR: Record<(typeof GROUNDS)[number], Stuff> = {
  ...{ grass: "grass", snow: "snow", sand: "sand", dirt: "earth", road: "stone", stone: "stone" },
  ...{ wood: "wood", tiles: "stone", water: "water", paving: "stone", cobbles: "stone" },
};
const MATTER: Record<string, Stuff> = {
  ...{ wood: "wood", cloth: "cloth", metal: "metal", glass: "glass", stone: "stone" },
  ...{ brick: "stone", tiles: "stone", plaster: "stone", grass: "grass", snow: "snow" },
};
/** Where the largest part says too little: a car is painted, a cup rings, a cake is soft. */
const OWN: Record<string, Stuff> = {
  ...{ car: "metal", fridge: "metal", streetlight: "metal", key: "metal", sword: "metal" },
  ...{ bowl: "glass", cup: "glass", phone: "glass", tv: "hollow", robot: "hollow", ball: "hollow" },
  ...{ cake: "cloth", book: "cloth", letter: "cloth", gift: "cloth", umbrella: "cloth" },
  ...{ bed: "cloth", sofa: "cloth", window: "glass", campfire: "wood", flowers: "grass" },
  ...{ bush: "grass", mushroom: "cloth", pumpkin: "hollow", lantern: "metal", counter: "wood" },
};

export const floorOf = (place: Place): Stuff =>
  FLOOR[place.ground ?? (place.inside ? "wood" : "grass")];

/** What a prop is made of, by the largest of its parts. */
export function stuffOf(prop: Prop): Stuff {
  const own = Object.hasOwn(OWN, prop.prop) ? OWN[prop.prop] : undefined;
  if (own) return own;
  const ready = Object.hasOwn(PROPS, prop.prop) ? PROPS[prop.prop] : undefined;
  const parts = prop.parts ?? [
    ...(ready?.parts("#888888") ?? []),
    ...(ready?.door?.parts("#888888") ?? []),
  ];
  const much = new Map<Stuff, number>();
  for (const { material, size } of parts) {
    if (material === "glow") continue;
    const stuff = MATTER[material] ?? "hollow";
    much.set(stuff, (much.get(stuff) ?? 0) + size[0] * size[1] * size[2]);
  }
  return [...much].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "wood";
}

/** What somebody at this spot stands on. */
function under(place: Place, x: number, z: number): Stuff {
  const rug = place.props.some(
    (p) =>
      p.prop === "rug" &&
      Math.abs(p.at[0] - x) < 1.8 * p.size &&
      Math.abs(p.at[2] - z) < 1.3 * p.size,
  );
  return rug || isOnCarpet(place, x, z) ? "cloth" : floorOf(place);
}

/** Ready places have carpets that no scene can name. */
const carpets = new Map<string, Piece[]>();
function isOnCarpet({ from = "" }: Place, x: number, z: number) {
  const world = Object.hasOwn(WORLDS, from) ? WORLDS[from] : undefined;
  if (!world) return false;
  const known = carpets.get(from);
  const all =
    known ?? (world.around(false).floor ?? []).filter(({ material }) => material === "cloth");
  if (!known) carpets.set(from, all);
  return all.some(
    ({ at, size }) => Math.abs(at[0] - x) < size[0] / 2 && Math.abs(at[2] - z) < size[2] / 2,
  );
}

/** How far both arms point inwards when the palms touch, by the shoulders and arms in classic.ts. */
const MEET = 1.35;

/** How finely the movements are read, in seconds. A tenth of a frame. */
const FINE = 1 / 240;

/** The moments at which this is at a top of at least `least`. */
function topsOf(of: (t: number) => number, from: number, to: number, least: number): number[] {
  const found: number[] = [];
  let [last, now] = [0, of(from)];
  for (let t = from; t < to; t += FINE) {
    const next = of(t + FINE);
    if (now > least && now > last && now >= next && t - (found.at(-1) ?? -1) > 0.08) found.push(t);
    [last, now] = [now, next];
  }
  return found;
}

/** When each foot lands: the moment at which the drawn legs are farthest apart. */
function stepsOf(acting: Acting, id: string, from: number, to: number): number[] {
  const apart = (t: number) => {
    const { legL, legR, pace } = acting.pose(id, t);
    return pace > 0.08 ? Math.abs(legL - legR) : 0;
  };
  const found = topsOf(apart, from, to, 0.25);
  // At the end of the way the other foot is put beside the first.
  const last = found.at(-1);
  for (let t = last ?? to; t < to; t += FINE)
    if (!apart(t)) return t - last! > 0.12 ? [...found, t] : found;
  return found;
}

/** Times at which something that goes to and fro is at its end: `first`, and then every `every`. */
const beats = (first: number, every: number, long: number, soft = 0.1) =>
  Array.from({ length: 40 }, (_, i) => first + i * every).filter(
    (t) => t > soft && t < long - 0.08,
  );

/** All contacts of a shot, in order. */
export function contactsOf(shot: PlannedShot): Contact[] {
  const acting = new Acting(shot);
  const { place } = shot;
  const found: Contact[] = [];
  const propOf = (name: unknown) => place.props.find((p) => p.id && p.id === name);
  const nearest = (x: number, z: number, far: number, like?: (p: Prop) => boolean) =>
    place.props
      .filter((p) => !like || like(p))
      .map((prop) => ({ prop, far: Math.hypot(prop.at[0] - x, prop.at[2] - z) }))
      .filter((p) => p.far < far)
      .sort((a, b) => a.far - b.far)[0]?.prop;

  for (const deed of shot.does) {
    const isFigure = !!shot.cast[deed.who];
    const thing = propOf(deed.who);
    if (!isFigure && !thing) continue;
    const add = (...touches: Touch[]) => {
      for (const touch of touches) {
        const at = deed.at + touch.at;
        if (at >= shot.seconds || at < 0) continue;
        const { seconds = deed.for } = touch;
        found.push({
          ...{ size: 1, louder: 0, stuff: "wood", who: deed.who, do: deed.do, ...touch, at },
          // Nothing goes on into the next picture.
          seconds: Math.min(seconds, shot.seconds - at),
        });
      }
    };
    if (thing) {
      ofThing(deed, thing, floorOf(place), add);
      continue;
    }
    const figure = shot.cast[deed.who]!;
    const { size } = figure;
    const { x, z } = acting.stand(deed.who, deed.at, false);
    const floor = under(place, x, z);
    const target = propOf(thingOf(deed) ?? deed.to);
    /** What the hand is on. */
    const touched = (): Stuff => {
      if (typeof deed.to === "string" && shot.cast[deed.to]) return "cloth";
      const prop = target ?? nearest(x, z, 2.5, (p) => p.prop !== "rug");
      return prop ? stuffOf(prop) : floor;
    };
    if (deed.do === "walk" || deed.do === "run") {
      const mine = shot.does.filter((d) => d.who === deed.who && ["walk", "run"].includes(d.do));
      const end = Math.min(shot.seconds, ...mine.filter((d) => d.at > deed.at).map((d) => d.at));
      const louder = deed.do === "run" ? 4 : 0;
      for (const at of stepsOf(acting, deed.who, deed.at, end)) {
        const now = acting.stand(deed.who, at, false);
        const stuff = under(place, now.x, now.z);
        const sound = isFourLegged(figure) ? "paws" : "step";
        add({ at: at - deed.at, sound, stuff, size, louder: louder + 6 * Math.log2(size) });
      }
      continue;
    }
    ofFigure(
      deed,
      {
        ...{ acting, size, floor, touched },
        seat: () => {
          const seat = nearest(x, z, 1.4, (p) => /chair|stool|bed|sofa|bench|crate/.test(p.prop));
          return seat ? stuffOf(seat) : floor;
        },
      },
      add,
    );
  }
  return found.sort((a, b) => a.at - b.at);
}

interface Body {
  acting: Acting;
  size: number;
  floor: Stuff;
  /** What the hand is on, and what they sit on. */
  touched: () => Stuff;
  seat: () => Stuff;
}

/** How far into the deed it happens. The numbers are those of the movements in act.ts. */
function ofFigure(
  deed: PlannedDeed,
  { acting, size, floor, touched, seat }: Body,
  add: (...touches: Touch[]) => void,
) {
  const long = deed.for;
  // A deed that knows its own moments of contact says so, from the start of the shot.
  const told = (deed.contacts ?? []).map((at) => at - deed.at);
  const moment = told[0] ?? 0;
  const each = (touch: Omit<Touch, "at">) => add(...told.map((at) => ({ ...touch, at }) as Touch));
  const arms = (of: (pose: Pose) => number, least: number) =>
    topsOf(
      (t) => of(acting.pose(deed.who, t)),
      deed.at,
      Math.min(deed.at + long, acting.shot.seconds),
      least,
    ).map((t) => t - deed.at);
  switch (deed.do as string) {
    case "knock": {
      const wished = beats(Math.PI / 28, Math.PI / 7, long);
      // An arm that goes down swings forward too, and knocks on nothing.
      const fist = arms(({ armR }) => armR[2], 0.95).filter((at) =>
        wished.some((beat) => Math.abs(beat - at) < 0.12),
      );
      // Whoever speaks while they knock moves their hands to the words.
      const times = fist.length ? fist : wished;
      add(...times.map((at): Touch => ({ at, sound: "knock", stuff: touched() })));
      break;
    }
    case "clap":
      add(
        ...arms(({ armL, armR }) => Math.min(MEET, armL[0] - armR[0]), MEET - 0.01).map(
          (at): Touch => ({ at, sound: "clap" }),
        ),
      );
      break;
    case "dance":
      add(
        ...beats(Math.PI / 8, Math.PI / 8, long).map(
          (at): Touch => ({ at, sound: "step", stuff: floor, size }),
        ),
      );
      break;
    case "jump":
      add(
        { at: long * 0.1, sound: "rustle", seconds: 0.2 },
        { at: long * 0.82, sound: "step", stuff: floor, size: size * 1.4, louder: 7 },
      );
      break;
    case "fall":
      add({ at: long * 0.75, sound: "thump", stuff: floor, size });
      break;
    case "sit":
      add(
        { at: long * 0.8, sound: "touch", stuff: seat(), size: size * 1.8, louder: 2 },
        { at: long * 0.5, sound: "rustle" },
      );
      break;
    case "stand":
    case "crouch":
    case "raise-arms":
    case "cover-face":
    case "shrug":
      add({ at: 0.03, sound: "rustle" });
      break;
    case "reach":
      // The arm is out after a fifth of a second.
      add({ at: 0.02, sound: "rustle", seconds: 0.25 });
      if (typeof deed.to === "string") add({ at: 0.2, sound: "touch", stuff: touched() });
      break;
    case "spin":
      add({ at: 0, sound: "swish" });
      break;
    case "appear":
      add({ at: 0, sound: "pop" });
      break;
    case "vanish":
      add({ at: 0, sound: "poof" });
      break;
    case "grow":
      add({ at: 0, sound: "grow" });
      break;
    case "glow":
      add({ at: 0, sound: "shimmer" });
      break;
    case "dig":
      each({ sound: "dig" });
      break;
    case "eat":
      each({ sound: "munch" });
      break;
    case "drink":
      add({ at: moment, sound: "gulp" });
      break;
    case "throw":
      add({ at: moment, sound: "swish", seconds: 0.25 });
      break;
    case "hit":
    case "kick":
      add({ at: moment, sound: "hit", stuff: touched() });
      break;
    case "push":
    case "pull":
      add({ at: moment, sound: "touch", stuff: touched(), size: 2, louder: 4 });
      break;
    case "put-down":
      add({ at: moment, sound: "put", stuff: touched() });
      break;
    case "give":
    case "take":
    case "pick-up":
    case "hug":
      add({ at: moment, sound: "touch", stuff: touched() }, { at: moment + 0.04, sound: "rustle" });
      break;
    case "trip":
    case "faint":
      add({ at: moment, sound: "thump", stuff: floor, size });
      break;
    case "climb":
      each({ sound: "step", stuff: touched(), size });
      break;
    case "sneak":
      each({ sound: "step", stuff: floor, size, louder: -8 });
      break;
    case "type":
      each({ sound: "switch", louder: -8 });
      break;
    case "pour":
      add({ at: moment, sound: "splash", size: 0.4, louder: -8 });
      break;
    default:
      // A deed that is new here is still heard when it touches something.
      if (told.length) add({ at: moment, sound: "touch", stuff: touched() });
  }
}

function ofThing(deed: PlannedDeed, thing: Prop, floor: Stuff, add: (...touches: Touch[]) => void) {
  const long = deed.for;
  const { size } = thing;
  const stuff = stuffOf(thing);
  const isDoor = thing.prop === "door";
  const { light } = (Object.hasOwn(PROPS, thing.prop) && PROPS[thing.prop]) || {};
  switch (deed.do) {
    case "open": {
      // Only what moves slowly creaks.
      const slow = long > 1 || (deed.times ?? 1) < 0.4;
      add({ at: 0, sound: isDoor ? "latch" : "touch", stuff });
      if (stuff === "wood")
        add({
          at: 0.05,
          sound: "creak",
          seconds: Math.max(0.3, long * 0.85),
          louder: slow ? 0 : -7,
        });
      else add({ at: 0.04, sound: "swish", seconds: 0.3, louder: -4 });
      break;
    }
    case "close":
      // It is shut before the deed is over.
      add({ at: long / 1.2, sound: "slam", stuff, size, louder: long > 0.8 ? -8 : 0 });
      break;
    case "try-handle":
      // Down at half of the first swing, and up again.
      add(
        { at: (long * 0.5) / 2.4, sound: "handle" },
        { at: long / 2.4, sound: "switch", louder: -2 },
      );
      break;
    case "tip":
    case "fall":
      add({
        at: long * 0.8,
        sound: stuff === "cloth" ? "thump" : "slam",
        stuff: floor === "wood" ? stuff : floor,
        size: clamp(size, 0.4, 2),
        louder: size < 0.5 ? -8 : 0,
      });
      break;
    case "jump":
      add({ at: long, sound: thing.prop === "ball" ? "bounce" : "put", stuff, size });
      break;
    case "shake":
      add({ at: 0, sound: "shake", stuff, size });
      break;
    case "move":
      if (Array.isArray(deed.to))
        add(
          { at: 0, sound: "scrape", stuff: floor },
          { at: long * 0.97, sound: "touch", stuff, louder: 3 },
        );
      break;
    case "spin":
      add({ at: 0, sound: "swish" });
      break;
    case "light":
      add({ at: 0, sound: light?.flame ? "ignite" : "switch" });
      break;
    case "dark":
      add({ at: 0, sound: light?.flame ? "puff" : "switch" });
      break;
    case "flicker":
      // It crackles each time the light comes back.
      add(
        ...flickers(deed).map(
          (at): Touch => ({
            at,
            sound: light?.flame ? "puff" : "buzz",
            seconds: 0.07,
            louder: light?.flame ? -6 : 0,
          }),
        ),
      );
      break;
    case "appear":
      add({ at: 0, sound: "pop" });
      break;
    case "vanish":
      add({ at: 0, sound: "poof" });
      break;
    case "grow":
      add({ at: 0, sound: "grow" });
      break;
    case "glow":
      add({ at: 0, sound: "shimmer" });
      break;
  }
}

/** When a lamp that flickers comes back on, by the same chance as in act.ts. */
function flickers({ who, at, for: long }: PlannedDeed): number[] {
  const isOn = (n: number) => seeded(`${who}${n}`)() > 0.45;
  const found: number[] = [];
  for (let n = Math.floor(at * 14) + 1; n / 14 < at + long; n++)
    if (isOn(n) && !isOn(n - 1)) found.push(n / 14 - at);
  return found;
}

type Noise = PlannedSound["noises"][number];
/** A sound that is written this near to a contact, in seconds, is meant for it. */
const NEAR = 0.35;
/** What is the sound of a touch. A pop or a bell belongs to a word, and stays where it is. */
const TOUCHES = /^(knock|step|rattle|tap|slam|clatter|splash|munch|click|thud-soft|hit-deep)$/;

/** Brings what is written for a contact to the moment at which it is seen. */
export function onContacts(
  noises: Noise[],
  shots: PlannedShot[],
  say: (problem: string) => void,
): Noise[] {
  const all = shots.flatMap((shot) =>
    tried(shot, say, () => contactsOf(shot), [])
      .filter((c) => c.sound !== "rustle")
      .map((c) => ({ ...c, shot, at: c.at + shot.from / 24 })),
  );
  return noises.map((noise) => {
    if (!TOUCHES.test(noise.sound)) return noise;
    const shot = shots.findLast((one) => one.from / 24 <= noise.from + 0.001);
    const near = all
      .filter((c) => c.shot === shot)
      // A step is near to everything, so only a step belongs to it.
      .filter((c) => (noise.sound === "step") === (c.sound === "step" || c.sound === "paws"))
      .map((c) => ({ at: c.at, far: Math.abs(c.at - noise.from) }))
      .filter(({ far }) => far < NEAR)
      .sort((a, b) => a.far - b.far)[0];
    return near ? { ...noise, from: Math.round(near.at * 1000) / 1000 } : noise;
  });
}
