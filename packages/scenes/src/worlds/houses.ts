import {
  ball,
  box,
  each,
  gable,
  moved,
  type Piece,
  range,
  roof,
  type Surface,
  spire,
  tube,
  type Way,
  words,
} from "./blocks.ts";

/** Houses of a town. Each stands with its front at z = 0 and goes back from there. */

const [GROUND, FLOOR, DEEP] = [3.9, 3.1, 6];
const CREAM = "#fff3dc";
const TIMBER = "#6b3f22";
export interface House {
  wide: number;
  /** Above the ground floor. */
  floors: number;
  wall: string;
  surface?: Surface;
  roof: string;
  shutters?: string;
  /** Dark beams across the upper floors. */
  timber?: boolean;
  /** Its ridge comes towards us, so that the wall ends in a point. */
  isPointed?: boolean;
  shop?: { name: string; sign: string; awning: [string, string]; door?: string };
  door?: string;
  flowers?: string;
}

const lit = (night: boolean, i: number) => night && (i * 7) % 5 < 4;
/** A window with a frame, a sill, and what a town puts around it. `z` is the wall that it is in. */
function windowAt(
  [x, y, z]: Way,
  { shutters, flowers }: Pick<House, "shutters" | "flowers">,
  isLit: boolean,
  [w, h]: [number, number] = [1.15, 1.5],
): Piece[] {
  return [
    box([w + 0.26, h + 0.26, 0.16], [x, y, z + 0.04], CREAM),
    isLit
      ? box([w, h, 0.1], [x, y, z + 0.1], "#ff9f3a", "glow")
      : box([w, h, 0.1], [x, y, z + 0.1], "#5b9bc9", "pane"),
    box([0.09, h, 0.08], [x, y, z + 0.17], CREAM),
    box([w, 0.09, 0.08], [x, y + h * 0.12, z + 0.17], CREAM),
    box([w + 0.5, 0.16, 0.36], [x, y - h / 2 - 0.16, z + 0.14], CREAM),
    ...(shutters
      ? [-1, 1].flatMap((s) => [
          box([0.5, h + 0.16, 0.12], [x + s * (w / 2 + 0.42), y, z + 0.08], shutters),
          ...[-0.3, 0, 0.3].map((k) =>
            box([0.36, 0.1, 0.06], [x + s * (w / 2 + 0.42), y + k * h, z + 0.15], CREAM),
          ),
        ])
      : []),
    ...(flowers
      ? [
          box([w + 0.3, 0.3, 0.34], [x, y - h / 2 - 0.02, z + 0.36], "#8a5733", "wood"),
          ...range(5).map((i) =>
            ball(
              [0.34, 0.32, 0.34],
              [x - w / 2 + (i * w) / 4, y - h / 2 + 0.2 + (i % 2) * 0.07, z + 0.4],
              i % 2 ? "#4d9a3e" : flowers,
            ),
          ),
        ]
      : []),
  ];
}

function doorAt(x: number, colour: string, z = 0): Piece[] {
  return [
    box([1.9, 3.1, 0.2], [x, 1.55, z + 0.04], CREAM),
    box([1.5, 2.8, 0.14], [x, 1.42, z + 0.12], colour, "wood"),
    ...[0.8, 1.95].map((y) => box([1.0, 0.8, 0.06], [x, y, z + 0.2], colour)),
    ball([0.16, 0.16, 0.16], [x + 0.55, 1.4, z + 0.26], "#ffc83d", "metal"),
    box([2.2, 0.24, 0.9], [x, 0.12, z + 0.4], "#c9c2b4", "stone"),
  ];
}

/** Stripes that hang over a window, each a board of its own. */
export function awning(wide: number, [one, two]: [string, string], [x, y, z]: Way): Piece[] {
  const count = Math.round(wide / 0.55);
  const w = wide / count;
  return range(count).flatMap((i) => {
    const tone = i % 2 ? two : one;
    const at = x - wide / 2 + w * (i + 0.5);
    return [
      box([w, 0.1, 1.7], [at, y, z + 0.75], tone, "cloth", [24, 0, 0]),
      box([w, 0.34, 0.08], [at, y - 0.5, z + 1.52], tone, "cloth"),
    ];
  });
}

