import {
  Figure,
  type Film,
  type FilmInput,
  type FilmPlan,
  Film as FilmSchema,
  Place,
  planFilm,
  Shot,
  type Voices,
} from "@picassio/scenes";
import { checkFilm } from "@picassio/scenes/check";
import { checkPace, tooSlow } from "@picassio/scenes/pace";
import type { z } from "zod";

type Loose = Record<string, unknown>;
type Named = Record<string, Loose | null>;
/** What a model sends to write a scene, or to change a part of one. Checked after it is merged. */
export interface Change {
  start_over?: boolean;
  title?: string;
  way?: string;
  label?: string;
  shape?: string;
  music?: string;
  score?: Loose;
  narration?: Loose[];
  pace?: number;
  cast?: Named;
  places?: Named;
  shots?: Loose[];
  order?: string[];
}
type Known = Pick<FilmInput, "cast" | "places">;

/**
 * Puts a change into the film. Whoever is known in the project and named here comes along. A part
 * that cannot be read stays as it was, so that only that part has to be sent again.
 */
export function changed(old: FilmInput | undefined, change: Change, known: Known) {
  const base = change.start_over ? undefined : old;
  const problems: string[] = [];
  const isGood = (where: string, schema: z.ZodType, value: unknown) => {
    const { error } = schema.safeParse(value);
    for (const issue of error?.issues ?? [])
      problems.push(`${[where, ...issue.path].join(".")}: ${plain(issue)}`);
    return !error;
  };
  const merged = (what: "cast" | "places", schema: z.ZodType) => {
    const all: Record<string, unknown> = { ...base?.[what] };
    for (const [name, value] of Object.entries(change[what] ?? {})) {
      if (value === null) {
        delete all[name];
        continue;
      }
      const before = (all[name] ?? known[what][name]) as Loose | undefined;
      const isOther = value.kind && before?.kind && value.kind !== before.kind;
      const made = before && !isOther ? { ...before, ...value } : value;
      if (isGood(`${what}.${name}`, schema, made)) all[name] = made;
    }
    return all as Record<string, Loose>;
  };
  const shots = mergeShots((base?.shots ?? []) as Loose[], change, (shot: Loose) =>
    isGood(`shot ${shot.id}`, Shot, shot),
  );
  const film: Loose = {
    title: change.title ?? base?.title ?? "Untitled scene",
    ...{ cast: merged("cast", Figure), places: merged("places", Place), shots },
  };
  const narration = change.narration && keepVoices(change.narration, base?.narration as Loose[]);
  for (const key of ["way", "label", "shape", "music", "score", "narration", "pace"] as const) {
    // An empty text takes it away.
    const value = (key === "narration" ? narration : change[key]) ?? base?.[key];
    if (!value) continue;
    if (isGood("film", FilmSchema.shape[key], value)) film[key] = value;
    else if (base?.[key]) film[key] = base[key];
  }
  const add = (what: "cast" | "places", names: string[]) => {
    const to = film[what] as Record<string, unknown>;
    for (const name of names)
      if (!Object.hasOwn(to, name) && Object.hasOwn(known[what], name))
        to[name] = known[what][name];
  };
  const named = (value: unknown) => (value && typeof value === "object" ? Object.keys(value) : []);
  add(
    "places",
    shots.map((shot) => String(shot.place)),
  );
  add("cast", [
    ...Object.values(film.places as Record<string, Loose>).flatMap((place) => named(place.people)),
    ...shots.flatMap((shot) => named(shot.people)),
  ]);
  return { film: film as unknown as FilmInput, problems };
}

function mergeShots(
  old: Loose[],
  { shots = [], order }: Change,
  isGood: (shot: Loose) => boolean,
): Loose[] {
  const all = new Map(old.map((shot) => [String(shot.id), shot]));
  for (const [i, shot] of shots.entries()) {
    const id = String(shot.id ?? `shot${all.size + i + 1}`);
    const before = all.get(id);
    const camera = { ...(before?.camera as Loose), ...(shot.camera as Loose) };
    const says = keepVoices(shot.says as Loose[] | undefined, before?.says as Loose[]);
    const made = {
      ...before,
      ...shot,
      id,
      ...(says && { says }),
      ...(Object.keys(camera).length && { camera }),
    };
    if (isGood(made)) all.set(id, made);
  }
  return order ? order.map((id) => all.get(id)!).filter(Boolean) : [...all.values()];
}

/** The same words said again in the same way keep the voice that was made for them. */
function keepVoices(lines: Loose[] | undefined, before: Loose[] = []) {
  const isBy = (one: Loose, who: unknown) => (one.who ?? "narrator") === (who ?? "narrator");
  return lines?.map?.((line) => {
    const same = before.find((l) => isBy(l, line?.who) && l.text === line?.text);
    if (!same) return line;
    const { voice, feeling, pace } = same;
    // What is left out is as it was, so that nobody pays again for a word that was forgotten.
    const how = { ...(feeling !== undefined && { feeling }), ...(pace !== undefined && { pace }) };
    const now = { ...how, ...line };
    return voice && now.feeling === feeling && now.pace === pace ? { voice, ...now } : now;
  });
}

export interface Checked {
  film?: Film;
  plan?: FilmPlan;
  /** It cannot be filmed until these are gone. */
  problems: string[];
  /** Mistakes that nobody makes on purpose. It is not filmed while there are any. */
  faults: string[];
  /** A viewer would notice, but it may be meant. */
  flaws: string[];
  /** What its way of telling asks for and it does not have. Filming waits once for that. */
  pace: string[];
}

const NONE = { faults: [], flaws: [], pace: [] };

/** Everything that is wrong with a film, at once. */
export function check(input: FilmInput, voices: Voices = {}): Checked {
  if (!input.shots.length) return { ...NONE, problems: ["There are no shots yet."] };
  const { data: film, error } = FilmSchema.safeParse(input);
  if (error)
    return { ...NONE, problems: error.issues.map((i) => `${i.path.join(".")}: ${plain(i)}`) };
  const { plan, problems } = planFilm(film, voices);
  if (problems.length) return { ...NONE, film, problems };
  const { faults, flaws } = checkFilm(plan);
  const slow = film.way && tooSlow(plan, film.way);
  if (slow) faults.push(slow);
  return { film, plan, problems, faults, flaws, pace: film.way ? checkPace(plan, film.way) : [] };
}

function plain(issue: z.core.$ZodIssue): string {
  if (issue.code === "invalid_value") return `use one of ${issue.values.join(", ")}`;
  if (issue.code === "unrecognized_keys") return `there is no ${issue.keys.join(", ")} here`;
  if (issue.code === "invalid_union") {
    const first = issue.errors.flat()[0];
    return first ? plain(first) : 'kind has to be "person", "animal", or "built"';
  }
  return issue.message;
}
