import {
  ball,
  box,
  foliage,
  type Glow,
  type Passing,
  type Piece,
  range,
  type SideOf,
  type Spot,
  type Surroundings,
  spire,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";
import { awning, hall, house, row } from "./houses.ts";

/**
 * One town, which several places look at. The square is around 0, 0. A road goes along its back at
 * z = ROAD, and the houses behind it look at the viewer.
 */
const [BACK, SIDE, FRONT, ROAD] = [-15.5, 13.5, 17, -10.4];

const CREAM = "#fff3dc";
const FLOWERS = "#ff6f91";
function backRow(night: boolean): Piece[] {
  const at = (x: number, pieces: Piece[]) =>
    pieces.map((p) => ({ ...p, at: [p.at[0] + x, p.at[1], p.at[2]] as Way }));
  return [
    ...at(
      -22.6,
      house({ wide: 6.4, floors: 1, wall: "#7fb4d8", roof: "#7a3f34", shutters: "#2f5f8f" }, night),
    ),
    ...at(
      -15.7,
      house(
        {
          wide: 7,
          floors: 2,
          wall: "#f4c65a",
          roof: "#a8452f",
          shutters: "#2f7f6f",
          flowers: FLOWERS,
          isPointed: true,
        },
        night,
      ),
    ),
    ...at(
      -8.4,
      house(
        {
          wide: 7.2,
          floors: 1,
          wall: "#fbe6c4",
          roof: "#a8452f",
          timber: true,
          flowers: "#ffd23d",
          shop: { name: "bakery", sign: "BAKERY", awning: ["#d8402c", "#fff7ea"] },
        },
        night,
      ),
    ),
    ...at(1.6, hall(night)),
    ...at(
      11.6,
      house(
        {
          wide: 7.2,
          floors: 2,
          wall: "#e8785a",
          roof: "#3a5f9c",
          flowers: "#fff2a8",
          isPointed: true,
          shop: { name: "books", sign: "BOOKS", awning: ["#1f6fb0", "#fff7ea"], door: "#1c4f80" },
        },
        night,
      ),
    ),
    ...at(
      18.8,
      house(
        {
          wide: 6.8,
          floors: 1,
          wall: "#8ccba8",
          roof: "#7a3f34",
          shutters: "#fff3dc",
          shop: { name: "toys", sign: "TOYS", awning: ["#e0a100", "#fff7ea"], door: "#b0432c" },
        },
        night,
      ),
    ),
  ];
}
export const sideRow = (night: boolean, isLeft: boolean): Piece[] =>
  row(
    isLeft
      ? [
          {
            wide: 7,
            pieces: house(
              {
                wide: 7,
                floors: 1,
                wall: "#f7a48f",
                roof: "#3a5f9c",
                shutters: "#fff3dc",
                flowers: "#ffd23d",
                isPointed: true,
                door: "#2b5a8c",
              },
              night,
            ),
          },
          {
            wide: 7.4,
            pieces: house(
              {
                wide: 7.4,
                floors: 2,
                wall: "#fff0cf",
                roof: "#a8452f",
                timber: true,
                shop: { name: "cafe", sign: "CAFE", awning: ["#2f8f6a", "#fff7ea"] },
              },
              night,
            ),
          },
          {
            wide: 6.6,
            pieces: house(
              {
                wide: 6.6,
                floors: 1,
                wall: "#6fb0c8",
                roof: "#7a3f34",
                shutters: "#f4c65a",
                flowers: FLOWERS,
              },
              night,
            ),
          },
        ]
      : [
          {
            wide: 6.8,
            pieces: house(
              {
                wide: 6.8,
                floors: 2,
                wall: "#f0c04a",
                roof: "#7a3f34",
                shutters: "#b0432c",
                flowers: "#ffffff",
              },
              night,
            ),
          },
          {
            wide: 7.4,
            pieces: house(
              {
                wide: 7.4,
                floors: 1,
                wall: "#c95f45",
                surface: "brick",
                roof: "#3a5f9c",
                isPointed: true,
                shop: { name: "flowers", sign: "FLOWERS", awning: ["#d95f8a", "#fff7ea"] },
              },
              night,
            ),
          },
          {
            wide: 6.8,
            pieces: house(
              {
                wide: 6.8,
                floors: 1,
                wall: "#a7d3b0",
                roof: "#a8452f",
                timber: true,
                flowers: FLOWERS,
                door: "#7a3b22",
              },
              night,
            ),
          },
        ],
  );
export function school(night: boolean): Piece[] {
  const brick = "#c8694c";
  const lit = night
    ? { colour: "#ffa64a", material: "glow" as const }
    : { colour: "#6fb0dc", material: "pane" as const };
  return [
    box([20, 8.2, 7], [0, 4.1, -3.5], brick, "brick"),
    box([20.4, 0.8, 7.4], [0, 0.4, -3.5], "#b9a988", "blocks"),
    ...[4.2, 8.3].map((y) => box([20.4, 0.34, 7.4], [0, y, -3.5], "#fff3dc")),
    box([20.8, 0.5, 7.8], [0, 8.7, -3.5], "#4a5f86", "shingles"),
    ...[2.3, 6.2].flatMap((y) =>
      [-8.2, -5.9, 5.9, 8.2].flatMap((x) => [
        box([1.8, 2.1, 0.16], [x, y, 0.05], "#fff3dc"),
        { ...box([1.5, 1.8, 0.12], [x, y, 0.12], CREAM), ...lit },
        box([0.09, 1.8, 0.1], [x, y, 0.2], "#fff3dc"),
        box([1.5, 0.09, 0.1], [x, y, 0.2], "#fff3dc"),
      ]),
    ),
    box([6.4, 10.4, 1.4], [0, 5.2, 0.2], brick, "brick"),
    spire([7.2, 2.8, 3], [0, 11.8, 0.2], "#4a5f86", "shingles"),
    ...[-1.1, 1.1].flatMap((x) => [
      box([1.9, 3.4, 0.2], [x, 1.9, 0.92], "#2b5a8c", "wood"),
      { ...box([1.2, 1.2, 0.1], [x, 2.5, 1.04], CREAM), ...lit },
    ]),
    box([5.2, 0.5, 2.6], [0, 4.1, 1.8], "#fff3dc"),
    ...[-2.3, 2.3].map((x) => tube([0.5, 3.9, 0.5], [x, 2, 2.8], "#fff3dc")),
    box([5.6, 1.3, 0.24], [0, 5.6, 0.96], "#1f4f7a", "wood"),
    words("SCHOOL", 4.6, [0, 5.6, 1.1], "#fff7e6", "school", undefined, 1.3),
    tube([1.9, 0.2, 1.9], [0, 8.2, 0.96], "#fff7e6", "plastic", [90, 0, 0]),
    box([0.12, 0.7, 0.06], [0, 8.5, 1.1], "#1d2a4a"),
    box([0.5, 0.1, 0.06], [0.22, 8.2, 1.1], "#1d2a4a"),
    ...range(3).map((i) =>
      box(
        [6 - i * 0.7, 0.24, 2.6 - i * 0.6],
        [0, 0.12 + i * 0.22, 2 - i * 0.3],
        "#d8cbb0",
        "blocks",
      ),
    ),
  ];
}

export function townTree(tone: string, high = 1): { pieces: Piece[]; half: number } {
  return {
    half: 1.4 * high,
    pieces: [
      tube([0.62, 3.4 * high, 0.62], [0, 1.7 * high, 0], "#7a4a2c", "wood"),
      foliage([3.4 * high, 2.7 * high, 3.4 * high], [0, 4.3 * high, 0], tone, "leaves"),
      foliage([2.4 * high, 2 * high, 2.4 * high], [0.9 * high, 5.5 * high, 0.3], tone, "leaves"),
      foliage(
        [2.2 * high, 1.9 * high, 2.2 * high],
        [-0.9 * high, 5.2 * high, -0.4],
        tone,
        "leaves",
      ),
      // A bed of stone around its foot.
      tube([2, 0.4, 2], [0, 0.2, 0], "#cbbfa6", "blocks"),
      tube([1.7, 0.42, 1.7], [0, 0.22, 0], "#5a3a22"),
    ],
  };
}
export const lampPost = (night: boolean): Piece[] => [
  tube([0.62, 0.5, 0.62], [0, 0.25, 0], "#20344a", "metal"),
  tube([0.17, 4.4, 0.17], [0, 2.4, 0], "#20344a", "metal"),
  box([0.14, 0.14, 0.14], [0, 3.4, 0], "#f0b429", "metal"),
  box([0.62, 0.1, 0.62], [0, 4.6, 0], "#20344a", "metal"),
  box([0.46, 0.66, 0.46], [0, 4.98, 0], night ? "#ffb347" : "#fff0c4", night ? "glow" : "glass"),
  spire([0.86, 0.5, 0.86], [0, 5.56, 0], "#20344a", "metal"),
];
export const lampLight = ([x, y, z]: Way): Glow => ({
  ...{ at: [x, y + 4.7, z], colour: "#ffb050", power: 20, reach: 13 },
});
export const fountain: Piece[] = [
  tube([5.4, 0.8, 5.4], [0, 0.4, 0], "#d9c9a4", "blocks"),
  tube([5.7, 0.2, 5.7], [0, 0.82, 0], "#fff0d0", "blocks"),
  tube([4.7, 0.1, 4.7], [0, 0.9, 0], "#2fa3dc", "pane"),
  tube([0.9, 2, 0.9], [0, 1.6, 0], "#d9c9a4", "blocks"),
  tube([2.7, 0.3, 2.7], [0, 2.4, 0], "#fff0d0", "blocks"),
  tube([2.3, 0.1, 2.3], [0, 2.54, 0], "#5fc4ee", "pane"),
  tube([0.4, 1, 0.4], [0, 2.9, 0], "#d9c9a4", "blocks"),
  ball([0.7, 0.7, 0.7], [0, 3.6, 0], "#f0b429", "metal"),
  // Water that falls over the edge.
  ...range(8).map((i) => {
    const a = (i * Math.PI) / 4;
    return box(
      [0.16, 1.5, 0.1],
      [Math.sin(a) * 1.36, 1.7, Math.cos(a) * 1.36],
      "#d8f3ff",
      "glass",
      [0, (a * 180) / Math.PI, 0],
    );
  }),
];
export const stall = (
  stripes: [string, string],
  goods: string[],
  sign: string,
  name: string,
): Piece[] => [
  box([3.8, 1.2, 1.3], [0, 0.6, 0], "#a8703c", "wood"),
  box([4.1, 0.14, 1.6], [0, 1.26, 0], "#e6c08a", "wood"),
  ...[-1.9, 1.9].flatMap((x) =>
    [-0.7, 0.8].map((z) => box([0.14, 3.6, 0.14], [x, 1.8, z], "#7a4a2a", "wood")),
  ),
  ...awning(4.4, stripes, [0, 3.7, -0.2]),
  ...awning(4.4, stripes, [0, 3.7, 0.2]).map(
    (p): Piece => ({
      ...p,
      at: [p.at[0], p.at[1], 0.1 - p.at[2]],
      turn: [-(p.turn?.[0] ?? 0), 0, 0],
    }),
  ),
  ...range(4).flatMap((i) => [
    box([0.84, 0.3, 1], [-1.45 + i * 0.96, 1.46, 0.1], "#8a5733", "wood"),
    ...range(6).map((k) =>
      ball(
        [0.3, 0.3, 0.3],
        [-1.7 + i * 0.96 + (k % 3) * 0.25, 1.68, -0.1 + Math.floor(k / 3) * 0.36],
        goods[i % goods.length]!,
      ),
    ),
  ]),
  box([2.6, 0.66, 0.1], [0, 0.66, 0.7], "#fff7e6"),
  words(sign, 2.3, [0, 0.66, 0.78], "#8a2f1c", name, undefined, 0.62),
];
export const seat: Piece[] = [
  ...[0.36, 0.62].map((z) => box([2.8, 0.12, 0.24], [0, 0.55, z - 0.4], "#b8743c", "wood")),
  box([2.8, 0.12, 0.24], [0, 0.55, -0.3], "#b8743c", "wood"),
  ...[1, 1.32].map((y) => box([2.8, 0.24, 0.1], [0, y, -0.48], "#b8743c", "wood")),
  ...[-1.1, 1.1].flatMap((x) => [
    box([0.14, 0.5, 0.8], [x, 0.25, -0.06], "#20344a", "metal"),
    box([0.12, 1.4, 0.12], [x, 0.75, -0.54], "#20344a", "metal"),
  ]),
];
export const planter = (tone: string): Piece[] => [
  box([1.7, 0.7, 1.7], [0, 0.35, 0], "#cbbfa6", "blocks"),
  foliage([1.7, 0.9, 1.7], [0, 0.95, 0], "#5aa845", "leaves"),
  ...range(9).map((i) =>
    ball(
      [0.26, 0.24, 0.26],
      [Math.sin(i * 2.4) * 0.62, 1.22 + (i % 3) * 0.1, Math.cos(i * 2.4) * 0.62],
      tone,
    ),
  ),
];

/** A line of small flags from one side to the other, that hangs through a little. */
export function bunting(from: Way, to: Way): Piece[] {
  const long = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const count = Math.round(long / 0.85);
  const turn = (-Math.atan2(to[2] - from[2], to[0] - from[0]) * 180) / Math.PI;
  return range(count).flatMap((i) => {
    const k = (i + 0.5) / count;
    const [x, z] = [from[0] + (to[0] - from[0]) * k, from[2] + (to[2] - from[2]) * k];
    const y = from[1] + (to[1] - from[1]) * k - Math.sin(k * Math.PI) * 1.6;
    const tone = ["#e0392c", "#ffc83d", "#1f7fd0", "#3fa85a", "#f27fa8"][i % 5]!;
    return [
      box([long / count + 0.04, 0.05, 0.05], [x, y + 0.3, z], "#fff7ea", "cloth", [0, turn, 0]),
      { ...spire([0.52, 0.62, 0.05], [x, y, z], tone, "cloth"), turn: [180, turn, 0] as Way },
    ];
  });
}

const LEAVES = ["#e2572b", "#f0a02c", "#c93a3a", "#f3cf4a"];
/** Leaves that have fallen, more under the trees than in the middle. */
export const fallen = (count: number, far: number): Piece[] =>
  range(count).map((i) => {
    const a = i * 2.39996;
    const r = 1.4 + (far - 1.4) * Math.sqrt((i + 0.5) / count);
    return box(
      [0.26, 0.02, 0.17],
      [Math.sin(a) * r, 0.03, Math.cos(a) * r],
      LEAVES[i % 4]!,
      "cloth",
      [(i * 37) % 14, (i * 73) % 360, (i * 29) % 12],
    );
  });

const ground: Piece[] = [
  // The road, its edges, and a way across.
  box([90, 0.04, 6], [0, 0.0, ROAD], "#59606c", "plaster"),
  ...[-1, 1].map((s) => box([90, 0.24, 0.4], [0, 0.08, ROAD + s * 3.1], "#d9d0bd", "blocks")),
  ...range(18).map((i) => box([1.5, 0.05, 0.16], [-34 + i * 4, 0.01, ROAD], "#fff3cf")),
  ...range(6).map((i) => box([0.62, 0.05, 5.2], [-1.1 + i * 1.05, 0.02, ROAD], "#fff7ea")),
  box([90, 0.2, 3.4], [0, 0.08, BACK + 1.8], "#e8dcc2", "paving"),
  // Rings of darker stone in the middle of the square.
  ...[
    [7.6, "#c98f5a"],
    [7.1, "#f1e2c6"],
    [3.4, "#c98f5a"],
    [3, "#f7ead0"],
  ].map(([size, tone], i) =>
    tube(
      [size as number, 0.03, size as number],
      [0, 0.005 + i * 0.006, 1],
      tone as string,
      "blocks",
    ),
  ),
];

const FLAGS: Piece[] = [
  ...bunting([-3, 5.2, -7], [7.8, 5.2, -7]),
  ...bunting([-SIDE, 7, -2], [-3, 5.2, -7]),
  ...bunting([7.8, 5.2, -7], [SIDE, 7, -2]),
  ...bunting([-SIDE, 7, 9], [SIDE, 7, 8]),
];

const CARS: Passing[] = [
  {
    prop: "car",
    colour: "#e0392c",
    from: [-30, 0, ROAD + 1.4],
    to: [30, 0, ROAD + 1.4],
    speed: 7,
    every: 9,
    after: 1,
  },
  {
    prop: "car",
    colour: "#2f8fd0",
    from: [30, 0, ROAD - 1.4],
    to: [-30, 0, ROAD - 1.4],
    speed: 6,
    every: 11,
    after: 4,
  },
];

/** Hills and trees behind a row of houses, where the streets leave the town. */
export const hills = (z: number): Piece[] =>
  range(7).flatMap((i) => [
    ball(
      [20, 9 + (i % 3) * 4, 12],
      [-42 + i * 14, 0.5, z - (i % 2) * 5],
      ["#5f9e4a", "#74ad52", "#4f8f4c"][i % 3]!,
      "grass",
    ),
    ball(
      [4.6, 4.4, 4.6],
      [-36 + i * 12.4, 3.4, z + 7],
      ["#e8782a", "#5a9a3e", "#f0a52c", "#c9502c"][i % 4]!,
      "grass",
    ),
    ball(
      [3.4, 3.4, 3.4],
      [-33 + i * 12.4, 2.6, z + 7.4],
      ["#4f9040", "#e59a2c", "#6aa544"][i % 3]!,
      "grass",
    ),
  ]);

/** The town as seen from a spot in it. */
export function town([x, z]: [number, number], night: boolean, isAutumn = true): Surroundings {
  const here = ([a, b, c]: Way): Way => [a - x, b, c - z];
  const moved = (pieces: Piece[]) => pieces.map((p) => ({ ...p, at: here(p.at) }));
  const sides: SideOf[] = [
    { pieces: [...backRow(night), ...hills(-18)], at: here([0, 0, BACK]), turn: 0 },
    { pieces: [...sideRow(night, true), ...hills(-20)], at: here([-SIDE, 0, 4.6]), turn: 90 },
    { pieces: [...sideRow(night, false), ...hills(-20)], at: here([SIDE, 0, 4.6]), turn: -90 },
    { pieces: [...school(night), ...hills(-20)], at: here([0, 0, FRONT]), turn: 180 },
  ];
  const tones = isAutumn
    ? ["#e8782a", "#f0a52c", "#d8502c", "#8fae3a"]
    : ["#4fa03c", "#5fb04a", "#3f9040", "#7fb84a"];
  const trees: [Way, number][] = [
    [[-9.4, 0, -5.4], 1.05],
    [[9.6, 0, -5.6], 1.15],
    [[-10, 0, 9.6], 1.1],
    [[10, 0, 10.4], 1],
  ];
  const loose = [
    ...trees.map(([at, high], i) => ({ ...townTree(tones[i % 4]!, high), at: here(at) })),
    { pieces: fountain, at: here([4.7, 0, -4.6]), half: 2.9 },
    {
      pieces: stall(
        ["#e0392c", "#fff7ea"],
        ["#e0392c", "#f0a02c", "#6fb03c", "#ffd23d"],
        "FRESH FRUIT",
        "fruit",
      ),
      at: here([-6.4, 0, -3.4]),
      turn: 24,
      half: 2.4,
    },
    {
      pieces: stall(
        ["#1f7fd0", "#fff7ea"],
        ["#c98a4a", "#e6b26a", "#a8662c", "#f0cf9a"],
        "HOT BREAD",
        "bread",
      ),
      at: here([-7.4, 0, 8.6]),
      turn: 150,
      half: 2.4,
    },
    { pieces: seat, at: here([8.6, 0, 1.4]), turn: -80, half: 1.6 },
    { pieces: seat, at: here([-9.6, 0, 2.4]), turn: 85, half: 1.6 },
    { pieces: seat, at: here([5.4, 0, 9.8]), turn: 200, half: 1.6 },
    ...[
      [-10.6, -2.2],
      [4.6, 7.2],
      [-11, 6.4],
      [11.2, -1.6],
    ].map(([a, b], i) => ({
      pieces: planter(["#ff6f91", "#ffd23d", "#ffffff", "#b06fe0"][i]!),
      at: here([a!, 0, b!]),
      half: 1,
    })),
  ];
  const posts: Way[] = [
    [-3, 0, -7],
    [7.8, 0, -7],
    [-5.8, 0, 5.6],
    [6.6, 0, 5],
  ];
  return {
    sides,
    loose: [...loose, ...posts.map((at) => ({ pieces: lampPost(night), at: here(at), half: 0.4 }))],
    floor: moved([...ground, ...FLAGS]),
    litter: isAutumn ? moved(fallen(150, 11)) : [],
    passing: CARS.map((c) => ({ ...c, from: here(c.from), to: here(c.to) })),
    lights: night ? posts.map((at) => lampLight(here(at))) : [],
    birds: night ? 0 : 7,
  };
}

const apron = { outfit: "apron", top: "#d8402c", trim: "#fff7ea" } as const;
const ON_SQUARE: Spot[] = [
  {
    at: [-6.9, -4.7],
    facing: 24,
    doing: "serve",
    wears: { ...apron, hat: "straw", hatColour: "#e6b84a" },
  },
  { at: [-4.9, -1.7], facing: 214, doing: "queue" },
  { at: [6.2, -1.3], facing: 205, doing: "watch", child: true },
  { at: [-5, -14.5], facing: 0, doing: "walk", to: [-13.5, -14.5] },
  { at: [1.2, -4.6], facing: -55, doing: "talk" },
  { at: [-1.9, -4.8], facing: 100, doing: "talk" },
  { at: [-0.6, -5.1], facing: -80, doing: "listen" },
  { at: [1.2, -6.3], facing: 90, doing: "walk", to: [-7.8, -6.3] },
  { at: [-4.2, 9.9], facing: 200, doing: "talk" },
  { at: [-2.6, 9.2], facing: 280, doing: "listen" },
  { at: [0.3, -3.8], facing: 125, doing: "listen" },
  { at: [-4.1, -0.4], facing: 214, doing: "queue", child: true },
  { at: [8.2, 1.9], facing: -80, doing: "sit", up: 0 },
  { at: [1.5, 12.8], facing: 0, doing: "walk", to: [-9, 12.4] },
  { at: [-3.6, -14.4], facing: 225, doing: "watch" },
  { at: [5.6, -14.5], facing: 90, doing: "walk", to: [17, -14.5] },
  {
    at: [3.4, 11.4],
    facing: 170,
    doing: "sweep",
    wears: { outfit: "apron", top: "#3f7f4a", trim: "#f0e6c8" },
    holds: "broom",
  },
  { at: [-9.2, 1.8], facing: 85, doing: "sit" },
  { at: [5.9, 9.1], facing: 200, doing: "read" },
  { at: [12, 3], facing: 180, doing: "walk", to: [11.8, 12] },
];

export const SQUARE: World = {
  about:
    "the square of a town by day: a town hall with a clock, shops, a market, a fountain, people, cars that pass. Words: bakery, books, toys, cafe, flowers, fruit, bread, school",
  place: { ground: "paving", groundColour: "#dfc49a", mood: "day", props: [] },
  crowd: 12,
  spots: ON_SQUARE,
  around: (isNight) => town([0, 0], isNight),
};
