import { type Canvas, isTall, SAFE, TALL_SCRIPT, type TextStyle } from "@picassio/core";
import { type Seen, whereThings } from "@picassio/graphics";

/** Judges a drawn shot by where its things are: what words would cover, and what nobody would see. */

type Box = Seen["box"];
type Size = Pick<Canvas, "width" | "height">;
type Drawing = Record<string, unknown>;

const FRAMES = { tall: [1080, 1920], wide: [1920, 1080], square: [1080, 1080] } as const;
const frameOf = (drawing: Drawing) => FRAMES[(drawing.frame ?? "tall") as keyof typeof FRAMES];

const area = ({ w, h }: Box) => Math.max(0, w) * Math.max(0, h);
const shared = (a: Box, b: Box): Box => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return {
    ...{ x, y },
    w: Math.min(a.x + a.w, b.x + b.w) - x,
    h: Math.min(a.y + a.h, b.y + b.h) - y,
  };
};
/** Which part of `a` lies in `b`. */
const within = (a: Box, b: Box) => area(shared(a, b)) / Math.max(1, area(a));

/** Larger than this, a thing without a face is the place: a wall, a floor, the sky. */
const PLACE = 0.4;
const isPlace = ({ box, face }: Seen, frame: Box) =>
  !face && area(shared(box, frame)) / area(frame) > PLACE;

// Words ---------------------------------------------------------------------------------------

/** How much a covered part matters, for its area. */
const WEIGHT = { face: 5, thing: 1 };
/** Words stay where the example has them unless another place is this much better. */
const BETTER_BY = 0.2;
const LETTER_WIDTH = 0.66;

/** How high the words take up, as a part of the picture. */
function highOf(words: string, style: TextStyle, { width, height }: Size) {
  const size = style.size * height;
  const lines = Math.ceil((words.length * size * LETTER_WIDTH) / (style.maxWidth * width));
  return { lines, high: lines * style.size * Math.max(1, style.lineHeight) };
}

/** Small enough for its longest word to stay whole, and for each line to take two rows at most. */
export function fitted(lines: string[], style: TextStyle, { width, height }: Size): TextStyle {
  const room = (style.maxWidth * width) / (height * LETTER_WIDTH);
  const sizes = lines.map((line) => {
    const longest = Math.max(...line.split(/\s+/).map((word) => word.length));
    // Two rows are never filled to the end.
    return Math.min(room / longest, (room * 2 * 0.85) / line.length);
  });
  const size = Math.min(style.size, ...sizes);
  return size < style.size ? { ...style, size: Math.round(size * 10_000) / 10_000 } : style;
}

/** The top of the picture, below what phone apps draw there. */
export const highPlace = (high: number, canvas: Size) =>
  (isTall(canvas) ? SAFE.top : 0.05) + (high * TALL_SCRIPT) / 2;

/** The middle of the words, as a part of the height: where they cover least of what is drawn. */
export function placeWords(
  drawing: Drawing,
  lines: string[],
  { style, y, canvas }: { style: TextStyle; y: number; canvas: Size },
): number {
  const [w, h] = frameOf(drawing);
  const scale = Math.max(canvas.width / w, canvas.height / h);
  const frame = { x: 0, y: 0, w, h };
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
  const size = highOf(longest, style, canvas);
  const wide = Math.min(
    style.maxWidth * canvas.width,
    longest.length * style.size * canvas.height * LETTER_WIDTH,
  );
  const seen = [0.1, 0.5, 0.9].map((part) => whereThings(drawing, part));
  const cost = (middle: number) => {
    // The drawing covers the picture, so its edges can lie outside.
    const words = {
      x: w / 2 - wide / scale / 2,
      y: h / 2 + ((middle - size.high / 2 - 0.5) * canvas.height) / scale,
      w: wide / scale,
      h: (size.high * canvas.height) / scale,
    };
    const covered = seen.map((things) =>
      things
        .filter((thing) => !isPlace(thing, frame))
        .reduce(
          (sum, { box, face }) =>
            sum +
            WEIGHT.thing * within(words, box) +
            (face ? WEIGHT.face * within(words, face) : 0),
          0,
        ),
    );
    return covered.reduce((a, b) => a + b, 0) / covered.length;
  };
  const high = highPlace(size.high, canvas);
  return cost(high) < cost(y) - BETTER_BY ? high : y;
}

