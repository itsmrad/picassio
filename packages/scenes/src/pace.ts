import { Acting } from "./act.ts";
import { facesAt, READABLE_FACE } from "./check.ts";
import type { FilmPlan } from "./plan.ts";
import { ONLY_FACE } from "./told.ts";
import { WAYS, type WayName } from "./ways/index.ts";
import { wordsIn } from "./words.ts";

/** How a film is told, in numbers, from its plan alone. Times are seconds, shares are 0 to 1. */
export interface Pace {
  wordsAMinute: number;
  shot: number;
  /** The longest one after the opening, without those that may be held. */
  longest: { id: string; seconds: number };
  /** The first moment at which a face can be read, and its height in the picture. */
  face?: { at: number; high: number };
  /** The longest the voice is silent before the end, and when that begins. */
  silence: { at: number; seconds: number };
  /** The longest that nothing new happens, in the first seconds and after them. */
  news: { at: number; seconds: number }[];
  /** Shots in which two or more people can be seen. */
  together: number;
  /** Cuts that stay in the place. */
  staying: number;
  /** Sentences during which the picture does not change. */
  still: string[];
  /** Shots in which arms go up, and shots in which nobody does more than look or feel. */
  raised: string[];
  idle: string[];
}

/** What a way of telling asks for. A pair is the least and the most. */
export interface Range {
  wordsAMinute: [number, number];
  shot: [number, number];
  opening: number;
  longest: number;
  /** So many shots may be longer than that. */
  held: number;
  /** Of the longest of those. */
  breath: number;
  /** Until when a face can be read, and how large it is then. */
  face: { by: number; high: number };
  silence: number;
  /** How long nothing new may happen, in the first seconds and after them. */
  news: [number, number];
  together: number;
  staying: number;
  /** How many sentences may pass without a change in the picture. */
  still: number;
}

/** Fewer shots than this are a try, not a film. */
const FEWEST = 4;
/** Until then somebody decides whether to stay. */
const START = 6;
/** Times are never exact to the frame. */
const SLACK = 0.15;
/** A change may come this much before or after the words it belongs to. */
const NEAR = 0.4;
const TOO_SMALL_TO_SEE = ["blink", "stare"];
/** Arms go up for one cheer and one fright. */
const MOST_RAISED = 2;
/** Until when the first deed has begun, and what stops nobody who scrolls. */
const AT_ONCE = 0.2;
const IS_NO_OPENING = [...ONLY_FACE, "wave", "nod", "walk", "point"];
/** The part of the shots in which nobody has to do anything. */
const MOST_IDLE = 0.6;

