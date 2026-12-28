import {
  ball,
  box,
  type Piece,
  range,
  type Spot,
  type Surroundings,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";
import { boards, lookOut, poster } from "./school.ts";

const [WIDE, DEEP] = [12, 12];
const [CREAM, WOOD, DARK] = ["#fff3dc", "#c98a4c", "#7a4326"];

const loaf = ([x, y, z]: Way, tone = "#d9964a"): Piece[] => [
  ball([0.62, 0.36, 0.36], [x, y + 0.14, z], tone),
  ...[-0.14, 0, 0.14].map((k) =>
    box([0.05, 0.03, 0.26], [x + k, y + 0.31, z], "#f7d9a0", "plastic", [0, 24, 0]),
  ),
];
const bun = ([x, y, z]: Way, tone = "#e2a75a"): Piece[] => [
  ball([0.36, 0.28, 0.36], [x, y + 0.1, z], tone),
];
const cake = ([x, y, z]: Way, icing: string): Piece[] => [
  tube([0.62, 0.3, 0.62], [x, y + 0.15, z], "#b8743c"),
  tube([0.65, 0.12, 0.65], [x, y + 0.33, z], icing),
  ball([0.14, 0.14, 0.14], [x, y + 0.46, z], "#e0392c"),
];
/** Baked things next to each other, all different. */
const goods = (count: number, step: number, [x, y, z]: Way, start = 0): Piece[] =>
  range(count).flatMap((i) => {
    const at: Way = [x + i * step, y, z];
    const kind = (i + start) % 4;
    if (kind === 0) return loaf(at);
    if (kind === 1) return cake(at, ["#ff9fb8", "#fff3dc", "#8fd6c8"][i % 3]!);
    if (kind === 2) return loaf(at, "#c47a34");
    return bun(at);
  });

const counter: Piece[] = [
  box([7.4, 1.16, 1.2], [0, 0.58, 0], "#2f8f8a", "wood"),
  ...range(8).map((i) => box([0.1, 1.1, 0.08], [-3.55 + i * 1.014, 0.58, 0.62], CREAM)),
  box([7.7, 0.14, 1.5], [0, 1.22, 0], WOOD, "wood"),
  // The glass with cakes behind it.
  box([4.4, 0.06, 1], [-1.3, 1.34, 0.06], CREAM),
  ...goods(6, 0.74, [-3.1, 1.36, 0.2], 1),
  box([4.5, 0.08, 1.06], [-1.3, 2.02, 0.04], CREAM),
  ...[-3.5, 0.9].map((x) => box([0.08, 0.72, 1.06], [x, 1.66, 0.04], CREAM)),
  box([4.4, 0.66, 0.04], [-1.3, 1.68, 0.56], "#d8f0ff", "glass"),
  // The till, and a basket.
  box([0.9, 0.56, 0.7], [2, 1.56, 0], "#d8573c", "metal"),
  box([0.8, 0.4, 0.1], [2, 1.94, -0.1], "#f0b429", "metal", [-20, 0, 0]),
  tube([0.8, 0.34, 0.8], [3.1, 1.46, 0.1], "#b8803c", "wood"),
  ...range(5).flatMap((i) =>
    bun([3.1 + Math.sin(i * 1.26) * 0.2, 1.6, 0.1 + Math.cos(i * 1.26) * 0.2]),
  ),
];
const table: Piece[] = [
  tube([1.7, 0.12, 1.7], [0, 1.08, 0], CREAM),
  tube([0.18, 1, 0.18], [0, 0.55, 0], DARK, "metal"),
  tube([0.9, 0.08, 0.9], [0, 0.05, 0], DARK, "metal"),
  ...cake([0.3, 1.14, 0.1], "#ff9fb8"),
  tube([0.26, 0.3, 0.26], [-0.4, 1.3, 0.2], "#5fb0dc"),
];
const chair = (tone: string): Piece[] => [
  tube([0.9, 0.12, 0.9], [0, 0.46, 0], tone),
  ...[-0.28, 0.28].flatMap((x) =>
    [-0.28, 0.28].map((z) => box([0.08, 0.44, 0.08], [x, 0.22, z], DARK, "wood")),
  ),
  box([0.86, 0.66, 0.1], [0, 1.02, -0.4], tone, "wood"),
];

function room(isNight: boolean): Surroundings {
  const tables: [Way, number][] = [
    [[-4.4, 0, 2.4], 0],
    [[4.6, 0, 3.4], 0],
    [[-2.6, 0, 6.8], 0],
  ];
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          box([WIDE, 2.6, 0.06], [0, 1.3, 0.02], "#fff7ea", "tiles"),
          box([WIDE, 0.16, 0.2], [0, 2.62, 0.08], WOOD, "wood"),
          // Shelves full of bread.
          ...[2.1, 3.05].flatMap((y, k) => [
            box([6.2, 0.12, 0.62], [0.9, y, 0.34], WOOD, "wood"),
            ...goods(8, 0.76, [-1.8, y + 0.06, 0.36], k * 2),
          ]),
          // What there is today.
          box([4.6, 1.16, 0.12], [0.9, 4.5, 0.08], DARK, "wood"),
          box([4.4, 0.96, 0.12], [0.9, 4.5, 0.12], "#23443a", "plaster"),
          words("FRESH BREAD", 3.6, [0.9, 4.5, 0.2], "#fff3dc", "menu"),
          // The oven.
          box([2.7, 3.7, 1.2], [-4.4, 1.85, 0.5], "#b4553a", "brick"),
          box([2.9, 0.24, 1.4], [-4.4, 3.7, 0.5], CREAM),
          box([1.4, 1.8, 0.9], [-4.4, 4.7, 0.3], "#b4553a", "brick"),
          tube([1.7, 0.1, 1.7], [-4.4, 2, 1.12], CREAM, "blocks", [90, 0, 0]),
          box([1.7, 1, 0.1], [-4.4, 1.5, 1.12], CREAM, "blocks"),
          tube([1.3, 0.1, 1.3], [-4.4, 1.96, 1.18], "#ff7a1f", "glow", [90, 0, 0]),
          box([1.3, 0.9, 0.1], [-4.4, 1.52, 1.18], "#ff7a1f", "glow"),
          ...loaf([-4.6, 1.1, 1.3]),
          ...loaf([-4.1, 1.1, 1.24], "#c47a34"),
        ],
      },
      {
        ...{ at: [-WIDE / 2 + 0.04, 0, 0], turn: 90 },
        pieces: [
          ...boards(26, 1.4, "#e8a0a8", CREAM),
          ...lookOut([-2.8, 3.1], [2.6, 2.1], isNight, "#d8573c"),
          ...lookOut([-6.8, 3.1], [2.6, 2.1], isNight, "#d8573c"),
        ],
      },
      {
        ...{ at: [WIDE / 2 - 0.04, 0, 0], turn: -90 },
        pieces: [
          ...boards(26, 1.4, "#e8a0a8", CREAM),
          ...poster("YUM!", "poster", [0.4, 3.3], [1.7, 1.9], ["#fff7e6", "#d8573c"]),
          ...lookOut([6.2, 3.1], [2.6, 2.1], isNight, "#d8573c"),
        ],
      },
      {
        ...{ at: [0, 0, DEEP - 3.04], turn: 180 },
        pieces: [
          ...boards(WIDE, 1.1, "#e8a0a8", CREAM),
          ...lookOut([-2.8, 2.8], [4.2, 2.7], isNight),
          ...lookOut([3.4, 2.8], [3.2, 2.7], isNight),
          box([4.6, 0.8, 0.1], [0, 4.86, 0.06], "#d8573c", "wood"),
          words("BAKERY", 3.2, [0, 4.86, 0.14], CREAM, "sign"),
        ],
      },
    ],
    loose: [
      ...tables.map(([at]) => ({ pieces: table, at, half: 1 })),
      ...(
        [
          [-5.6, 2.4, 90],
          [-3.2, 2.4, -90],
          [5.6, 4.1, -120],
          [-3.8, 6.8, 90],
          [-1.4, 6.8, -90],
        ] as const
      ).map(([x, z, turn], i) => ({
        ...{ pieces: chair(["#d8573c", "#2f8f8a"][i % 2]!), at: [x, 0, z] as Way, turn, half: 0.6 },
      })),
    ],
    floor: [
      // It stands behind everybody, and nobody is ever behind it but the baker.
      ...counter.map((p): Piece => ({ ...p, at: [p.at[0] + 0.9, p.at[1], p.at[2] - 0.9] })),
      // Lamps over it.
      ...[-1.4, 0.9, 3.2].flatMap((x) => [
        box([0.05, 1.1, 0.05], [x, 4.7, -0.7], DARK, "metal"),
        tube([0.8, 0.3, 0.8], [x, 4.1, -0.7], "#f0b429", "metal"),
        ball([0.4, 0.34, 0.4], [x, 3.92, -0.7], "#ffd890", "glow"),
      ]),
    ],
    lights: [
      { at: [0.9, 3.6, -0.4], colour: "#ffc070", power: 9, reach: 9 },
      { at: [-4.4, 1.6, -0.8], colour: "#ff8a3a", power: 9, reach: 8, flame: true },
    ],
  };
}

