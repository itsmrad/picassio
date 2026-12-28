import {
  type Canvas,
  CaptionClip,
  type CaptionStyle,
  type ClipOf,
  captionLook,
  isTall,
  newId,
  SAFE,
} from "@picassio/core";
import { type FilmPlan, FPS, plainWord, type SaidWord } from "@picassio/scenes";
import { CAPTIONS, clearOfFaces } from "@picassio/scenes/check";

const MOST_WORDS = 3;
/** So that a group is one line, or two short ones. */
const MOST_LETTERS = 16;
/** A longer silence ends a group. In seconds. */
const REST = 0.25;
/** Words stay a moment after they are said, so that short ones can be read. */
const LINGER = 0.3;
const MARK = /[.,!?…:;।–—。、！？，]["'”’)」』]*$/;
const SENTENCE = /[.!?…।。！？]["'”’)」』]*$/;
/** Words that say little by themselves, and so do not end a group. */
const LEANS =
  /^(a|an|the|and|or|but|to|of|in|on|at|by|for|from|with|is|was|are|his|her|its|my|your|their|our|no|so|as|if|than|it|he|she|we|they|you|me|him|them|us|i)$/i;

/** One to three words that are read at once. Never over a rest, a comma, or a cut of the picture. */
export function groupWords(
  words: SaidWord[],
  cuts: number[],
  most = { words: MOST_WORDS, letters: MOST_LETTERS },
): SaidWord[][] {
  const groups: SaidWord[][] = [];
  const isCut = (from: number, to: number) =>
    cuts.some((cut) => cut > from + 0.5 / FPS && cut <= to + 0.5 / FPS);
  const lettersOf = (group: SaidWord[]) => group.reduce((all, { text }) => all + text.length, 0);
  const isFull = (group: SaidWord[], next: SaidWord) =>
    group.length >= most.words || lettersOf(group) + next.text.length > most.letters;
  const joins = (group: SaidWord[], next: SaidWord) => {
    const last = group.at(-1)!;
    return (
      !isFull(group, next) &&
      !MARK.test(last.text) &&
      next.from - last.to < REST &&
      !isCut(last.from, next.from)
    );
  };
  for (const word of words) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group && joins(group, word)) group.push(word);
    // "wears a" and "hat" are read worse than "wears" and "a hat".
    else if (group && last && group.length > 1 && LEANS.test(last.text) && joins([last], word))
      groups.push([group.pop()!, word]);
    else groups.push([word]);
  }
  return groups;
}

/**
 * The words that count: those the story marks, and in a sentence without any its last word that says
 * something, because that is where a voice puts the weight.
 */
export function stressed(words: SaidWord[]): SaidWord[] {
  const all = words.map((word) => ({ ...word }));
  let first = 0;
  for (const [i, { text }] of all.entries()) {
    if (i < all.length - 1 && !SENTENCE.test(text)) continue;
    const sentence = all.slice(first, i + 1);
    first = i + 1;
    if (sentence.some(({ stress }) => stress)) continue;
    const last = sentence.findLast((word) => !LEANS.test(word.text.replace(/\P{L}/gu, "")));
    if (last && sentence.length > 1) last.stress = true;
  }
  return all;
}

/** Over a run the words are the story, so they are larger, and one or two at a time. */
const OVER_RUN = { size: 0.062, y: 0.27, letters: 10, words: 2 };
/** Under the board of two who explain, and under their faces. */
const UNDER_BOARD = 0.615;
const isRun = ({ shots }: Pick<FilmPlan, "shots">) => !!shots[0]?.course;

/** Large. Each word comes when it is said, and only those that count are in colour. */
export function captionStyle(canvas: Canvas, plan?: Pick<FilmPlan, "shots">): CaptionStyle {
  const { text, ...style } = captionLook({ canvas }, "bold");
  const isLarge = plan && isRun(plan) && isTall(canvas);
  return {
    ...style,
    ...(isLarge && { y: OVER_RUN.y }),
    text: isTall(canvas) ? { ...text, size: isLarge ? OVER_RUN.size : 0.05 } : text,
    highlight: "reveal",
    wordsPerCue: MOST_WORDS,
  };
}

/** Of the height of one letter, how much a line takes, and how wide a letter is. */
const LINE = 1.15;
const WIDE = 0.64;

