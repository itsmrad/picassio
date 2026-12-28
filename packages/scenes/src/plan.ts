import { isFourLegged } from "./animals.ts";
import {
  cutOnWords,
  heardDuring,
  notSaid,
  type Said,
  sayAt,
  speedsOf,
  tell,
  type Voices,
} from "./clock.ts";
import { varied } from "./cuts.ts";
import { carryOn } from "./deeds/after.ts";
import { contactsOf, inTime, isHandDeed, secondsOf } from "./deeds/table.ts";
import type { Before } from "./deeds/things.ts";
import { type PlannedEffect, planEffects } from "./effects/times.ts";
import { onContacts } from "./foley/contacts.ts";
import { PLACES, PROPS } from "./ready.ts";
import type { Camera, Deed, Figure, Film, Line, Score, Shot, Standing } from "./schema.ts";
import { MAX_SECONDS, Place } from "./schema.ts";
import { unreadable } from "./score.ts";
import { FPS } from "./shapes.ts";
import { usualPace } from "./ways/index.ts";
import { findWords } from "./words.ts";
import { signsOf } from "./worlds/all.ts";

export type { Said, SaidWord, Voice, Voices } from "./clock.ts";
export { FPS } from "./shapes.ts";
export { plainWord, type Span, spokenText, wordsIn } from "./words.ts";
/** Raise it when the same scene looks different, so that kept shots are filmed again. */
export const LOOK_VERSION = 3;

export interface PlannedLine extends Line {
  seconds: number;
  loud?: string;
}
export interface PlannedDeed extends Omit<Deed, "on"> {
  for: number;
  /** The second at which something is touched, and all of them when it happens again and again. */
  contact?: number;
  contacts?: number[];
}
/** One shot with everything that it shows, and nothing else, so that it can be drawn alone. */
export interface PlannedShot {
  id: string;
  /** Frames from the start of the film. */
  from: number;
  frames: number;
  seconds: number;
  place: Place;
  placeId: string;
  cast: Record<string, Figure>;
  people: Record<string, Standing>;
  camera: Camera;
  does: PlannedDeed[];
  /** Also lines that began in an earlier shot: those start before 0. */
  says: PlannedLine[];
  hits: number[];
  mood: NonNullable<Place["mood"]>;
  weather: NonNullable<Place["weather"]>;
  key?: string;
  rim?: string;
  brightness: number;
  /** What earlier shots have changed: who holds what, and what has been dug. */
  before?: Before;
  effects?: PlannedEffect[];
}
export interface FilmPlan {
  shape: Film["shape"];
  shots: PlannedShot[];
  seconds: number;
  sound: PlannedSound;
  score?: Score;
  hasMusic: boolean;
}
/** What is heard, in seconds of the film. The pictures do not depend on it. */
export interface PlannedSound {
  lines: Said[];
  noises: { sound: string; word?: string; hit: boolean; quieter: number; from: number }[];
}

const DEED_SECONDS: Partial<Record<Deed["do"], number>> = {
  ...{ turn: 0.45, look: 0.35, jump: 0.75, fall: 0.7, sit: 0.5, stand: 0.5, crouch: 0.4 },
  ...{ feel: 0.25, appear: 0.3, vanish: 0.3, blink: 0.2, glow: 0.5, open: 0.8, close: 0.5 },
  ...{ nod: 0.9, "shake-head": 1, wave: 1.6, knock: 0.9, clap: 1.4, shrug: 1.1, laugh: 1.6 },
  ...{
    tip: 0.7,
    light: 0.15,
    dark: 0.15,
    flicker: 1,
    grow: 0.8,
    move: 0.8,
    shake: 0.5,
    "try-handle": 1.1,
  },
};
/** Of its usual length, how short a deed can be so that people still see what it is. */
const QUICKEST = 0.5;
/** About how long somebody takes to say it. */
export const guessSeconds = (text: string) =>
  Math.max(
    0.5,
    Math.round((text.trim().split(/\s+/).length / 2.6 + text.length * 0.012) * 100) / 100,
  );

