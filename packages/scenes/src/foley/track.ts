import type { FilmPlan } from "../plan.ts";
import type { Place } from "../schema.ts";
import { Desk, type Sound } from "../score.ts";
import { seeded } from "../sums.ts";
import { type Contact, contactsOf } from "./contacts.ts";
import type { Recorded } from "./recorded.ts";
import { levelOf, MADE, make, soundOfWord } from "./sounds.ts";

/** All small sounds of a film on one track: steps, knocks, doors, falls, and words that are drawn. */

export interface Heard extends Omit<Contact, "who" | "do"> {
  /** Seconds from the start of the film. */
  at: number;
  /** Who does what, or what was written. */
  why: string;
  /** How much of the room answers, 0 to 1. */
  room: number;
}

const SMALL = { stuff: "wood", size: 1, seconds: 0.5, louder: 0 } as const;
/** What is far from the lens is not as loud. In dB. */
const FAR = { eyes: 0, close: 0, medium: 0, full: -1.5, place: -1.5, wide: -4 } as const;
/** So that no word is lost while somebody speaks. In dB. */
const UNDER_WORDS = -2;
/** The big moments of a film, on top of how loud such a sound is. In dB. */
const BIG = 5;
/** A step quieter than a knock, and so on, but never louder than this. */
const MOST = 0.7;

const roomOf = ({ inside, wall, mood }: Place) =>
  mood === "underground" || (inside && wall === "stone") ? 0.5 : inside ? 0.14 : 0.03;

/** What is heard on this track and when, in order. */
export function heardIn({ shots, sound }: Pick<FilmPlan, "shots" | "sound">): Heard[] {
  const { lines, noises } = sound;
  const found: Heard[] = shots.flatMap((shot) =>
    contactsOf(shot).map(
      ({ who, do: deed, ...contact }): Heard => ({
        ...contact,
        at: shot.from / 24 + contact.at,
        louder: contact.louder + FAR[shot.camera.size],
        why: `${who} ${deed}`,
        room: roomOf(shot.place),
      }),
    ),
  );
  for (const { sound: name, from: at, hit, quieter, word } of noises) {
    const shot = shots.findLast((one) => one.from / 24 <= at + 0.001)!;
    const louder = (hit ? BIG : 0) - quieter;
    const room = roomOf(shot.place);
    const made = Object.hasOwn(MADE, name) ? MADE[name]! : undefined;
    const spoken = word ? soundOfWord(word) : undefined;
    // A word that names a sound of its own needs no pop.
    if (name === "pop" && spoken) {
      found.push({ ...SMALL, at, sound: spoken, louder, why: `the word ${word}`, room });
      continue;
    }
    // What somebody does there sounds already, so what was written for it only says how loud.
    const same = found.find((c) => made?.sound === c.sound && Math.abs(c.at - at) < 0.01);
    if (same) same.louder += louder;
    else if (made) found.push({ ...SMALL, at, sound: made.sound, louder, why: name, room });
    if (spoken && spoken !== made?.sound && spoken !== same?.sound)
      found.push({
        ...SMALL,
        at,
        sound: spoken,
        louder: louder - (made ? 6 : 3),
        why: `the word ${word}`,
        room,
      });
  }
  const isSaid = (at: number) => lines.some((l) => at > l.from - 0.05 && at < l.from + l.seconds);
  return found
    .map((one) => (isSaid(one.at) ? { ...one, louder: one.louder + UNDER_WORDS } : one))
    .sort((a, b) => a.at - b.at);
}

/** Stops now and then with `yield`, as `playScore` does. What was not recorded is drawn. */
export function* playFoley(
  plan: Pick<FilmPlan, "shots" | "sound" | "seconds">,
  recorded?: Recorded,
): Generator<undefined, Sound | undefined> {
  const heard = heardIn(plan);
  if (!heard.length) return;
  const desk = new Desk(plan.seconds);
  for (const [i, { at, sound, louder, room, stuff, size, seconds }] of heard.entries()) {
    // Its number is part of the chance, so that the same thing never sounds exactly the same twice.
    const random = seeded(`${i}/${sound}`);
    const told = { stuff, size, seconds };
    const wave = recorded?.play(sound, random, told) ?? make(sound, random, told);
    const loud = Math.min(MOST, levelOf(sound) * 10 ** (louder / 20));
    desk.play(at, wave.length / 48_000, ((i % 3) - 1) * 0.12, room, (k) => (wave[k] ?? 0) * loud);
    if (i % 8 === 7) yield;
  }
  yield;
  return yield* desk.finish((at) => Math.min(1, (plan.seconds - at) / 0.05));
}