const PEOPLE: Spot[] = [
  {
    ...{ at: [1.9, -1.95], facing: 0, doing: "serve" },
    wears: {
      outfit: "apron",
      top: "#ffffff",
      trim: "#f3ead6",
      hat: "beanie",
      hatColour: "#ffffff",
    },
  },
  { at: [4.2, 0.6], facing: 200, doing: "queue" },
  { at: [-5.5, 2.4], facing: 90, doing: "eat" },
  { at: [-3.2, 2.4], facing: -90, doing: "eat", child: true },
  { at: [4.9, 1.9], facing: 200, doing: "queue", child: true },
  {
    ...{ at: [-2.6, -1.95], facing: -70, doing: "carry", holds: "bowl" },
    wears: { outfit: "apron", top: "#d8573c", trim: "#fff3dc" },
  },
  { at: [5.6, 4.1], facing: -120, doing: "eat" },
  { at: [-3.8, 6.8], facing: 90, doing: "eat" },
  { at: [-1.4, 6.8], facing: -90, doing: "talk" },
];
export const BAKERY: World = {
  about:
    "a warm bakery: bread on shelves, cakes on the counter, an oven, a baker at work, guests at tables. Id: door. Words: menu, sign, poster",
  place: {
    ...{ inside: true, ground: "tiles", groundColour: "#f3cfa0", room: [WIDE, 5.6, DEEP] },
    ...{ wall: "plaster", wallColour: "#ffd9a0", mood: "warm" },
    props: [{ prop: "door", id: "door", at: [5.8, 0, -0.8], turn: -90, colour: "#2f8f8a" }],
  },
  crowd: 8,
  spots: PEOPLE,
  around: room,
};
