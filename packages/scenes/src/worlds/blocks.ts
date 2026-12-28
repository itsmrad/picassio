import type { FilmInput, MATERIALS, Part, Person } from "../schema.ts";

/** What ready props and places are written with. All of it is data: `build.ts` draws it. */

export type Way = [number, number, number];
/** Surfaces that only ready things have. They are drawn in `paints.ts`. */
export const SURFACES = ["paving", "cobbles", "shingles", "blocks", "pane", "leaves"] as const;
export type Surface = (typeof MATERIALS)[number] | (typeof SURFACES)[number];
export interface Piece extends Omit<Part, "shape" | "material"> {
  /** gable: a wall with a point. roof: two slopes, with its ridge towards us. spire: four slopes. */
  shape: Part["shape"] | "gable" | "roof" | "spire" | "foliage" | "words";
  material: Surface;
  /** Of words, and the name by which a story changes them. */
  text?: string;
  name?: string;
}

const piece =
  (shape: Piece["shape"]) =>
  (size: Way, at: Way, colour: string, material: Surface = "plastic", turn?: Way): Piece => ({
    ...{ shape, size, at, colour, material },
    ...(turn && { turn }),
  });
export const box = piece("box");
export const tube = piece("cylinder");
export const cone = piece("cone");
export const ball = piece("sphere");
export const ring = piece("ring");
export const gable = piece("gable");
export const roof = piece("roof");
export const spire = piece("spire");
export const foliage = piece("foliage");
/** `wide` and `high` are how large the words may get. */
export const words = (
  text: string,
  wide: number,
  at: Way,
  colour: string,
  name?: string,
  turn?: Way,
  high = wide * 0.3,
): Piece => ({
  ...{ shape: "words", size: [wide, high, 0.02], at, colour, material: "plastic", text },
  ...(name && { name }),
  ...(turn && { turn }),
});
/** The same piece at several places. */
export const each = (places: Way[], make: (at: Way) => Piece) => places.map(make);
export const range = (count: number) => Array.from({ length: count }, (_, i) => i);
/** Things made at 0, 0, 0 and put somewhere else. */
export const moved = (pieces: Piece[], [x, y, z]: Way): Piece[] =>
  pieces.map((p) => ({ ...p, at: [p.at[0] + x, p.at[1] + y, p.at[2] + z] }));

/** What an extra does all the time. Nobody dances, and nobody looks into the lens. */
export const DOINGS = [
  ...(["wait", "queue", "talk", "listen", "watch", "sit", "read"] as const),
  ...(["write", "type", "eat", "serve", "sweep", "carry", "walk", "play", "march"] as const),
] as const;
export interface Spot {
  at: [number, number];
  /** Degrees. 0 looks at the viewer. */
  facing: number;
  doing: (typeof DOINGS)[number];
  /** The other end of the way of somebody who walks. */
  to?: [number, number];
  up?: number;
  /** Clothes that the work asks for. The rest is by chance. */
  wears?: Partial<Person>;
  holds?: string;
  child?: boolean;
}

/** Something that drives past, again and again. */
export interface Passing {
  prop: string;
  colour: string;
  from: Way;
  to: Way;
  /** Blocks a second, and seconds until the next time. */
  speed: number;
  every: number;
  after: number;
}
/** One side of what stands around, or what hangs on one wall of a room. It steps aside when the camera is behind it. */
export interface SideOf {
  pieces: Piece[];
  at: Way;
  /** Degrees around the upright: 0 for the side at the back, which looks at the viewer. */
  turn: number;
}

export type ReadyPlace = Omit<FilmInput["places"][string], "from">;
export interface Glow {
  at: Way;
  colour: string;
  power: number;
  reach: number;
  flame?: boolean;
}
export interface Surroundings {
  sides?: SideOf[];
  /** What lies on the ground or hangs high, and hides nobody. */
  floor?: Piece[];
  /** Small things on the ground, such as leaves and grass. They take no shadow. */
  litter?: Piece[];
  /** Single things, each of which steps aside by itself. */
  loose?: Loose[];
  lights?: Glow[];
  passing?: Passing[];
  birds?: number;
}
export interface Loose {
  pieces: Piece[];
  at: Way;
  turn?: number;
  /** Half its width: how near to it the lens may look past. */
  half: number;
}
export interface World {
  about: string;
  place: ReadyPlace;
  /** How many extras there are when nobody says. The first spots are the ones seen most. */
  crowd: number;
  spots: Spot[];
  around: (isNight: boolean) => Surroundings;
}

/**
 * Cuts something long into parts that stand next to each other, so that only the part before the
 * lens steps aside. `edges` are the places along x where one part ends and the next begins.
 */
export const inParts = (pieces: Piece[], edges: number[], [x, y, z]: Way): Loose[] =>
  edges.slice(1).map((end, i) => {
    const start = edges[i]!;
    const middle = (start + end) / 2;
    const own = pieces.flatMap((p): Piece[] => {
      const half = p.shape === "box" && !p.turn ? p.size[0] / 2 : 0;
      const [from, to] = [Math.max(start, p.at[0] - half), Math.min(end, p.at[0] + half)];
      const isHere = half ? to - from > 0.01 : p.at[0] >= start && p.at[0] < end;
      if (!isHere) return [];
      const at: Way = [(half ? (from + to) / 2 : p.at[0]) - middle, p.at[1], p.at[2]];
      return [{ ...p, at, size: half ? [to - from, p.size[1], p.size[2]] : p.size }];
    });
    return { pieces: own, at: [x + middle, y, z], half: 0.35 };
  });
