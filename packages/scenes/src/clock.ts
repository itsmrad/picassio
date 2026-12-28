import type { Shot, Told } from "./schema.ts";
import { FPS } from "./shapes.ts";
import { PACE_SPEED } from "./voice.ts";
import { findWords, guessTimes, type Span, spokenText, wordsIn } from "./words.ts";

/** What a sound file tells about one line. */
export interface Voice {
  seconds: number;
  /** How loud it is, 0 to 9, for each frame. */
  loud?: string;
  /** When each word of the line is said in it, if the voice service told. */
  words?: Span[];
}
export type Voices = Record<string, Voice>;

/** A word at its time in the film. */
export interface SaidWord {
  text: string;
  from: number;
  to: number;
  /** One that counts. The captions show it in colour. */
  stress?: true;
}
/** Something said, at its time in the film. */
export interface Said {
  who: string;
  text: string;
  unseen: boolean;
  voice?: string;
  from: number;
  seconds: number;
  loud?: string;
  /** How much faster than it was spoken the voice is played. */
  speed?: number;
  words: SaidWord[];
  /** Nobody told when the words are said, so their times are a guess. */
  guessed?: true;
}

/** A voice may be played this much faster before it sounds hurried. */
const FASTEST = 1.25;
/** Words a minute of a narration before there is a voice, unless the film has a pace. */
const USUAL_PACE = 165;

/** Puts one line on the time of the film, with every word of it. */
export function sayAt(
  line: Pick<Told, "who" | "text" | "unseen" | "voice" | "pace">,
  from: number,
  voices: Voices,
  guess: (words: number) => number,
  usual?: number,
): Said {
  const written = wordsIn(line.text);
  const voice = line.voice ? voices[line.voice] : undefined;
  // A line that is meant to be slow is not hurried with the others.
  const rate = line.pace ? PACE_SPEED[line.pace] : 1;
  const pace = usual && usual * rate;
  const seconds = voice?.seconds ?? guess(written.length) / rate;
  const own = (written.length * 60) / seconds;
  const speed =
    voice && pace ? Math.round(Math.min(FASTEST, Math.max(1, pace / own)) * 100) / 100 : 1;
  const told = voice?.words?.length === written.length ? voice.words : undefined;
  const times = told ?? guessTimes(written, seconds, voice?.loud);
  const loud = voice?.loud && faster(voice.loud, speed);
  return {
    ...{ who: line.who, text: spokenText(line.text), unseen: line.unseen, from },
    seconds: seconds / speed,
    ...(line.voice && { voice: line.voice }),
    ...(loud && { loud }),
    ...(speed !== 1 && { speed }),
    words: written.map(({ text, stress }, i) => ({
      text,
      from: exact(from + times[i]![0] / speed),
      to: exact(from + times[i]![1] / speed),
      ...(stress && { stress }),
    })),
    ...(!told && { guessed: true }),
  };
}

const exact = (seconds: number) => Math.round(seconds * 1000) / 1000;

const faster = (loud: string, speed: number) =>
  speed === 1
    ? loud
    : Array.from(
        { length: Math.ceil(loud.length / speed) },
        (_, i) => loud[Math.min(loud.length - 1, Math.round(i * speed))],
      ).join("");

/** The whole narration, one part after the other. */
export function tell(parts: Told[], voices: Voices, pace?: number): Said[] {
  let at = 0;
  return parts.map((part) => {
    const guess = (words: number) => Math.max(0.4, (words * 60) / (pace ?? USUAL_PACE));
    const said = sayAt(part, exact(at + part.pause), voices, guess, pace);
    at = said.from + said.seconds;
    return said;
  });
}

/** Shorter than this nobody sees what a shot shows. In frames. */
const SHORTEST = 6;
/** After the last word, in seconds. */
const AFTER = 0.3;
/** Of a shot that shares its time with others and names no length, at least. */
const SHARE = 0.5;

/**
 * The first frame of each shot, and the end of the last one. A shot begins on its words. Those without
 * words share the time until the next that has some: a length that is given is kept if there is room.
 */
export function cutOnWords(
  shots: Pick<Shot, "id" | "on" | "seconds">[],
  narration: Said[],
  problem: (what: string) => void,
): number[] {
  const words = narration.flatMap((said) => said.words);
  const spokenUntil = Math.max(0, ...narration.map((said) => said.from + said.seconds));
  /** The shots whose first moment is known. */
  const known = [{ shot: 0, at: 0 }];
  let next = 0;
  for (const [i, { id, on }] of shots.entries()) {
    const word = on === undefined ? -1 : findWords(words, on, next);
    if (word < 0) {
      if (on !== undefined) problem(`shot ${id}: ${notSaid(on, words, next)}`);
      // The first word belongs to the first shot.
      if (!i) next = 1;
      continue;
    }
    next = word + 1;
    if (i) known.push({ shot: i, at: words[word]!.from });
  }
  const starts: number[] = [];
  for (const [k, { shot, at }] of known.entries()) {
    const after = known[k + 1];
    const group = shots.slice(shot, after?.shot);
    const given = group.reduce((all, { seconds }) => all + (seconds ?? 0), 0);
    const open = group.filter(({ seconds }) => seconds === undefined).length;
    const until = after?.at ?? Math.max(spokenUntil + AFTER, at + given + open * SHARE);
    const left = until - at - given;
    const isRoom = open > 0 && left >= open * SHARE;
    const lengths = group.map(({ seconds }) => seconds ?? (isRoom ? left / open : SHARE));
    const scale = (until - at) / lengths.reduce((a, b) => a + b, 0);
    let from = at;
    for (const length of lengths) {
      starts.push(Math.round(from * FPS));
      from += length * scale;
    }
    if (!after) starts.push(Math.round(until * FPS));
  }
  for (const [i, { id }] of shots.entries()) {
    const frames = starts[i + 1]! - starts[i]!;
    if (frames < SHORTEST)
      problem(
        `shot ${id}: it would last only ${(frames / FPS).toFixed(2)}s until the next one. Hang one of them on another word, or leave one out.`,
      );
  }
  return starts;
}

const MOST_SHOWN = 14;
export const notSaid = (on: string, words: SaidWord[], from: number, until?: number) => {
  const there = words.slice(from, until);
  const shown = there.slice(0, MOST_SHOWN).map(({ text }) => text);
  const more = there.length > MOST_SHOWN ? " ..." : "";
  return there.length
    ? `nobody says "${on}" there. The words there are: ${shown.join(" ")}${more}`
    : `nobody says "${on}" there, because no words are left there. "on" needs words of the narration.`;
};

/** So that a mouth and a hand are already moving when a picture cuts in, in seconds. */
const MARGIN = 0.5;

/** What of a line is heard during a shot, so that a change of other words leaves the shot as it is. */
export function heardDuring(said: Said, from: number, seconds: number) {
  const inside = said.words.filter((w) => w.to > from && w.from < from + seconds);
  if (!inside.length) return;
  const skipped = Math.max(0, Math.round((from - MARGIN - said.from) * FPS));
  const start = said.from + skipped / FPS;
  const end = Math.min(said.from + said.seconds, from + seconds + MARGIN);
  const frames = Math.ceil((end - start) * FPS);
  return {
    ...{ who: said.who, unseen: said.unseen },
    text: inside.map(({ text }) => text).join(" "),
    at: exact(start - from),
    seconds: exact(end - start),
    ...(said.loud && { loud: said.loud.slice(skipped, skipped + frames) || "0" }),
  };
}
