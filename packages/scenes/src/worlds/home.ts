import {
  ball,
  box,
  foliage,
  type Piece,
  range,
  type Spot,
  type Surroundings,
  spire,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";
import { boards, books, lookOut, poster } from "./school.ts";

const [CREAM, WOOD, DARK, TEAL] = ["#fff3dc", "#c98a4c", "#6b3f22", "#2f8f8a"];

/** Cupboards next to each other, with doors and knobs. `y` is where they begin. */
function cupboards(count: number, wide: number, high: number, [x, y, z]: Way, tone: string) {
  return range(count).flatMap((i): Piece[] => {
    const at = x + (i - (count - 1) / 2) * wide;
    return [
      box([wide - 0.02, high, 0.9], [at, y + high / 2, z], tone, "wood"),
      box([wide - 0.22, high - 0.24, 0.08], [at, y + high / 2, z + 0.46], tone),
      ball(
        [0.13, 0.13, 0.13],
        [at + (i % 2 ? -1 : 1) * (wide / 2 - 0.26), y + high * 0.66, z + 0.54],
        "#f0b429",
        "metal",
      ),
    ];
  });
}
const pan = (x: number, long: number): Piece[] => [
  box([0.06, long, 0.05], [x, 3.62 - long / 2, 0.36], DARK, "metal"),
  tube([0.62, 0.1, 0.62], [x, 3.4 - long, 0.36], "#c8693c", "metal", [90, 0, 0]),
];

function kitchen(isNight: boolean): Surroundings {
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          box([10, 1.2, 0.05], [0, 2, 0.02], "#fff7ea", "tiles"),
          ...cupboards(5, 1.3, 1.16, [1.35, 0.1, 0.5], TEAL),
          box([6.8, 0.14, 1.1], [1.35, 1.34, 0.55], CREAM),
          // The stove, with a pot that steams.
          box([1.34, 1.24, 1], [-1.35, 0.7, 0.52], "#e8ecef", "metal"),
          box([0.96, 0.56, 0.06], [-1.35, 0.62, 1.04], "#2a2f3a", "glass"),
          box([0.96, 0.56, 0.04], [-1.35, 0.62, 1.03], "#ff8a3a", "glow"),
          ...range(4).map((i) =>
            ball([0.12, 0.12, 0.1], [-1.77 + i * 0.28, 1.12, 1.05], "#d8402c"),
          ),
          tube([0.74, 0.5, 0.74], [-1.5, 1.62, 0.55], "#d8402c", "metal"),
          tube([0.78, 0.08, 0.78], [-1.5, 1.9, 0.55], "#e8ecef", "metal"),
          ball([0.14, 0.14, 0.14], [-1.5, 1.98, 0.55], DARK),
          { ...spire([1.7, 0.9, 1], [-1.35, 3.6, 0.5], "#e8ecef", "metal") },
          // What hangs and stands above it.
          ...cupboards(2, 1.4, 1.35, [3.5, 2.7, 0.34], TEAL),
          box([1.9, 0.08, 0.1], [0.05, 3.62, 0.36], "#8a5733", "wood"),
          ...pan(-0.45, 0.5),
          ...pan(0.1, 0.7),
          ...pan(0.6, 0.45),
          ...lookOut([1.9, 3.1], [1.3, 1.5], isNight),
          tube([0.42, 0.4, 0.42], [2.5, 1.6, 0.4], "#d8693c"),
          foliage([0.8, 0.7, 0.8], [2.5, 2.06, 0.4], "#4fa03c", "leaves"),
          ...range(4).map((i) =>
            tube(
              [0.32, 0.44 + (i % 2) * 0.14, 0.32],
              [3.2 + i * 0.4, 1.66, 0.3],
              ["#d8402c", "#f0b02c", CREAM, TEAL][i]!,
            ),
          ),
          tube([0.9, 0.06, 0.9], [0.55, 1.42, 0.66], "#8a5733", "wood"),
          ...range(4).map((i) =>
            ball(
              [0.3, 0.3, 0.3],
              [0.4 + (i % 2) * 0.28, 1.58, 0.54 + Math.floor(i / 2) * 0.26],
              ["#e0392c", "#f0a02c", "#7fbf3a", "#e0392c"][i]!,
            ),
          ),
        ],
      },
      {
        ...{ at: [-4.96, 0, 0], turn: 90 },
        pieces: [
          ...boards(24, 1.3, "#f7e3b8", CREAM),
          ...lookOut([-2.4, 3], [2.2, 1.9], isNight, "#d8402c"),
          ...lookOut([-6.6, 3], [2.2, 1.9], isNight, "#d8402c"),
        ],
      },
      {
        ...{ at: [4.96, 0, 0], turn: -90 },
        pieces: [
          ...boards(24, 1.3, "#f7e3b8", CREAM),
          ...poster("EAT UP", "poster", [4.6, 3.3], [1.9, 1.3], ["#fff7e6", "#d8402c"]),
          // A dresser full of plates.
          box([2.6, 1.3, 0.7], [1.6, 0.65, 0.4], WOOD, "wood"),
          ...[1.36, 2.3, 3.24].map((y) => box([2.6, 0.1, 0.46], [1.6, y, 0.28], WOOD, "wood")),
          ...[0.4, 2.8].map((x) => box([0.1, 2.1, 0.46], [x, 2.3, 0.28], WOOD, "wood")),
          ...range(8).map((i) =>
            tube(
              [0.52, 0.06, 0.52],
              [0.72 + (i % 4) * 0.58, i < 4 ? 1.7 : 2.64, 0.24],
              ["#5fb0dc", CREAM, "#f0b02c", "#e8785a"][i % 4]!,
              "plastic",
              [80, 0, 0],
            ),
          ),
        ],
      },
      {
        ...{ at: [0, 0, 6.96], turn: 180 },
        pieces: [
          ...boards(10, 1.3, "#f7e3b8", CREAM),
          ...lookOut([-2.6, 3], [2.2, 1.9], isNight, "#d8402c"),
          box([1.9, 3.5, 0.16], [2.6, 1.75, 0.06], "#d8693c", "wood"),
          box([2.3, 3.8, 0.1], [2.6, 1.85, 0.02], CREAM),
          ball([0.18, 0.18, 0.18], [1.9, 1.6, 0.2], "#f0b429", "metal"),
        ],
      },
    ],
    floor: [
      box([0.05, 1.2, 0.05], [0, 4.6, 0.75], DARK, "metal"),
      tube([1.2, 0.34, 1.2], [0, 3.9, 0.75], "#d8402c", "metal"),
      ball([0.5, 0.4, 0.5], [0, 3.7, 0.75], "#ffe0a0", "glow"),
    ],
    lights: [{ at: [0, 3.4, 0.9], colour: "#ffd08a", power: 5, reach: 9 }],
  };
}
const AT_HOME: Spot[] = [
  {
    ...{ at: [-1.35, -1.1], facing: 170, doing: "serve" },
    wears: { outfit: "apron", top: "#f0b02c", trim: CREAM },
  },
  { at: [3.6, 1.8], facing: -80, doing: "read", child: true },
];
export const KITCHEN: World = {
  about:
    "a bright kitchen: stove, cupboards, a table with stools at [-1.7,0.75] and [1.7,0.75]. Ids: fridge, table. Word: poster",
  place: {
    ...{ inside: true, ground: "tiles", groundColour: "#e6dcc8", room: [10, 5.2, 10] },
    ...{ wall: "plaster", wallColour: "#f5c25a", mood: "warm" },
    props: [
      { prop: "fridge", id: "fridge", at: [-3.7, 0, -2.25] },
      { prop: "table", id: "table", at: [0, 0, 0.75] },
      { prop: "stool", at: [-1.7, 0, 0.75] },
      { prop: "stool", at: [1.7, 0, 0.75] },
      { prop: "cup", at: [0.4, 1.1, 0.8] },
      { prop: "bowl", at: [-0.5, 1.1, 0.9] },
    ],
  },
  crowd: 0,
  spots: AT_HOME.slice(0, 1),
  around: kitchen,
};