export function house(
  { wide: w, floors, wall, surface = "plaster", roof: tiles, isPointed, ...it }: House,
  night = false,
): Piece[] {
  const high = GROUND + floors * FLOOR;
  const count = w > 7 ? 3 : 2;
  const spots = range(count).map((i) => ((i + 0.5) / count - 0.5) * (w - 0.6));
  const middle = -DEEP / 2;
  const peak = isPointed ? w * 0.52 : 2.6;
  return [
    box([w, high, DEEP], [0, high / 2, middle], wall, surface),
    box([w + 0.14, 0.7, DEEP + 0.14], [0, 0.35, middle], "#a89f94", "blocks"),
    box([w + 0.2, 0.26, DEEP + 0.3], [0, GROUND, middle], it.timber ? TIMBER : CREAM, "wood"),
    ...(isPointed
      ? [
          gable([w, peak, DEEP], [0, high + peak / 2, middle], wall, surface),
          roof(
            [w + 1, peak + 0.56, DEEP + 1],
            [0, high + peak / 2 + 0.16, middle],
            tiles,
            "shingles",
          ),
          ...windowAt([0, high + peak * 0.34, 0], {}, lit(night, 3), [0.9, 1.1]),
        ]
      : [
          roof(
            [DEEP + 1.2, peak, w + 0.5],
            [0, high + peak / 2, middle],
            tiles,
            "shingles",
            [0, 90, 0],
          ),
          box([0.9, 2, 0.9], [w * 0.27, high + peak * 0.95, middle], "#b0563c", "brick"),
          box([1.1, 0.24, 1.1], [w * 0.27, high + peak * 0.95 + 1.05, middle], "#8d8378", "stone"),
        ]),
    ...range(floors).flatMap((f) =>
      spots.flatMap((x, i) =>
        windowAt([x, GROUND + f * FLOOR + 1.62, 0], it, lit(night, i + f * 3 + Math.round(w))),
      ),
    ),
    ...(it.timber
      ? [
          ...[-w / 2 + 0.16, w / 2 - 0.16].map((x) =>
            box([0.34, high - GROUND, 0.2], [x, (high + GROUND) / 2, 0.06], TIMBER, "wood"),
          ),
          box([w, 0.3, 0.2], [0, high - 0.1, 0.06], TIMBER, "wood"),
          ...range(floors).flatMap((f) =>
            [-1, 1].map((s) =>
              box(
                [0.24, 2.5, 0.12],
                [s * (w / 2 - 0.66), GROUND + f * FLOOR + 1.5, 0.05],
                TIMBER,
                "wood",
                [0, 0, s * 18],
              ),
            ),
          ),
        ]
      : []),
    ...(it.shop
      ? shopFront(w, it.shop, night)
      : [
          ...doorAt(count === 3 ? 0 : spots[0]!, it.door ?? "#2f6f5a"),
          ...spots
            .filter((_, i) => (count === 3 ? i !== 1 : i > 0))
            .flatMap((x) => windowAt([x, 1.95, 0], it, night)),
        ]),
  ];
}