/** The captions of a film: each group as long as it is said, at a height where it hides no face. */
export function filmCaptions(
  plan: FilmPlan,
  style: CaptionStyle,
  canvas: Canvas,
  startMs: number,
  /** The highest that they may stand. */
  top: number = SAFE.top,
): ClipOf<"caption">[] {
  const cuts = plan.shots.map(({ from }) => from / FPS);
  // What is drawn large as a sound is not written a second time.
  const isDrawn = (group: SaidWord[]) =>
    plan.sound.noises.some(
      ({ word, from }) =>
        word &&
        Math.abs(from - group[0]!.from) < 0.6 &&
        plainWord(word) === plainWord(group.map(({ text }) => text).join("")),
    );
  const groups = plan.sound.lines
    .flatMap(({ words }) => groupWords(stressed(words), cuts, isRun(plan) ? OVER_RUN : undefined))
    .filter((group) => !isDrawn(group));
  groups.sort((a, b) => a[0]!.from - b[0]!.from);
  const heights = heightsOf(plan, groups, style, canvas, top);
  const ms = (seconds: number) => Math.round(seconds * 1000);
  return groups.flatMap((group, i): ClipOf<"caption">[] => {
    const from = group[0]!.from;
    const said = group.at(-1)!.to;
    // A picture that has gone takes its words along.
    const ends = [groups[i + 1]?.[0]?.from, cuts.find((cut) => cut > said), plan.seconds];
    const until = Math.min(said + LINGER, ...ends.filter((end) => end !== undefined));
    if (ms(until) <= ms(from)) return [];
    const y = heights[i]!;
    return [
      CaptionClip.parse({
        ...{ type: "caption", id: newId("clip") },
        ...{ startMs: startMs + ms(from), durationMs: ms(until) - ms(from) },
        words: group.map((word) => ({
          text: word.text.slice(0, 80),
          startMs: ms(word.from) - ms(from),
          endMs: Math.max(ms(word.from) - ms(from) + 1, ms(word.to) - ms(from)),
          ...(word.stress && { emphasis: true }),
        })),
        ...(y !== style.y && { y }),
      }),
    ];
  });
}

/** The shot at a moment. A cut lies on a frame, so it can be half a frame after its word. */
const shotAt = (cuts: number[], time: number) =>
  Math.max(
    0,
    cuts.findLastIndex((cut) => cut <= time + 0.51 / FPS),
  );

/** How many moments of a shot are looked at, because people move. */
const LOOKS = 8;
/** A group leaves the height of its shot only for a face, not for a chin. */
const JUMP = LOOKS * 0.006;
/**
 * How high each group stands. A shot has one height, so that words do not jump while its picture stands,
 * and only a group that would lie on a face there goes elsewhere.
 */
function heightsOf(
  plan: FilmPlan,
  groups: SaidWord[][],
  style: CaptionStyle,
  canvas: Canvas,
  top: number,
): number[] {
  const cuts = plan.shots.map(({ from }) => from / FPS);
  const { size, maxWidth } = style.text;
  const tall = isTall(canvas);
  const [, ...others] = CAPTIONS[tall ? "tall" : "wide"].map((y) => Math.max(y, top + size));
  const boxOf = (some: SaidWord[][]) => {
    const boxes = some.map((group) => {
      const letters = group.reduce((all, { text }) => all + text.length + 1, 0);
      return (letters * WIDE * size * canvas.height) / canvas.width;
    });
    const widest = Math.max(...boxes);
    return {
      ...{ x: 0.5, wide: Math.min(widest, maxWidth) },
      high: size * LINE * Math.ceil(widest / maxWidth),
    };
  };
  const best = (some: SaidWord[][], first = style.y, gain?: number) => {
    const [from, to] = [some[0]![0]!.from, some.at(-1)!.at(-1)!.to];
    const times = Array.from({ length: LOOKS }, (_, k) => from + ((k + 0.5) / LOOKS) * (to - from));
    const box = boxOf(some);
    const ys = [...new Set([first, style.y, ...others])];
    return clearOfFaces(
      plan,
      times,
      ys.map((y) => ({ ...box, y })),
      gain,
    ).y;
  };
  // Words that jump about are not read, and on a course there is always room over the runner.
  if (isRun(plan)) return groups.map(() => style.y);
  const shotOf = (group: SaidWord[]) => shotAt(cuts, group[0]!.from);
  const byShot = plan.shots.map(({ board, camera }, i) => {
    if (board && camera.from) return UNDER_BOARD;
    const here = groups.filter((group) => shotOf(group) === i);
    return here.length ? best(here) : style.y;
  });
  return groups.map((group) => {
    const own = byShot[shotOf(group)]!;
    return own === UNDER_BOARD ? own : best([group], own, JUMP);
  });
}