/** Puts places, people, and times together. `problems` say what does not fit, in plain words. */
export function planFilm(film: Film, voices: Voices = {}): { plan: FilmPlan; problems: string[] } {
  const problems: string[] = [];
  const names = (list: string[]) => list.slice(0, 40).join(", ") || "none";
  const places = new Map<string, Place>();
  for (const [id, own] of Object.entries(film.places)) {
    const base = own.from ? readyPlace(own.from) : undefined;
    if (own.from && !base)
      problems.push(
        `places.${id}: there is no ready place "${own.from}". There are: ${names(Object.keys(PLACES))}.`,
      );
    const place = mergePlace(base, own);
    const signs = signsOf(own.from);
    for (const name of Object.keys(place.words ?? {}))
      if (!signs.includes(name))
        problems.push(
          `places.${id}: there are no words "${name}" to change. There are: ${names(signs)}.`,
        );
    places.set(id, { ...place, props: withIds(place, film.shots, id) });
    for (const { prop, parts } of place.props) checkProp(`places.${id}`, prop, !!parts);
    for (const { prop } of place.scatter) checkProp(`places.${id}`, prop, false);
    checkPeople(`places.${id}`, place.people);
  }
  function checkProp(where: string, prop: string, hasParts: boolean) {
    if (prop === "built" ? !hasParts : !Object.hasOwn(PROPS, prop))
      problems.push(
        prop === "built"
          ? `${where}: a built prop needs parts.`
          : `${where}: there is no prop "${prop}". There are: ${names(Object.keys(PROPS))}. Or use "built" with parts.`,
      );
  }
  function checkPeople(where: string, people: Record<string, Standing>) {
    for (const [id, { holds }] of Object.entries(people)) {
      if (!film.cast[id])
        problems.push(
          `${where}: "${id}" is not in the cast. There are: ${names(Object.keys(film.cast))}.`,
        );
      if (holds && !PROPS[holds]?.held)
        problems.push(
          `${where}: ${id} cannot hold "${holds}". These can be held: ${names(Object.keys(PROPS).filter((p) => PROPS[p]!.held))}.`,
        );
    }
  }

  const shots: PlannedShot[] = [];
  // A way of telling has its own speed, so that a film is not slow because nobody said how fast.
  const pace = film.pace ?? (film.way && usualPace(film.way));
  const everyLine = [...(film.narration ?? []), ...film.shots.flatMap(({ says }) => says)];
  const speeds = speedsOf(everyLine, voices, pace);
  const narration = tell(film.narration ?? [], voices, speeds, pace);
  const lengthOf = (text: string) => (words: number) =>
    pace ? Math.max(0.4, (words * 60) / pace) : guessSeconds(text);
  /** What the people of a shot say by themselves. */
  const own: { said: Said; shot: string }[] = [];
  const noises: PlannedSound["noises"] = [];
  const ids = new Set<string>();
  const say = (what: string) => problems.push(what);
  const sayOnce = (what: string) => problems.includes(what) || say(what);
  const starts = narration.length ? cutOnWords(film.shots.map(withLength), narration, say) : [];
  function withLength(shot: Shot) {
    const ends = shot.says.map((l) => l.at + sayAt(l, 0, voices, lengthOf(l.text), speeds).seconds);
    return ends.length && !shot.seconds ? { ...shot, seconds: Math.max(...ends) + 0.25 } : shot;
  }
  let from = 0;
  for (const [i, shot] of film.shots.entries()) {
    const where = `shot ${shot.id}`;
    if (ids.has(shot.id)) problems.push(`${where}: two shots have this id.`);
    ids.add(shot.id);
    const place = places.get(shot.place);
    if (!place) {
      problems.push(
        `${where}: there is no place "${shot.place}". There are: ${names([...places.keys()])}.`,
      );
      continue;
    }
    checkPeople(where, shot.people);
    if (!narration.length && shot.on)
      problems.push(
        `${where}: "on" needs a narration of the film, with the words "${shot.on}" in it.`,
      );
    from = starts[i] ?? from;
    const lines = shot.says.map((line) => {
      if (line.who !== "narrator" && !film.cast[line.who])
        problems.push(
          `${where}: "${line.who}" speaks but is not in the cast. Use a name from it, or narrator.`,
        );
      return sayAt(line, from / FPS + line.at, voices, lengthOf(line.text), speeds);
    });
    const spoken = Math.max(0, ...lines.map((l) => l.from + l.seconds - from / FPS));
    const alone = Math.max(8, Math.round((shot.seconds ?? Math.max(1.6, spoken + 0.25)) * FPS));
    const frames = narration.length ? starts[i + 1]! - from : alone;
    const seconds = frames / FPS;
    for (const line of lines) own.push({ said: line, shot: shot.id });
    const words = [...narration, ...own.map((one) => one.said)]
      .flatMap((one) => one.words)
      .sort((a, b) => a.from - b.from);
    /** Seconds from the start of the shot. What hangs on a word makes that word count. */
    const timeOf = (what: string, { at, on }: { at: number; on?: string | undefined }) => {
      if (on === undefined) return at;
      const [first, end] = [from / FPS, (from + frames) / FPS].map((time) => {
        const n = words.findIndex((word) => word.from >= time - 0.5 / FPS);
        return n < 0 ? words.length : n;
      }) as [number, number];
      const found = findWords(words, on, first);
      if (found < 0 || found >= end) {
        problems.push(`${where}, ${what}: ${notSaid(on, words, first, end)}`);
        return at;
      }
      words[found]!.stress = true;
      return Math.round(Math.max(0, words[found]!.from - from / FPS + at) * 1000) / 1000;
    };
    const does = shot.does.map(({ on, ...deed }) => {
      const at = timeOf(`${deed.who} does ${deed.do}`, { at: deed.at, on });
      const usual = deed.for ?? DEED_SECONDS[deed.do] ?? secondsOf(deed.do);
      const long = usual ?? Math.max(0.3, seconds - at);
      const [touch] = contactsOf(
        { do: deed.do, at: 0, for: long },
        isFourLegged(film.cast[deed.who]),
      );
      if (on === undefined || !touch) return { ...deed, at, for: long };
      // It touches on the word, and so begins before it. At the start of a shot it is quicker instead.
      const begins = Math.round(Math.max(0, at - touch) * 1000) / 1000;
      const quicker = Math.max(QUICKEST, Math.min(1, at / touch));
      return { ...deed, at: begins, for: deed.for ?? Math.round(long * quicker * 1000) / 1000 };
    });
    const sounds = shot.sounds.map(({ on, ...noise }) => ({
      ...noise,
      at: timeOf(`sound ${noise.sound}`, { at: noise.at, on }),
    }));
    for (const { at, ...noise } of sounds) {
      if (at >= seconds)
        problems.push(
          `${where}: the sound ${noise.sound} comes at ${at}s, but the shot ends at ${round(seconds)}s.`,
        );
      noises.push({ ...noise, from: from / FPS + at });
    }
    const people = towardsAbsent(peopleOf(place, shot), place, shot);
    for (const deed of does) {
      const at = typeof deed.to === "string" && !people[deed.to] && spotOf(deed.to, place, shot);
      if (at && TOWARDS.includes(deed.do)) deed.to = [at[0], EYES, at[1]];
      else if (at && ["walk", "run"].includes(deed.do)) deed.to = at;
    }
    for (const deed of does) {
      if (deed.at >= seconds) continue;
      const { long, least } = inTime(deed, seconds, isFourLegged(film.cast[deed.who]));
      if (long !== undefined) {
        deed.for = long;
        continue;
      }
      const needed = Math.ceil((deed.at + least) * 10 - 0.001) / 10;
      const more = narration.length
        ? "Let it begin earlier, or give the shot more words."
        : `Make the shot at least ${needed}s long, or let it begin earlier.`;
      say(
        `${where}: ${deed.who} does ${deed.do} at ${round(deed.at)}s and needs ${round(least)}s, but the shot ends at ${round(seconds)}s. ${more}`,
      );
    }
    const known = new Set([...Object.keys(people), ...place.props.flatMap((p) => p.id ?? [])]);
    const target = (what: string, name: unknown) => {
      if (typeof name !== "string" || name === "camera" || name === "away" || known.has(name))
        return;
      problems.push(`${where}: ${what} "${name}" is not there. There are: ${names([...known])}.`);
    };
    for (const deed of does) {
      target(`${deed.do} by`, deed.who);
      // Those are about things as well, which can be in a hand: `carryOn` looks for them.
      if (!isHandDeed(deed)) target(`${deed.who} does ${deed.do} to`, deed.to);
      const isWalk = deed.do === "walk" || deed.do === "run";
      if (isWalk && (deed.to === undefined || typeof deed.to === "number"))
        problems.push(`${where}: ${deed.who} needs "to" for ${deed.do}: a name or [x, z].`);
      if (deed.do === "feel" && !deed.feeling) problems.push(`${where}: feel needs "feeling".`);
      if (deed.at >= seconds)
        problems.push(
          `${where}: ${deed.who} does ${deed.do} at ${deed.at}s, but the shot ends at ${round(seconds)}s.`,
        );
    }
    for (const [id, one] of Object.entries(people)) target(`${id} faces`, one.facing);
    const { on } = shot.camera;
    for (const name of typeof on === "string" ? [on] : (on ?? [])) target("the camera is on", name);
    const effects = planEffects(shot.effects, { seconds, known, timeOf }, (what) =>
      say(`${where}: ${what}`),
    );
    shots.push({
      ...(effects.length && { effects }),
      ...{ id: shot.id, from, frames, seconds, placeId: shot.place, people, camera: shot.camera },
      place: { ...place, people: {} },
      cast: Object.fromEntries(
        Object.keys(people).flatMap((id) => (film.cast[id] ? [[id, film.cast[id]]] : [])),
      ),
      does: does.map((d) => {
        const contacts = contactsOf(d, isFourLegged(film.cast[d.who]));
        return { ...d, ...(contacts.length && { contact: contacts[0]!, contacts }) };
      }),
      says: [],
      hits: sounds.filter((s) => s.hit).map((s) => s.at),
      mood: shot.mood ?? place.mood ?? (place.inside ? "cosy" : "day"),
      weather: shot.weather ?? place.weather ?? "none",
      ...((shot.key ?? place.key) && { key: shot.key ?? place.key }),
      ...((shot.rim ?? place.rim) && { rim: shot.rim ?? place.rim }),
      brightness: (shot.brightness ?? 1) * (place.brightness ?? 1),
    });
    from += frames;
  }

  const written = shots.map(({ id }) => film.shots.find((shot) => shot.id === id)!.people);
  problems.push(...carryOn(shots, written));

  const seconds = from / FPS;
  if (seconds > MAX_SECONDS)
    problems.push(`The film is ${round(seconds)}s long. It can be ${MAX_SECONDS}s.`);
  for (const { who } of narration)
    if (who !== "narrator" && !film.cast[who])
      problems.push(
        `narration: "${who}" speaks but is not in the cast. Use a name from it, or narrator.`,
      );
  const all = [...narration.map((said) => ({ said, shot: undefined })), ...own];
  all.sort((a, b) => a.said.from - b.said.from);
  for (const [i, { said, shot }] of all.entries()) {
    const end = said.from + said.seconds;
    if (end > seconds + 0.05)
      problems.push(
        `shot ${shot ?? film.shots.at(-1)!.id}: "${start_of(said.text)}" takes ${round(said.seconds)}s and goes on ${round(end - seconds)}s after the film ends. Make the last shot longer.`,
      );
    const next = all[i + 1];
    if (next && next.said.from < end - 0.05)
      problems.push(
        narration.length
          ? `shot ${next.shot ?? shot}: "${start_of(next.said.text)}" is said while "${start_of(said.text)}" is not over. Put what people say into the narration, each as a part of its own.`
          : `shot ${next.shot}: "${start_of(next.said.text)}" starts ${round(end - next.said.from)}s before "${start_of(said.text)}" is over. Start it later, or make shot ${shot} longer.`,
      );
    // Whoever is seen while they speak moves their mouth, also after a cut.
    for (const one of shots) {
      const start = one.from / FPS;
      if (!shot) {
        const heard = heardDuring(said, start, one.seconds);
        if (heard) one.says.push(heard);
        continue;
      }
      const at = Math.round((said.from - start) * 1000) / 1000;
      const { from: _, words: _words, speed: _speed, guessed: _guessed, ...line } = said;
      if (at < one.seconds && at + said.seconds > 0) one.says.push({ ...line, at });
    }
  }
  for (const part of film.score?.parts ?? []) {
    if (!ids.has(part.shot))
      problems.push(`score: there is no shot "${part.shot}". There are: ${names([...ids])}.`);
    const wrong = unreadable(part);
    if (wrong.length)
      problems.push(
        `score, part ${part.shot}: ${names(wrong)} cannot be played. Chords look like Dm, Bb, or A7, notes like D5 or F#4, and - is a rest.`,
      );
  }
  const heard = onContacts(noises, shots, sayOnce);
  // The picture trembles at the moment that is heard.
  for (const shot of shots) {
    const at = heard.filter((n) => n.hit).map((n) => Math.round((n.from - shot.from / FPS) * 1000));
    shot.hits = at.filter((t) => t >= 0 && t < shot.seconds * 1000).map((t) => t / 1000);
  }
  return {
    plan: {
      shape: film.shape,
      shots: varied(shots, film.shape, sayOnce),
      seconds,
      sound: { lines: all.map(({ said }) => said), noises: heard },
      ...(film.score && { score: film.score }),
      hasMusic: !!film.music,
    },
    problems,
  };
}