function shopFront(
  w: number,
  { name, sign, awning: stripes, door }: NonNullable<House["shop"]>,
  night: boolean,
) {
  const glass = w - 3.5;
  const x = -w / 2 + 0.55 + glass / 2;
  const tone = stripes[0];
  return [
    box([w - 0.3, 3.5, 0.16], [0, 1.85, 0.04], tone, "wood"),
    box(
      [glass, 2.1, 0.12],
      [x, 1.85, 0.12],
      night ? "#ffa64a" : "#8cc3e4",
      night ? "glow" : "pane",
    ),
    ...range(Math.max(1, Math.round(glass / 1.3)) + 1).map((i, _, all) =>
      box([0.1, 2.1, 0.1], [x - glass / 2 + (i * glass) / (all.length - 1), 1.85, 0.2], CREAM),
    ),
    box([glass + 0.3, 0.2, 0.5], [x, 0.74, 0.26], CREAM),
    // What is for sale, behind the glass.
    ...range(Math.round(glass / 0.62)).map((i) =>
      box(
        [0.42, 0.34 + (i % 3) * 0.16, 0.2],
        [x - glass / 2 + 0.4 + i * 0.62, 1.02 + (i % 3) * 0.08, 0.24],
        ["#d94f36", "#ffc83d", "#3f8f5a", "#7a4fb0", "#f2a0b4"][i % 5]!,
      ),
    ),
    ...doorAt(w / 2 - 1.45, door ?? "#7a3b22", 0.08),
    ...awning(glass + 0.5, stripes, [x, 3.55, 0.1]),
    box([w - 0.5, 0.95, 0.2], [0, 4.35, 0.16], tone, "wood"),
    box([w - 0.7, 0.76, 0.1], [0, 4.35, 0.25], "#fff7e6"),
    words(sign, Math.min(w - 1, 5), [0, 4.35, 0.32], "#3a2114", name, undefined, 0.95),
  ];
}

/** The largest house of a town, of pale stone, with a tower and a clock on each side of it. */
export function hall(night = false): Piece[] {
  const [stone, slate, gold] = ["#f1e2c4", "#33589c", "#f0b429"];
  const arch = (x: number, y: number, h: number) => [
    box([1.5, h, 0.2], [x, y, 0.05], "#d9c49a", "blocks"),
    tube([1.5, 0.2, 1.5], [x, y + h / 2, 0.05], "#d9c49a", "blocks", [90, 0, 0]),
    box([1.1, h, 0.2], [x, y, 0.12], night ? "#ffa64a" : "#4f8fc4", night ? "glow" : "pane"),
    tube(
      [1.1, 0.2, 1.1],
      [x, y + h / 2, 0.12],
      night ? "#ffa64a" : "#4f8fc4",
      night ? "glow" : "pane",
      [90, 0, 0],
    ),
    box([0.08, h + 0.5, 0.1], [x, y + 0.2, 0.24], "#fff7e6"),
  ];
  return [
    box([12, 8.4, 7], [0, 4.2, -3.5], stone, "blocks"),
    box([12.4, 0.9, 7.4], [0, 0.45, -3.5], "#b9a988", "blocks"),
    ...[4.3, 8.4].map((y) => box([12.5, 0.34, 7.5], [0, y, -3.5], "#fff2d8")),
    roof([8.4, 3.4, 12.8], [0, 10.2, -3.5], slate, "shingles", [0, 90, 0]),
    ...[-4.6, -2.4, 2.4, 4.6].flatMap((x) => [...arch(x, 2.2, 1.7), ...arch(x, 6.1, 1.5)]),
    ...[-5.8, 5.8].map((x) => box([0.6, 8.4, 0.5], [x, 4.2, 0.05], "#fff2d8", "blocks")),
    // The tower.
    box([3.7, 15, 3.7], [0, 7.5, -1.2], stone, "blocks"),
    ...[4.3, 8.6, 14.9].map((y) => box([4.2, 0.4, 4.2], [0, y, -1.2], "#fff2d8")),
    ...each(
      [
        [-1.7, 7.4, 0.6],
        [1.7, 7.4, 0.6],
      ],
      (at) => box([0.5, 15, 0.4], at, "#fff2d8", "blocks"),
    ),
    ...[0, 90, 180, 270].flatMap((turn) => clock(turn, [0, 12, -1.2], 1.85, gold)),
    spire([4.8, 5.4, 4.8], [0, 17.7, -1.2], slate, "shingles"),
    ...[-1.9, 1.9].flatMap((x) => [
      tube([0.7, 1.5, 0.7], [x, 15.7, 0.6], stone, "blocks"),
      spire([0.95, 1.3, 0.95], [x, 17.1, 0.6], slate, "shingles"),
    ]),
    ball([0.6, 0.6, 0.6], [0, 20.5, -1.2], gold, "metal"),
    box([0.09, 2, 0.09], [0, 21.4, -1.2], gold, "metal"),
    box([1.2, 0.7, 0.05], [0.62, 21.9, -1.2], "#d8402c", "cloth"),
    // The great door.
    box([2.9, 3.7, 0.3], [0, 1.85, 0.72], "#c9a86a", "blocks"),
    tube([2.9, 0.3, 2.9], [0, 3.7, 0.72], "#c9a86a", "blocks", [90, 0, 0]),
    box([2.2, 3.6, 0.3], [0, 1.8, 0.84], "#7a3b1c", "wood"),
    tube([2.2, 0.3, 2.2], [0, 3.6, 0.84], "#7a3b1c", "wood", [90, 0, 0]),
    box([0.09, 4.6, 0.1], [0, 2.3, 1.02], "#3a1c0c"),
    ...[-0.35, 0.35].map((x) => ring2(x)),
    ...range(4).map((i) =>
      box(
        [5.4 - i * 0.6, 0.24, 2.6 - i * 0.5],
        [0, 0.12 + i * 0.22, 1.5 - i * 0.2],
        "#e0d3b6",
        "blocks",
      ),
    ),
    // Two long flags.
    ...[-3.5, 3.5].flatMap((x) => [
      box([1.15, 4.2, 0.08], [x, 5.4, 0.5], "#1f4fa8", "cloth"),
      box([1.15, 0.24, 0.1], [x, 3.4, 0.5], gold, "cloth"),
      tube([0.7, 0.06, 0.7], [x, 6, 0.56], gold, "metal", [90, 0, 0]),
      box([1.6, 0.12, 0.12], [x, 7.6, 0.45], gold, "metal"),
    ]),
  ];
}
const ring2 = (x: number): Piece => ball([0.2, 0.2, 0.2], [x, 1.8, 1.04], "#ffc83d", "metal");