function bedroom(isNight: boolean): Surroundings {
  const stars = (count: number, wide: number, high: number, by: number): Piece[] =>
    range(count).map((i) =>
      ball(
        [0.12 + (i % 3) * 0.05, 0.12 + (i % 3) * 0.05, 0.04],
        [((i * 0.618) % 1) * wide - wide / 2 + by, 2.4 + ((i * 0.37) % 1) * high, 0.05],
        "#ffe9a8",
        isNight ? "glow" : "plastic",
      ),
    );
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...boards(9.4, 1.4, "#5f7fc0", "#e8ecff"),
          ...stars(18, 9, 2.2, 0),
          ...lookOut([0.3, 3], [2, 1.9], isNight, "#f0b02c"),
          ...(isNight ? [ball([0.6, 0.6, 0.05], [0.72, 3.4, 0.16], "#fff3c8", "glow")] : []),
          ...poster("ROAR", "poster", [-2.5, 3.6], [1.5, 1.2], ["#ffe9a8", "#4f9a3f"]),
          // Lights on a string.
          ...range(15).map((i) =>
            ball(
              [0.15, 0.18, 0.15],
              [-4.4 + i * 0.63, 4.66 - Math.sin((i % 5) * 0.785) * 0.3, 0.16],
              ["#ffb347", "#ff7f9a", "#7fd6ff"][i % 3]!,
              "glow",
            ),
          ),
        ],
      },
      {
        ...{ at: [-4.66, 0, 0], turn: 90 },
        pieces: [
          ...boards(24, 1.4, "#5f7fc0", "#e8ecff"),
          ...stars(20, 9, 2, -3),
          box([3, 0.14, 0.6], [-3.2, 2.7, 0.32], CREAM),
          ...books(6, [-4.5, 2.76, 0.32], 2),
          ball([0.5, 0.5, 0.5], [-2.9, 3.02, 0.34], "#d8693c"),
          ball([0.34, 0.34, 0.34], [-2.9, 3.38, 0.34], "#d8693c"),
          box([0.5, 0.5, 0.4], [-2.1, 3.02, 0.34], "#4fa8dc"),
        ],
      },
      {
        ...{ at: [4.66, 0, 0], turn: -90 },
        pieces: [
          ...boards(24, 1.4, "#5f7fc0", "#e8ecff"),
          ...stars(20, 9, 2, 3),
          // A desk with drawings over it.
          box([2.8, 0.14, 1.1], [3.6, 1.2, 0.6], CREAM),
          ...[2.4, 4.8].map((x) => box([0.2, 1.1, 0.9], [x, 0.6, 0.56], "#f0b02c")),
          ...range(3).flatMap((i) => [
            box(
              [0.8, 0.6, 0.03],
              [2.7 + i * 0.95, 2.6 + (i % 2) * 0.24, 0.05],
              "#fffaf0",
              "plastic",
              [0, 0, i * 4 - 4],
            ),
            ball(
              [0.32, 0.32, 0.03],
              [2.7 + i * 0.95, 2.62 + (i % 2) * 0.24, 0.08],
              ["#e0392c", "#4fa8dc", "#f0b02c"][i]!,
            ),
          ]),
          ...range(4).map((i) =>
            box(
              [0.08, 0.4, 0.08],
              [4.4 + i * 0.1, 1.5, 0.5],
              ["#e0392c", "#2f7fd0", "#4f9a3f", "#f0b02c"][i]!,
              "plastic",
              [0, 0, i * 6 - 9],
            ),
          ),
        ],
      },
      {
        ...{ at: [0, 0, 6.96], turn: 180 },
        pieces: [
          ...boards(9.4, 1.4, "#5f7fc0", "#e8ecff"),
          ...stars(18, 9, 2.2, 0),
          box([3, 3.4, 0.7], [-2.4, 1.7, 0.36], CREAM, "wood"),
          box([0.06, 3.1, 0.06], [-2.4, 1.75, 0.74], "#c9a86a"),
          ...[-2.65, -2.15].map((x) =>
            ball([0.14, 0.14, 0.14], [x, 1.8, 0.78], "#f0b429", "metal"),
          ),
          ...poster("MY ROOM", "poster2", [1.8, 3.2], [2, 1.4], ["#fff7e6", "#7a4fb0"]),
        ],
      },
    ],
    floor: [
      tube([4, 0.04, 4], [0.9, 0.03, 1], "#f0b02c", "cloth"),
      tube([3.3, 0.05, 3.3], [0.9, 0.035, 1], "#fff3dc", "cloth"),
      tube([2.5, 0.06, 2.5], [0.9, 0.04, 1], "#e8785a", "cloth"),
      // Toys that nobody has put away.
      ...range(7).map((i) =>
        box(
          [0.36, 0.36, 0.36],
          [2.5 + (i % 3) * 0.44, 0.19 + Math.floor(i / 3) * 0.36, -1.7 + (i % 2) * 0.12],
          ["#e0392c", "#f0b02c", "#4fa8dc", "#4f9a3f"][i % 4]!,
          "plastic",
          [0, i * 23, 0],
        ),
      ),
    ],
  };
}
export const BEDROOM: World = {
  about:
    "a child's room at night, with toys and stars on the wall. Ids: bed, door, lamp. Words: poster, poster2",
  place: {
    ...{ inside: true, ground: "wood", groundColour: "#a8703c", room: [9.4, 5, 10] },
    ...{ wall: "plaster", wallColour: "#4f6fb8", mood: "cosy" },
    props: [
      { prop: "bed", id: "bed", at: [-2.2, 0, -0.9], colour: "#d8573c" },
      { prop: "door", id: "door", at: [3.2, 0, -2.76], colour: "#e8c98a" },
      { prop: "lamp", id: "lamp", at: [-3.9, 0, -2.3], size: 0.9 },
      { prop: "bookcase", at: [4.3, 0, -0.6], turn: -90, size: 0.85 },
      { prop: "robot", at: [1.5, 0, -2.2] },
      { prop: "ball", at: [0.6, 0, -2.2], size: 0.8 },
    ],
  },
  crowd: 0,
  spots: [],
  around: bedroom,
};