const round = (n: number) => Math.round(n * 10) / 10;
const start_of = (text: string) => (text.length > 30 ? `${text.slice(0, 30)}...` : text);

const readyPlace = (name: string): Place | undefined =>
  Object.hasOwn(PLACES, name) ? Place.parse(PLACES[name]!.place) : undefined;

function mergePlace(base: Place | undefined, own: Place): Place {
  if (!base) return own;
  const set = Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined));
  // A prop with the id of a ready one takes its place.
  const gone = new Set([...own.without, ...own.props.flatMap((p) => p.id ?? [])]);
  const kept = base.props.filter((p) => !p.id || !gone.has(p.id)).filter((p) => !gone.has(p.prop));
  return {
    ...base,
    ...set,
    props: [...kept, ...own.props],
    scatter: own.scatter.length ? own.scatter : base.scatter,
  };
}

/** Deeds that are about what somebody holds, so that "thing" is not one that lies there. */
const WITH_HELD: Deed["do"][] = ["give", "throw", "put-down", "pour", "write"];
/** A thing that is spoken of by its kind gets that as its id, so that it is one thing from then on. */
function withIds(place: Place, shots: Shot[], placeId: string): Place["props"] {
  const named = new Set(
    shots.flatMap((shot) => {
      if (shot.place !== placeId) return [];
      const people = peopleOf(place, shot);
      return shot.does.filter(isHandDeed).flatMap((d) => {
        const names = [
          d.do === "dig" ? "shovel" : undefined,
          d.to,
          ...(WITH_HELD.includes(d.do) ? [] : [d.thing]),
        ];
        return names.filter((name) => name !== people[d.who]?.holds);
      });
    }),
  );
  for (const { id } of place.props) named.delete(id);
  // Only the first of its kind.
  return place.props.map((one) =>
    !one.id && named.delete(one.prop) ? { ...one, id: one.prop } : one,
  );
}