/** What is out of range for the way the film is told. Each line says what to change. */
export function checkPace(plan: FilmPlan, way: WayName): string[] {
  if (plan.shots.length < FEWEST) return [];
  const { pace: range } = WAYS[way];
  const is = paceOf(plan, range.held);
  const found: string[] = [];
  const say = (wrong: boolean, what: string) => wrong && found.push(what);
  const [slow, fast] = range.wordsAMinute;
  const words = Math.round(is.wordsAMinute);
  const isSpoken = plan.sound.lines.length > 0;
  say(
    isSpoken && words < slow,
    `It says ${words} words a minute, and this way needs ${slow} to ${fast}. Let the voice speak faster, or write more words for the same shots.`,
  );
  say(
    words > fast,
    `It says ${words} words a minute, and this way needs ${slow} to ${fast}. Leave out words that the picture shows already.`,
  );
  const [short, long] = range.shot;
  say(
    is.shot > long,
    `A shot lasts ${tenth(is.shot)}s on average, and this way needs ${short}s to ${long}s. Give each phrase a shot of its own: ${Math.ceil(plan.seconds / long)} shots or more.`,
  );
  say(
    is.shot < short,
    `A shot lasts ${tenth(is.shot)}s on average, and this way needs ${short}s to ${long}s. Join shots: ${Math.floor(plan.seconds / short)} or fewer.`,
  );
  const [first] = plan.shots;
  say(
    !first!.does.some((deed) => deed.at <= AT_ONCE && !IS_NO_OPENING.includes(deed.do)),
    `shot ${first!.id}: the film opens on somebody who only stands, looks, or greets. The strange thing itself has to happen in the first picture, at 0, to a person: somebody shrinks while they pay.`,
  );
  say(
    first!.seconds > range.opening,
    `shot ${first!.id}: the opening lasts ${tenth(first!.seconds)}s. Cut after ${range.opening}s at the latest.`,
  );
  say(
    is.longest.seconds > range.longest,
    `shot ${is.longest.id}: it lasts ${tenth(is.longest.seconds)}s. ${range.held > 1 ? `Only ${range.held} shots` : "Only one shot, the breath before the turn,"} may be longer than ${range.longest}s. Cut to another size or person in between.`,
  );
  const breath = Math.max(...plan.shots.slice(1).map((shot) => shot.seconds));
  say(
    breath > range.breath,
    `The longest shot lasts ${tenth(breath)}s. Also a breath is over after ${range.breath}s.`,
  );
  const { face } = is;
  if (!face || face.at > range.face.by)
    found.push(
      `${face ? `The first face that can be read comes at ${tenth(face.at)}s` : "No face can be read in the first seconds"}. Begin on one person, with the size medium or close, by ${range.face.by}s.`,
    );
  else
    say(
      face.high < range.face.high,
      `The first face fills ${percent(face.high)} of the height. Make it ${percent(range.face.high)} or more: one person, with the size medium or close.`,
    );
  say(
    isSpoken && is.silence.seconds > range.silence,
    `Nobody speaks for ${tenth(is.silence.seconds)}s from ${tenth(is.silence.at)}s on. Keep silence under ${range.silence}s: shorten those shots, or say something there.`,
  );
  for (const [i, { at, seconds }] of is.news.entries())
    say(
      seconds > range.news[i]! + SLACK,
      `Nothing new happens for ${tenth(seconds)}s from ${tenth(at)}s on. ${i ? "Let" : `In the first ${START}s let`} there be something every ${range.news[i]}s: a cut, a deed, or a word on the picture.`,
    );
  say(
    is.together < range.together,
    `Only ${percent(is.together)} of the shots show two or more people. Make it ${percent(range.together)}: let the people of the place be seen behind, or react.`,
  );
  say(
    is.staying < range.staying,
    `Only ${percent(is.staying)} of the cuts stay in the place. Make it ${percent(range.staying)}: use fewer places, and show each from new angles before you leave it.`,
  );
  say(
    is.still.length > range.still,
    `Nothing changes in the picture while this is said: ${is.still
      .slice(0, 5)
      .map((text) => `"${text}"`)
      .join(", ")}. Cut there, or let somebody do what is said.`,
  );
  say(
    is.raised.length > MOST_RAISED,
    `Arms go up in ${is.raised.length} shots: ${is.raised.join(", ")}. Keep that for one real cheer or fright. In the others let them do what is said, with a thing or with somebody.`,
  );
  say(
    is.idle.length > plan.shots.length * MOST_IDLE,
    `Nobody does anything in ${is.idle.length} of ${plan.shots.length} shots: ${is.idle.slice(0, 12).join(", ")}. To look and to feel is not enough. Give most of them a deed such as give, take, eat, push, hide, or carry.`,
  );
  return found;
}

/**
 * Why a film may not be filmed as it is: too few words for its time. Only slow voices, which nobody can
 * write away, are let through.
 */
export function tooSlow(plan: FilmPlan, way: WayName): string | undefined {
  // A film without a word is told by its pictures.
  if (plan.shots.length < FEWEST || !plan.sound.lines.length) return;
  const [slow] = WAYS[way].pace.wordsAMinute;
  const words = paceOf(plan).wordsAMinute;
  const { lines } = plan.sound;
  const speaking = lines.reduce((sum, line) => sum + line.seconds, 0);
  const isSlowVoice = lines.every((line) => line.voice) && (words * plan.seconds) / speaking < slow;
  if (words >= slow || isSlowVoice) return;
  const most = Math.floor((words * plan.seconds) / slow);
  return `The film is told too slowly: ${Math.round(words)} words a minute, and this way needs ${slow} or more. Its words are enough for ${most} seconds, and it lasts ${Math.round(plan.seconds)}. Tell it in narration and hang the shots on its words, without "seconds" and long pauses, or take shots out. If the user wants it slow, choose the way quiet.`;
}

