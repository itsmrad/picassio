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
import { type FilmPlan, FPS, type PlannedSound, type SaidWord } from "@picassio/scenes";
import { clearOfFaces } from "@picassio/scenes/check";

const MOST_WORDS = 3;
/** So that a group is one line, or two short ones. */
const MOST_LETTERS = 18;
/** A longer silence ends a group. In seconds. */
const REST = 0.25;
/** Words stay a moment after they are said, so that short ones can be read. */
const LINGER = 0.3;
const MARK = /[.,!?…:;।–—]["'”’)]*$/;
/** Words that say little by themselves, and so do not end a group. */
const LEANS =
  /^(a|an|the|and|or|but|to|of|in|on|at|by|for|from|with|is|was|are|his|her|its|my|your|their|our|no|so|as|if|than)$/i;

/** One to three words that are read at once. Never over a rest, a comma, or a cut of the picture. */
export function groupWords(words: SaidWord[], cuts: number[]): SaidWord[][] {
  const groups: SaidWord[][] = [];
  const isCut = (from: number, to: number) =>
    cuts.some((cut) => cut > from + 0.5 / FPS && cut <= to + 0.5 / FPS);
  const lettersOf = (group: SaidWord[]) => group.reduce((all, { text }) => all + text.length, 0);
  const isFull = (group: SaidWord[], next: SaidWord) =>
    group.length >= MOST_WORDS || lettersOf(group) + next.text.length > MOST_LETTERS;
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

/** Large, and only the words that count are in colour. */
export function captionStyle(canvas: Canvas): CaptionStyle {
  const { text, ...style } = captionLook({ canvas }, "bold");
  return {
    ...style,
    text: isTall(canvas) ? { ...text, size: 0.05 } : text,
    highlight: "none",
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
): ClipOf<"caption">[] {
  const cuts = plan.shots.map(({ from }) => from / FPS);
  const groups = plan.sound.lines.flatMap(({ words }) => groupWords(words, cuts));
  groups.sort((a, b) => a[0]!.from - b[0]!.from);
  const heights = heightsOf(plan, groups, style, canvas);
  const ms = (seconds: number) => Math.round(seconds * 1000);
  return groups.flatMap((group, i): ClipOf<"caption">[] => {
    const from = group[0]!.from;
    const said = group.at(-1)!.to;
    // A picture that has gone takes its words along.
    const ends = [groups[i + 1]?.[0]?.from, cuts.find((cut) => cut > said), plan.seconds];
    const until = Math.min(said + LINGER, ...ends.filter((end) => end !== undefined));
    if (ms(until) <= ms(from)) return [];
    const y = heights[shotAt(cuts, from)]!;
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

/** For each shot one height, so that words do not jump while a picture stands. */
function heightsOf(
  plan: FilmPlan,
  groups: SaidWord[][],
  style: CaptionStyle,
  canvas: Canvas,
): number[] {
  const cuts = plan.shots.map(({ from }) => from / FPS);
  const { size, maxWidth } = style.text;
  const tall = isTall(canvas);
  const others = tall ? [0.5, SAFE.top + size, 0.32] : [0.14];
  return plan.shots.map((_, i) => {
    const here = groups.filter((group) => shotAt(cuts, group[0]!.from) === i);
    if (!here.length) return style.y;
    const boxes = here.map((group) => {
      const letters = group.reduce((all, { text }) => all + text.length + 1, 0);
      return (letters * WIDE * size * canvas.height) / canvas.width;
    });
    const widest = Math.max(...boxes);
    const box = {
      ...{ x: 0.5, wide: Math.min(widest, maxWidth) },
      high: size * LINE * Math.ceil(widest / maxWidth),
    };
    const times = here.flatMap((group) => [group[0]!.from + 0.05, group.at(-1)!.to]);
    return clearOfFaces(
      plan,
      times,
      [style.y, ...others].map((y) => ({ ...box, y })),
    ).y;
  });
}

/** Whether something is said at a moment, so that other words keep away from the captions. */
export const isSaidIn = ({ lines }: PlannedSound, from: number, to: number) =>
  lines.some((line) => from < line.from + line.seconds && to > line.from);