/** Deeds that only go towards somebody. The other need not be in the picture. */
const TOWARDS: Deed["do"][] = ["look", "turn", "point", "wave", "reach"];
/** About how high the eyes of somebody are who is not in the picture. */
const EYES = 2.3;
/** Where somebody stands whom the shot leaves out. */
const spotOf = (id: string, place: Place, shot: Shot) =>
  shot.people[id]?.at ?? place.people[id]?.at;

/** Whoever looks at somebody whom the shot leaves out still looks to where they stand. */
function towardsAbsent(people: Record<string, Standing>, place: Place, shot: Shot) {
  return Object.fromEntries(
    Object.entries(people).map(([id, one]) => {
      const { facing, at = [0, 0] } = one;
      const to =
        typeof facing === "string" && !people[facing] ? spotOf(facing, place, shot) : undefined;
      if (!to) return [id, one];
      const turned = (Math.atan2(to[0] - at[0], to[1] - at[1]) * 180) / Math.PI;
      return [id, { ...one, facing: Math.round(turned) }];
    }),
  );
}

function peopleOf(place: Place, shot: Shot): Record<string, Standing> {
  const all = { ...place.people };
  for (const [id, own] of Object.entries(shot.people)) all[id] = { ...all[id], ...own };
  return Object.fromEntries(
    Object.entries(all).filter(([id, s]) => !s.hidden && (!shot.only || shot.only.includes(id))),
  );
}
