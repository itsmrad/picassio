import type { Deed } from "../schema.ts";

/**
 * Deeds in which a body, a thing, and the place change together at one moment, the contact. Before it
 * the body gets ready, and after it something is different and stays so.
 */
export interface DeedKind {
  /** For a model that writes a scene. */
  about: string;
  /** As long as it takes when nobody says. */
  seconds: number;
  /** The moments of contact, as parts of its length. The first is the one that matters. */
  contacts(seconds: number, isAnimal?: boolean): number[];
  /** How short it can be so that people still see what it is. Half its usual length when not said. */
  least?: number;
  /** Whether it has to be over when the shot ends. For the others the first contact is enough. */
  isWhole?: boolean;
  /** Whether `to` names what they do it with, when there is no `thing`. */
  toIsThing?: boolean;
  /** Whether it needs something in the hand, a thing that lies about, or either. */
  needs?: "held" | "thing";
}

const once = (k: number) => () => [k];
/** Again and again, from the first to the last. */
const every =
  (length: number, from: number, to: number, least = 1) =>
  (seconds: number) => {
    const count = Math.max(least, Math.round(((to - from) * seconds) / length));
    return Array.from({ length: count }, (_, i) =>
      count === 1 ? (from + to) / 2 : from + ((to - from) * i) / (count - 1),
    );
  };

export const DEED_KINDS = {
  dig: {
    about:
      'a hole grows at "to" and a heap beside it. An animal digs with its paws, a person with a shovel ("thing":"hands" for without). "thing" is what comes out at the end: a prop, or the id of one, which is under the ground until then',
    seconds: 3,
    // Paws are faster than a shovel.
    contacts: (seconds, isAnimal) =>
      every(isAnimal ? 0.28 : 1, isAnimal ? 0.14 : 0.2, 0.82)(seconds),
  },
  bury: {
    about: 'puts "thing" into a hole at "to" and closes it. A small mound stays',
    seconds: 3,
    // The thing goes in, and at least two pushes of earth close it.
    contacts: every(0.7, 0.22, 0.74, 3),
    ...{ least: 0.7, isWhole: true, needs: "thing" },
  },
  "pick-up": {
    about: '"thing" is in their hand (an animal: its mouth) from then on, also in the next shots',
    seconds: 1.2,
    contacts: once(0.48),
    ...{ toIsThing: true, needs: "thing" },
  },
  "put-down": {
    about: 'what they hold goes to "to": a point, or onto a table',
    seconds: 1.1,
    contacts: once(0.52),
    needs: "held",
  },
  give: { about: 'what they hold goes to the hand of "to"', seconds: 1.5, contacts: once(0.55) },
  take: {
    about: '"thing" from the hand of "to", or from where it lies',
    seconds: 1.2,
    contacts: once(0.48),
  },
  throw: {
    about:
      'what they hold flies to "to": a point, a thing, or somebody, who holds it if they catch, and is hit if not',
    seconds: 1,
    contacts: once(0.5),
  },
  catch: { about: "with a throw to them that ends then", seconds: 0.9, contacts: once(0.5) },
  eat: {
    about: '"thing" gets less with each bite, and is gone at the end',
    seconds: 2.4,
    contacts: every(0.62, 0.34, 0.86),
    toIsThing: true,
  },
  drink: {
    about: 'from "thing", such as a cup',
    seconds: 2,
    contacts: once(0.42),
    toIsThing: true,
  },
  push: {
    about:
      '"thing" slides away before them, to "to" if there is one. Somebody who is pushed stumbles',
    seconds: 1.8,
    contacts: once(0.25),
  },
  pull: { about: '"thing" comes with them as they go back', seconds: 1.8, contacts: once(0.3) },
  hit: { about: "with the fist or with what they hold", seconds: 0.8, contacts: once(0.5) },
  kick: {
    about: '"thing" flies away, to "to" if there is one',
    seconds: 0.9,
    contacts: once(0.45),
  },
  hug: { about: 'both arms around "to"', seconds: 2, contacts: once(0.35) },
  climb: {
    about: 'up onto "to", and they stay there',
    seconds: 2,
    contacts: every(0.45, 0.2, 0.8),
  },
  pour: { about: 'from what they hold into "to"', seconds: 2, contacts: once(0.35) },
  write: { about: "on paper or on a wall", seconds: 2.4, contacts: every(0.3, 0.2, 0.9) },
  type: { about: "on a keyboard", seconds: 2.4, contacts: every(0.18, 0.15, 0.9) },
  hide: { about: 'behind "to", low, and they stay there', seconds: 1.4, contacts: once(0.8) },
  peek: { about: 'the head comes out beside "to"', seconds: 1.6, contacts: once(0.4) },
  trip: {
    about: 'over "to" or their own feet, and flat on the face',
    seconds: 1.3,
    contacts: once(0.62),
  },
  faint: { about: "goes weak and lies on the back", seconds: 1.5, contacts: once(0.68) },
  sneak: { about: 'low, on tiptoe, to "to"', seconds: 3, contacts: every(0.62, 0.1, 0.95) },
  carry: { about: '"thing" in both arms to "to"', seconds: 3, contacts: once(0.18) },
} satisfies Partial<Record<Deed["do"], DeedKind>>;
export type HandDeed = keyof typeof DEED_KINDS;

