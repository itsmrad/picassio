import { carryOn } from "./deeds/after.ts";
import { contactsOf, isHandDeed, secondsOf } from "./deeds/table.ts";
import type { Before } from "./deeds/things.ts";
import { PLACES, PROPS } from "./ready.ts";
import type { Camera, Deed, Figure, Film, Line, Score, Shot, Standing } from "./schema.ts";
import { MAX_SECONDS, Place } from "./schema.ts";
import { unreadable } from "./score.ts";

export const FPS = 24;
/** Raise it when the same scene looks different, so that kept shots are filmed again. */
export const LOOK_VERSION = 1;

/** What a sound file tells about one line. */
export interface Voice {
  seconds: number;
  /** How loud it is, 0 to 9, for each frame. */
  loud?: string;
}
export type Voices = Record<string, Voice>;

export interface PlannedLine extends Line {
  seconds: number;
  loud?: string;
}
export interface PlannedDeed extends Deed {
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
  lines: { who: string; text: string; voice?: string; from: number; seconds: number }[];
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
    places.set(id, place);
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
  const said: { line: PlannedLine; from: number; shot: string }[] = [];
  const ids = new Set<string>();
  let from = 0;
  for (const shot of film.shots) {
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
    const lines = shot.says.map((line): PlannedLine => {
      if (line.who !== "narrator" && !film.cast[line.who])
        problems.push(
          `${where}: "${line.who}" speaks but is not in the cast. Use a name from it, or narrator.`,
        );
      const voice = line.voice ? voices[line.voice] : undefined;
      return {
        ...line,
        seconds: voice?.seconds ?? guessSeconds(line.text),
        ...(voice?.loud && { loud: voice.loud }),
      };
    });
    const spoken = Math.max(0, ...lines.map((l) => l.at + l.seconds));
    const frames = Math.max(8, Math.round((shot.seconds ?? Math.max(1.6, spoken + 0.25)) * FPS));
    const seconds = frames / FPS;
    for (const line of lines) said.push({ line, from: from / FPS + line.at, shot: shot.id });
    const people = peopleOf(place, shot);
    const known = new Set([...Object.keys(people), ...place.props.flatMap((p) => p.id ?? [])]);
    const target = (what: string, name: unknown) => {
      if (typeof name !== "string" || name === "camera" || name === "away" || known.has(name))
        return;
      problems.push(`${where}: ${what} "${name}" is not there. There are: ${names([...known])}.`);
    };
    for (const deed of shot.does) {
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
    shots.push({
      ...{ id: shot.id, from, frames, seconds, placeId: shot.place, people, camera: shot.camera },
      place: { ...place, people: {} },
      cast: Object.fromEntries(
        Object.keys(people).flatMap((id) => (film.cast[id] ? [[id, film.cast[id]]] : [])),
      ),
      does: shot.does.map((d) => {
        const takes =
          d.for ?? DEED_SECONDS[d.do] ?? secondsOf(d.do) ?? Math.max(0.3, seconds - d.at);
        const contacts = contactsOf({ ...d, for: takes }, film.cast[d.who]?.kind === "animal");
        return { ...d, for: takes, ...(contacts.length && { contact: contacts[0]!, contacts }) };
      }),
      says: [],
      hits: shot.sounds.filter((s) => s.hit).map((s) => s.at),
      mood: shot.mood ?? place.mood ?? (place.inside ? "cosy" : "day"),
      weather: shot.weather ?? place.weather ?? "none",
      ...((shot.key ?? place.key) && { key: shot.key ?? place.key }),
      ...((shot.rim ?? place.rim) && { rim: shot.rim ?? place.rim }),
      brightness: (shot.brightness ?? 1) * (place.brightness ?? 1),
    });
    from += frames;
  }

  const own = shots.map(({ id }) => film.shots.find((shot) => shot.id === id)!.people);
  problems.push(...carryOn(shots, own));

  const seconds = from / FPS;
  if (seconds > MAX_SECONDS)
    problems.push(`The film is ${round(seconds)}s long. It can be ${MAX_SECONDS}s.`);
  said.sort((a, b) => a.from - b.from);
  for (const [i, { line, from: start, shot }] of said.entries()) {
    const end = start + line.seconds;
    if (end > seconds + 0.05)
      problems.push(
        `shot ${shot}: "${start_of(line.text)}" takes ${round(line.seconds)}s and goes on ${round(end - seconds)}s after the film ends. Make the last shot longer.`,
      );
    const next = said[i + 1];
    if (next && next.from < end - 0.05)
      problems.push(
        `shot ${next.shot}: "${start_of(next.line.text)}" starts ${round(end - next.from)}s before "${start_of(line.text)}" is over. Start it later, or make shot ${shot} longer.`,
      );
    // Whoever is seen while they speak moves their mouth, also after a cut.
    for (const one of shots) {
      const at = start - one.from / FPS;
      if (at < one.seconds && at + line.seconds > 0)
        one.says.push({ ...line, at: Math.round(at * 1000) / 1000 });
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
  const lines = said.map(({ line, from: start }) => ({
    who: line.who,
    text: line.text,
    from: start,
    seconds: line.seconds,
    ...(line.voice && { voice: line.voice }),
  }));
  const noises = film.shots.flatMap((shot) => {
    const start = (shots.find((s) => s.id === shot.id)?.from ?? 0) / FPS;
    return shot.sounds.map(({ at, ...noise }) => ({ ...noise, from: start + at }));
  });
  return {
    plan: {
      shape: film.shape,
      shots,
      seconds,
      sound: { lines, noises },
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

function peopleOf(place: Place, shot: Shot): Record<string, Standing> {
  const all = { ...place.people };
  for (const [id, own] of Object.entries(shot.people)) all[id] = { ...all[id], ...own };
  return Object.fromEntries(
    Object.entries(all).filter(([id, s]) => !s.hidden && (!shot.only || shot.only.includes(id))),
  );
}