const TINS = ["#d8402c", "#f0b02c", "#2f8f8a", "#e0688a", "#4f9a3f", "#2f7fd0"];
/** A shelf that people walk along, full on both sides. Its length lies along z. */
const aisle = (long: number, start: number): Piece[] => [
  box([0.2, 2.9, long], [0, 1.45, 0], CREAM, "wood"),
  box([1.3, 0.3, long], [0, 0.15, 0], TEAL, "wood"),
  ...[0.36, 1.14, 1.92].flatMap((y, k) => [
    box([1.3, 0.08, long], [0, y, 0], CREAM, "wood"),
    ...[-1, 1].flatMap((s) =>
      range(Math.floor(long / 0.44)).map((i) => {
        const tone = TINS[(Math.floor(i / 2) + k * 2 + start) % 6]!;
        const at: Way = [s * 0.4, y + 0.29, -long / 2 + 0.28 + i * 0.44];
        return (k + start) % 2
          ? box([0.3, 0.46, 0.34], at, tone)
          : tube([0.34, 0.46, 0.34], at, tone, "metal");
      }),
    ),
  ]),
  box([1.4, 0.14, long + 0.1], [0, 2.94, 0], TEAL, "wood"),
];
function shop(isNight: boolean): Surroundings {
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...[0.5, 1.4, 2.3, 3.2].flatMap((y, k) => [
            box([11.6, 0.1, 0.7], [0, y, 0.4], WOOD, "wood"),
            ...range(24).map((i) => {
              const tone = TINS[(Math.floor(i / 3) + k) % 6]!;
              const at: Way = [-5.5 + i * 0.48, y + 0.31, 0.44];
              return (Math.floor(i / 3) + k) % 2
                ? box([0.38, 0.52, 0.34], at, tone)
                : tube([0.36, 0.5, 0.36], at, tone, "metal");
            }),
          ]),
          ...[-5.8, -2, 2, 5.8].map((x) => box([0.14, 4, 0.72], [x, 2, 0.4], WOOD, "wood")),
          box([6, 1, 0.14], [0, 4.55, 0.1], "#d8402c", "wood"),
          words("CORNER SHOP", 4.8, [0, 4.55, 0.2], CREAM, "sign", undefined, 0.9),
        ],
      },
      {
        ...{ at: [-5.96, 0, 0], turn: 90 },
        pieces: [
          ...boards(24, 1.3, "#8fc4a0", CREAM),
          ...lookOut([-5, 3], [3.4, 2.2], isNight),
          ...poster("SALE", "poster", [0, 3.2], [2, 1.5], ["#ffe04a", "#d8402c"]),
          // Fridges with drinks.
          ...[-0.1, 1.5].flatMap((x) => [
            box([1.5, 2.2, 0.8], [x, 1.1, 0.42], "#2f5f8f", "metal"),
            box([1.26, 1.8, 0.06], [x, 1.16, 0.84], "#cfeeff", "glow"),
            ...range(12).map((i) =>
              tube(
                [0.2, 0.4, 0.2],
                [x - 0.42 + (i % 4) * 0.28, 0.56 + Math.floor(i / 4) * 0.58, 0.9],
                TINS[i % 6]!,
              ),
            ),
          ]),
        ],
      },
      {
        ...{ at: [5.96, 0, 0], turn: -90 },
        pieces: [
          ...boards(24, 1.3, "#8fc4a0", CREAM),
          ...lookOut([5.6, 3], [3.4, 2.2], isNight),
          ...poster("OPEN", "poster2", [-1, 3.2], [2, 1.2], ["#fff7e6", "#2f8f8a"]),
        ],
      },
      {
        ...{ at: [0, 0, 8.96], turn: 180 },
        pieces: [
          ...boards(12, 1.1, "#8fc4a0", CREAM),
          ...lookOut([-3, 2.8], [4.4, 2.8], isNight),
          ...lookOut([3.2, 2.8], [4, 2.8], isNight),
        ],
      },
    ],
    loose: [
      { pieces: aisle(3.6, 0), at: [-4.2, 0, 3.4], half: 1.6 },
      { pieces: aisle(3.6, 1), at: [4.2, 0, 4], half: 1.6 },
      {
        ...{ at: [3.9, 0, 0.6] as Way, turn: -30, half: 1.1 },
        pieces: [
          box([1.9, 0.9, 1.1], [0, 0.45, 0], WOOD, "wood"),
          ...range(15).map((i) =>
            ball(
              [0.36, 0.36, 0.36],
              [-0.66 + (i % 5) * 0.33, 1 + (i % 2) * 0.1, -0.3 + Math.floor(i / 5) * 0.3],
              i % 5 < 3 ? "#e0392c" : "#f0a02c",
            ),
          ),
          box([1.2, 0.5, 0.06], [0, 0.5, 0.58], "#fff7e6"),
          words("APPLES", 1, [0, 0.5, 0.63], "#d8402c", "apples", undefined, 0.42),
        ],
      },
    ],
    floor: [
      ...[-2.2, 0, 2.2].flatMap((x) => [
        box([0.05, 0.9, 0.05], [x, 5, 0.2], DARK, "metal"),
        tube([0.9, 0.3, 0.9], [x, 4.5, 0.2], "#2f8f8a", "metal"),
        ball([0.44, 0.36, 0.44], [x, 4.32, 0.2], "#ffe0a0", "glow"),
      ]),
    ],
    lights: [{ at: [0, 4, 0.6], colour: "#ffd08a", power: 5, reach: 9 }],
  };
}
export const SHOP: World = {
  about:
    "a corner shop: full shelves, fruit, a counter with a till, a seller, buyers. Ids: counter, door. Words: sign, poster, poster2, apples",
  place: {
    ...{ inside: true, ground: "tiles", groundColour: "#ecd9b4", room: [12, 5.4, 12] },
    ...{ wall: "plaster", wallColour: "#ffe3b0", mood: "warm" },
    props: [
      { prop: "counter", id: "counter", at: [0, 0, -0.6], colour: "#2f8f8a" },
      { prop: "door", id: "door", at: [5.8, 0, -1.2], turn: -90, colour: "#d8573c" },
    ],
  },
  crowd: 6,
  spots: [
    {
      ...{ at: [0.5, -1.65], facing: 0, doing: "serve" },
      wears: { outfit: "apron", top: "#d8402c", trim: CREAM },
    },
    { at: [-3.6, 0.2], facing: 200, doing: "watch" },
    { at: [3.1, 1.9], facing: 130, doing: "watch", child: true },
    { at: [-2.7, 5], facing: -90, doing: "watch" },
    { at: [2.8, 6.4], facing: 0, doing: "walk", to: [-2.4, 7.2] },
    { at: [4.6, -1.7], facing: -90, doing: "wait" },
    { at: [-5, 6.2], facing: 60, doing: "carry", holds: "gift" },
  ],
  around: shop,
};