/** A round clock on one side of a tower. `far` is how far it stands from the middle. */
function clock(turn: number, [x, y, z]: Way, far: number, gold: string): Piece[] {
  const a = (turn * Math.PI) / 180;
  const at = (across: number, up: number, out: number): Way => [
    x + Math.cos(a) * across + Math.sin(a) * (far + out),
    y + up,
    z - Math.sin(a) * across + Math.cos(a) * (far + out),
  ];
  const flat = (size: number, deep: number, out: number, colour: string, surface?: Surface) =>
    tube([size, deep, size], at(0, 0, out), colour, surface, [90, 0, turn ? -turn : 0]);
  // A tube lies on its side only towards z, so the ones at the sides are turned the other way.
  const round = (size: number, out: number, colour: string, surface?: Surface) =>
    turn % 180
      ? tube([size, 0.16, size], at(0, 0, out), colour, surface, [0, 0, 90])
      : flat(size, 0.16, out, colour, surface);
  const hand = (long: number, degrees: number, w: number): Piece => {
    const k = (degrees * Math.PI) / 180;
    return box(
      [w, long, 0.06],
      at((Math.sin(k) * long) / 2, (Math.cos(k) * long) / 2, 0.24),
      "#1d2a4a",
      "plastic",
      [0, turn, -degrees],
    );
  };
  return [
    round(3.1, 0.02, gold, "metal"),
    round(2.65, 0.1, "#fdf6e0"),
    ...range(12).map((i) => {
      const k = (i * Math.PI) / 6;
      return box(
        [0.1, i % 3 ? 0.2 : 0.36, 0.06],
        at(Math.sin(k) * 1.05, Math.cos(k) * 1.05, 0.2),
        "#1d2a4a",
        "plastic",
        [0, turn, -i * 30],
      );
    }),
    hand(0.72, 305, 0.16),
    hand(1.02, 60, 0.11),
  ];
}

/** Houses next to each other, each `gap` from the last. The row is centred. */
export function row(houses: { wide: number; pieces: Piece[] }[], gap = 0.1): Piece[] {
  const all = houses.reduce((sum, h) => sum + h.wide + gap, -gap);
  let x = -all / 2;
  return houses.flatMap(({ wide, pieces }) => {
    const here = moved(pieces, [x + wide / 2, 0, 0]);
    x += wide + gap;
    return here;
  });
}