// What nobody would see -----------------------------------------------------------------------

interface Mover {
  name?: string;
  at?: number;
  enter?: string;
  acts?: { at: number; for: number }[];
}
const LONG_MS = 1400;
/** In the first shot something has to happen by then. */
const SOON_MS = 900;

/** What a viewer would miss in this shot, and what to do about it. */
export function missedIn(drawing: Drawing, durationMs: number, isFirst: boolean): string[] {
  const things = drawing.things as Mover[];
  const [w, h] = frameOf(drawing);
  const frame = { x: 0, y: 0, w, h };
  const faults: string[] = [];
  const starts = things.flatMap(({ at = 0, enter, acts = [] }) => [
    ...(enter ? [at] : []),
    ...acts.map((act) => act.at),
  ]);
  if (!starts.length && durationMs > LONG_MS) {
    faults.push("Nothing happens in it. Let the thing that the words tell happen, with acts.");
  } else if (isFirst && Math.min(...starts) * durationMs > SOON_MS) {
    faults.push("Its first second is still. Let something happen at once.");
  }
  const times = [0.3, 0.5, 0.7, 0.95].map((part) => whereThings(drawing, part));
  const names = new Set(things.flatMap(({ name }) => (name ? [name] : [])));
  for (const name of names) {
    const moves = things.some((t) => t.name === name && (t.enter || t.acts?.length));
    const views = times.flatMap((all) => {
      const i = all.findIndex((thing) => thing.name === name);
      const found = all[i];
      if (!found || isPlace(found, frame)) return [];
      const before = all.slice(i + 1).filter((thing) => !isPlace(thing, frame));
      return [
        {
          inside: within(found.box, frame),
          face: found.face ? within(found.face, frame) : 1,
          hidden: Math.max(0, ...before.map(({ box }) => within(found.box, box))),
          by: before.reduce<Seen | undefined>(
            (most, thing) =>
              !most || within(found.box, thing.box) > within(found.box, most.box) ? thing : most,
            undefined,
          )?.name,
        },
      ];
    });
    if (!views.length) continue;
    const last = views.at(-1)!;
    if (Math.max(...views.map((v) => v.face)) < 0.85) {
      faults.push(`The face of "${name}" is cut off by the edge. Move it in, or make it smaller.`);
    } else if (moves && Math.max(...views.map((v) => v.inside)) < 0.7) {
      faults.push(`"${name}" never comes into the picture as a whole. Bring it further in.`);
    } else if (moves && last.inside > 0.5 && last.hidden > 0.6) {
      const by = last.by ? `"${last.by}"` : "something nearer";
      faults.push(
        `"${name}" moves, but ends behind ${by}. Let it end in free space, or put it later in things.`,
      );
    }
  }
  return faults;
}

/** A camera that stands still makes a drawing look like a photo, so it comes a little nearer. */
export function withCamera(drawing: Drawing, durationMs: number): Drawing {
  type View = { x: number; y: number; zoom: number };
  const { from, to } = drawing as { from?: View; to?: View };
  const [a, b] = [from ?? to, to ?? from];
  const goes = a && b && (a.zoom !== b.zoom || a.x !== b.x || a.y !== b.y);
  if (goes || durationMs < 700) return drawing;
  const [w, h] = frameOf(drawing);
  const start = a ?? { x: w / 2, y: h / 2, zoom: 1 };
  const main = whereThings(drawing, 0.5).findLast(({ face }) => face)?.face;
  const near = main ? { x: main.x + main.w / 2, y: main.y + main.h / 2 } : start;
  // Towards the face, but not so far that the rest of the scene gets lost.
  const toward = (from: number, goal: number) => from + (goal - from) * 0.5;
  const end = {
    x: toward(start.x, near.x),
    y: toward(start.y, near.y),
    zoom: Math.min(5, start.zoom * 1.07),
  };
  return { ...drawing, from: start, to: end };
}
