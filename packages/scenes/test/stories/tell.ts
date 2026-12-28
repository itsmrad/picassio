import type { FilmInput, Voices } from "../../src/index.ts";

type ShotInput = FilmInput["shots"][number];
type DeedInput = NonNullable<ShotInput["does"]>[number];
type Camera = NonNullable<ShotInput["camera"]>;
type Rest = Omit<Camera, "on" | "size"> &
  Omit<ShotInput, "id" | "place" | "camera" | "only" | "says" | "seconds" | "on"> & {
    on?: Camera["on"];
    /** Drawn large on the first word. */
    word?: string;
    sound?: string;
    hit?: boolean;
  };
type Picture = Omit<ShotInput, "id" | "seconds" | "says">;

/** One story, complete: what a person asked for, and the film that a good answer to it is. */
export interface Story {
  /** The message of the person. */
  ask: string;
  way: "town";
  film: FilmInput;
  /** How long each voice is, as a lively one speaks. */
  voices: Voices;
  /** The words that begin with each shot, by its id. */
  phrases: Record<string, string>;
}

/** Words that a lively voice says in a second. */
const PACE = 3.8;
/** Between two sentences, in seconds. */
const BREATH = 0.12;

const wordsIn = (text: string) => text.trim().split(/\s+/).length;

/** One picture: where, who is there, how large. With one person the camera is on them. */
export function see(place: string, who: string, size: Camera["size"], rest: Rest = {}): Picture {
  const only = who.split(" ").filter(Boolean);
  const {
    word,
    sound = "pop",
    hit,
    sounds,
    does,
    effects,
    people,
    props: _,
    ...camera
  } = rest as Rest & {
    props?: never;
  };
  const { mood, weather, brightness, key, rim, ...lens } = camera;
  return {
    ...{ place, only, does, effects, people, mood, weather, brightness, key, rim },
    camera: { ...(only.length === 1 && { on: only[0] }), size, ...lens },
    sounds: [
      ...(sounds ?? []),
      ...(word || hit || rest.sound ? [{ sound, at: 0, word, hit }] : []),
    ],
  };
}

export const act = (who: string, what: DeedInput["do"], rest: Partial<DeedInput> = {}) => ({
  ...{ who, do: what },
  ...rest,
});

/** Letters or drawings beside somebody, at a word or a moment. */
export const show = (
  what: NonNullable<ShotInput["effects"]>[number]["show"],
  to: string,
  rest: object = {},
) => ({ ...{ show: what, to }, ...rest });

/**
 * A sentence and its pictures. The words stand in phrases, "One bun | costs one inch.", and each phrase
 * has one picture. The voice runs on over the cuts.
 */
export type Sentence = [who: string, words: string, pictures: Picture[], breath?: number];

export function tell(ask: string, film: Omit<FilmInput, "shots">, sentences: Sentence[]): Story {
  const voices: Voices = {};
  const phrases: Record<string, string> = {};
  const shots = sentences.flatMap(([who, words, pictures, breath = BREATH], i) => {
    const parts = words.split("|").map((part) => part.trim());
    if (parts.length !== pictures.length)
      throw new Error(`"${words}" has ${parts.length} phrases and ${pictures.length} pictures`);
    const text = parts.join(" ");
    const voice = `voice-${i + 1}`;
    voices[voice] = { seconds: round(Math.max(0.4, wordsIn(text) / PACE)) };
    return parts.map((phrase, k): ShotInput => {
      const id = `s${i + 1}${String.fromCharCode(97 + k)}`;
      phrases[id] = phrase;
      const isLast = k === parts.length - 1;
      return {
        ...{ id, ...pictures[k]! },
        seconds: round(Math.max(0.4, wordsIn(phrase) / PACE) + (isLast ? breath : 0)),
        ...(!k && { says: [{ who, text, voice }] }),
      };
    });
  });
  return {
    ask,
    way: "town",
    film: JSON.parse(JSON.stringify({ ...film, shots })),
    voices,
    phrases,
  };
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;