const kindOf = (name: Deed["do"]): DeedKind | undefined =>
  Object.hasOwn(DEED_KINDS, name) ? DEED_KINDS[name as HandDeed] : undefined;
export const isHandDeed = (deed: Pick<Deed, "do">) => !!kindOf(deed.do);
export const secondsOf = (name: Deed["do"]) => kindOf(name)?.seconds;

/**
 * How long a deed of the hands is so that what it changes is seen before the shot ends: it is quicker
 * when there is less time. Nothing if there is not enough, and `least` says how much that is.
 */
export function inTime(
  deed: Pick<Deed, "do" | "at"> & { for: number },
  seconds: number,
  isAnimal = false,
): { long?: number; least: number } {
  const kind = kindOf(deed.do);
  if (!kind) return { long: deed.for, least: 0 };
  const least = Math.min(kind.least ?? kind.seconds / 2, deed.for);
  const end = kind.isWhole ? deed.at + deed.for : contactsOf(deed, isAnimal)[0]!;
  if (end < seconds) return { long: deed.for, least };
  const room = seconds - deed.at;
  return room > least - 0.03 ? { long: room, least } : { least };
}

/** Of the older deeds, where something is touched. */
const beats = (first: number, step: number) => (seconds: number) =>
  Array.from({ length: Math.max(1, Math.ceil((seconds - first - 0.1) / step)) }, (_, i) =>
    Math.min(1, (first + i * step) / seconds),
  );
const TOUCHES: Partial<Record<Deed["do"], (seconds: number, isAnimal?: boolean) => number[]>> = {
  knock: beats(0.112, 0.449),
  clap: beats(0.098, 0.393),
  jump: once(0.82),
  fall: once(0.75),
  tip: once(0.8),
  close: once(0.83),
  open: once(0.05),
  "try-handle": once(0.2),
  sit: once(0.9),
};

/** All moments at which a deed touches something, in seconds of its shot. */
export function contactsOf(
  deed: Pick<Deed, "do" | "at"> & { for: number },
  isAnimal = false,
): number[] {
  const parts = (kindOf(deed.do)?.contacts ?? TOUCHES[deed.do])?.(deed.for, isAnimal) ?? [];
  return parts.map((k) => Math.round((deed.at + k * deed.for) * 1000) / 1000);
}
/** What it is done to: the id of a thing, when the deed names one. */
export function thingOf(deed: Pick<Deed, "do" | "to" | "thing">): string | undefined {
  if (deed.thing) return deed.thing === "hands" ? undefined : deed.thing;
  return kindOf(deed.do)?.toIsThing && typeof deed.to === "string" ? deed.to : undefined;
}