/** `held` is how many long shots are meant, and so not counted. */
export function paceOf(plan: FilmPlan, held = 1): Pace {
  const { shots, seconds, shape, sound } = plan;
  const lines = [...sound.lines].sort((a, b) => a.from - b.from);
  const words = lines.reduce((sum, line) => sum + countWords(line.text), 0);
  const later = shots.slice(1).sort((a, b) => b.seconds - a.seconds);
  const { id, seconds: long } = later[held] ?? later.at(-1) ?? shots[0]!;
  const cuts = shots.slice(1).map((shot, i) => shot.placeId === shots[i]!.placeId);
  const face = firstFace(plan);
  return {
    wordsAMinute: (words * 60) / seconds,
    shot: seconds / shots.length,
    longest: { id, seconds: long },
    ...(face && { face }),
    silence: longestSilence(lines, seconds),
    news: longestWithoutNews(plan),
    together: share(
      shots.map((shot) => {
        const seen = facesAt(shot, new Acting(shot), shape, shot.seconds / 2);
        return seen.filter(({ fault }) => fault?.kind !== "out").length > 1;
      }),
    ),
    staying: cuts.length ? share(cuts) : 1,
    still: stillSentences(plan),
    raised: shots.filter(({ does }) => does.some((d) => d.do === "raise-arms")).map((s) => s.id),
    idle: shots
      .filter(({ does }) => does.every((deed) => ONLY_FACE.includes(deed.do)))
      .map((shot) => shot.id),
  };
}

const LOOKED_AT = 4;

function firstFace({ shots, shape }: FilmPlan): Pace["face"] {
  let from = 0;
  for (const shot of shots) {
    if (from > LOOKED_AT) return;
    const acting = new Acting(shot);
    for (let t = 0.05; t < shot.seconds; t += 0.1) {
      const seen = facesAt(shot, acting, shape, t).filter(({ fault }) => !fault);
      const high = Math.max(0, ...seen.map((one) => one.high));
      if (high >= READABLE_FACE) return { at: from + t, high };
    }
    from += shot.seconds;
  }
  return;
}

type SpokenLine = FilmPlan["sound"]["lines"][number];

/** The end is no silence: the last picture may stand for a moment. */
function longestSilence(lines: SpokenLine[], seconds: number): Pace["silence"] {
  let [until, longest] = [0, { at: 0, seconds: 0 }];
  for (const line of lines) {
    if (line.from - until > longest.seconds) longest = { at: until, seconds: line.from - until };
    until = Math.max(until, line.from + line.seconds);
  }
  return lines.length ? longest : { at: 0, seconds };
}

function longestWithoutNews(plan: FilmPlan): Pace["news"] {
  const all = [...changesOf(plan), plan.seconds].sort((a, b) => a - b);
  const none = { at: 0, seconds: 0 };
  const longest = [none, none];
  for (const [i, to] of all.slice(1).entries()) {
    const at = all[i]!;
    const part = at < START ? 0 : 1;
    if (to - at > longest[part]!.seconds) longest[part] = { at, seconds: to - at };
  }
  return longest;
}

/** When something new is seen: a cut, a deed, or a drawn word. */
function changesOf({ shots, sound }: FilmPlan): number[] {
  let from = 0;
  const changes = shots.flatMap((shot) => {
    const start = from;
    from += shot.seconds;
    const deeds = shot.does.filter((deed) => !TOO_SMALL_TO_SEE.includes(deed.do));
    const drawn = shot.effects ?? [];
    return [start, ...[...deeds, ...drawn].map(({ at }) => start + at)];
  });
  return [...changes, ...sound.noises.filter((noise) => noise.word).map((noise) => noise.from)];
}

function stillSentences(plan: FilmPlan): string[] {
  const changes = changesOf(plan);
  return plan.sound.lines
    .flatMap(sentencesOf)
    .filter(({ from, to }) => !changes.some((at) => at > from - NEAR && at < to))
    .map(({ text }) => text);
}

/** The sentences of a line, each with its time. If nobody knows when the words are said, all take as long. */
function sentencesOf({
  text,
  from,
  seconds,
  ...line
}: SpokenLine & { words?: { from: number }[] }) {
  const all = countWords(text);
  const each = seconds / all;
  const known = line.words?.length === all ? line.words : undefined;
  const timeOf = (word: number) => known?.[word]?.from ?? from + word * each;
  let said = 0;
  return (text.match(/[^.!?…।]+[.!?…।]*["”']?/g) ?? [text]).flatMap((one) => {
    const count = countWords(one);
    if (!count) return [];
    const start = timeOf(said);
    said += count;
    return [{ text: one.trim(), from: start, to: timeOf(said) }];
  });
}

const countWords = (text: string) => wordsIn(text).length;
const share = (all: boolean[]) => all.filter(Boolean).length / all.length;
const tenth = (n: number) => n.toFixed(1);
const percent = (n: number) => `${Math.round(n * 100)}%`;
