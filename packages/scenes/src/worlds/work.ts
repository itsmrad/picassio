import {
  ball,
  box,
  foliage,
  inParts,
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
import { boards, books, poster } from "./school.ts";

const [CREAM, WOOD, DARK, STEEL] = ["#fff3dc", "#c98a4c", "#5a3a22", "#8fa0b4"];

/** A wide window with the city behind it. */
function skyline([x, y]: [number, number], [w, h]: [number, number], isNight: boolean): Piece[] {
  const towers = Math.round(w / 0.8);
  return [
    box([w + 0.3, h + 0.3, 0.12], [x, y, 0.04], CREAM),
    box([w, h, 0.06], [x, y, 0.1], isNight ? "#1a2f6a" : "#a6dcff", isNight ? "plastic" : "glow"),
    ...range(towers).flatMap((i) => {
      const high = h * (0.3 + ((i * 5) % 4) * 0.13);
      const at = x - w / 2 + ((i + 0.5) * w) / towers;
      return [
        box(
          [(w / towers) * 0.92, high, 0.03],
          [at, y - h / 2 + high / 2, 0.14],
          ["#5f86b8", "#7fa3cc", "#4f73a6"][i % 3]!,
        ),
        ...range(3).map((k) =>
          box(
            [(w / towers) * 0.5, 0.08, 0.02],
            [at, y - h / 2 + high - 0.24 - k * 0.24, 0.17],
            isNight ? "#ffc36a" : "#d8ecff",
            isNight ? "glow" : "plastic",
          ),
        ),
      ];
    }),
    ...range(Math.round(w / 1.6) + 1).map((i, _, all) =>
      box([0.1, h, 0.1], [x - w / 2 + (i * w) / (all.length - 1), y, 0.2], CREAM),
    ),
  ];
}
export const pot = (high: number): Piece[] => [
  tube([0.9, 0.8, 0.9], [0, 0.4, 0], "#fff7ea"),
  tube([0.12, high, 0.12], [0, 0.7 + high / 2, 0], DARK, "wood"),
  foliage([1.5, 1.6, 1.5], [0, 0.9 + high, 0], "#4fa03c", "leaves"),
  foliage([1.1, 1, 1.1], [0.3, 0.4 + high, 0.3], "#66b04a", "leaves"),
];
/** The one who works sits at 0 and looks to the back. */
function workplace(tone: string, i: number): Piece[] {
  return [
    box([2.5, 0.12, 1.2], [0, 1.08, -1.1], WOOD, "wood"),
    ...[-1.15, 1.15].map((x) => box([0.1, 1.05, 1.1], [x, 0.52, -1.1], CREAM)),
    box([1.3, 0.84, 0.08], [0, 1.78, -1.4], "#2a3144"),
    box([1.18, 0.72, 0.02], [0, 1.78, -1.35], ["#7fd0ff", "#9fe8c0", "#ffd890"][i % 3]!, "glow"),
    box([0.16, 0.3, 0.1], [0, 1.26, -1.42], "#2a3144"),
    box([0.9, 0.05, 0.3], [0, 1.17, -0.86], "#dfe6ee"),
    ...books(3, [0.75, 1.14, -1.2], i),
    tube([0.22, 0.28, 0.22], [-0.8, 1.28, -0.9], ["#e0392c", "#f0b02c", "#2f7fd0"][i % 3]!),
    box([0.9, 0.12, 0.8], [0, 0.5, 0], tone, "cloth"),
    box([0.9, 0.9, 0.14], [0, 1.1, 0.44], tone, "cloth"),
    tube([0.12, 0.44, 0.12], [0, 0.26, 0], DARK, "metal"),
    tube([0.8, 0.08, 0.8], [0, 0.06, 0], DARK, "metal"),
  ];
}
const DESKS: [Way, number][] = [
  [[-4.4, 0, 0.8], 0],
  [[4.4, 0, 0.8], 0],
  [[-4.4, 0, 4.4], 0],
  [[4.4, 0, 4.4], 0],
  [[-1.8, 0, 7.4], 0],
  [[1.8, 0, 7.4], 0],
];
function office(isNight: boolean): Surroundings {
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...boards(14, 1.2, "#2f8f8a", CREAM),
          ...skyline([2.6, 2.9], [7.4, 3], isNight),
          box([3.7, 2.2, 0.1], [-4, 3, 0.05], STEEL, "metal"),
          box([3.5, 2, 0.1], [-4, 3, 0.08], "#ffffff"),
          words("BIG PLAN", 2.9, [-4, 3.5, 0.15], "#1f6fb0", "board", undefined, 0.8),
          ...range(4).map((i) =>
            box(
              [0.4, 0.3 + i * 0.16, 0.03],
              [-4.9 + i * 0.56, 2.24 + i * 0.08, 0.15],
              ["#e0392c", "#f0b02c", "#2f8f8a", "#2f7fd0"][i]!,
            ),
          ),
          ...range(5).map((i) =>
            box(
              [0.34, 0.34, 0.03],
              [-2.9 + (i % 2) * 0.4, 2.3 + Math.floor(i / 2) * 0.4, 0.15],
              ["#ffe04a", "#ff9fb8", "#9fe8c0"][i % 3]!,
            ),
          ),
        ],
      },
      {
        ...{ at: [-6.96, 0, 0], turn: 90 },
        pieces: [...boards(26, 1.2, "#2f8f8a", CREAM), ...skyline([-4, 2.9], [9, 3], isNight)],
      },
      {
        ...{ at: [6.96, 0, 0], turn: -90 },
        pieces: [
          ...boards(26, 1.2, "#2f8f8a", CREAM),
          ...poster("TEAM!", "poster", [5.4, 3.2], [2.4, 1.6], ["#ffe04a", "#1d3a5c"]),
          box([3.6, 3, 0.6], [1.4, 1.5, 0.36], "#e8ecf2"),
          ...[0.7, 1.6, 2.5].flatMap((y, k) => [
            box([3.4, 0.08, 0.5], [1.4, y - 0.1, 0.46], STEEL, "metal"),
            ...books(15, [0, y - 0.04, 0.5], k * 3),
          ]),
        ],
      },
      {
        ...{ at: [0, 0, 9.96], turn: 180 },
        pieces: [...boards(14, 1.2, "#2f8f8a", CREAM), ...skyline([0, 2.9], [11, 3], isNight)],
      },
    ],
    loose: [
      ...DESKS.map(([at], i) => ({
        pieces: workplace(["#e8785a", "#2f8f8a", "#f0b02c"][i % 3]!, i),
        at,
        half: 1.4,
      })),
      { pieces: pot(1.5), at: [-1.7, 0, -2.1], half: 0.8 },
      { pieces: pot(1.2), at: [6, 0, -1.9], half: 0.8 },
      {
        ...{ at: [2, 0, -2.2] as Way, half: 0.5 },
        pieces: [
          box([0.7, 1.5, 0.7], [0, 0.75, 0], "#ffffff"),
          tube([0.62, 0.9, 0.62], [0, 1.94, 0], "#7fd0ff", "glass"),
          box([0.12, 0.12, 0.1], [0, 1.1, 0.38], "#2f7fd0"),
        ],
      },
    ],
    floor: [
      box([5.4, 0.04, 4.4], [0, 0.01, 0.9], "#3f7fb0", "cloth"),
      ...[-3.6, 0, 3.6].map((x) => box([2.4, 0.08, 0.7], [x, 5.24, 1.4], "#fff7ea", "glow")),
    ],
    lights: [],
  };
}
export const OFFICE: World = {
  about:
    "an office high over a city: people at screens, a board, plants. Id: door. Words: board, poster",
  place: {
    ...{ inside: true, ground: "wood", groundColour: "#c98a4c", room: [14, 5.4, 13] },
    ...{ wall: "plaster", wallColour: "#ffcf8a", mood: "warm" },
    props: [{ prop: "door", id: "door", at: [6.8, 0, -1.2], turn: -90, colour: "#2f8f8a" }],
  },
  crowd: 7,
  spots: [
    ...DESKS.slice(0, 4).map(([[x, , z]]): Spot => ({ at: [x, z], facing: 180, doing: "type" })),
    { at: [2.9, -1.7], facing: -60, doing: "talk" },
    { at: [1.1, -1.8], facing: 70, doing: "listen" },
    { at: [-3.2, -1.9], facing: 200, doing: "watch" },
    ...DESKS.slice(4).map(([[x, , z]]): Spot => ({ at: [x, z], facing: 180, doing: "type" })),
  ],
  around: office,
};

const MINT = "#4fb8b0";
const cross = ([x, y, z]: Way, size: number): Piece[] => [
  tube([size, 0.08, size], [x, y, z], "#ffffff", "plastic", [90, 0, 0]),
  box([size * 0.66, size * 0.22, 0.06], [x, y, z + 0.06], "#e0392c"),
  box([size * 0.22, size * 0.66, 0.06], [x, y, z + 0.06], "#e0392c"),
];
const ward: Piece[] = [
  box([2, 0.2, 3.6], [0, 0.7, 0], STEEL, "metal"),
  box([1.9, 0.3, 3.4], [0, 0.92, 0], "#ffffff", "cloth"),
  box([1.96, 0.24, 2.2], [0, 1.02, 0.6], "#5fb0dc", "cloth"),
  box([1.3, 0.24, 0.7], [0, 1.16, -1.2], "#fffaf0", "cloth"),
  ...[-1.8, 1.8].map((z) => box([2, 1.1, 0.12], [0, 1.1, z], "#ffffff", "metal")),
  ...[-0.9, 0.9].flatMap((x) =>
    [-1.6, 1.6].map((z) => box([0.12, 0.6, 0.12], [x, 0.3, z], STEEL, "metal")),
  ),
  // What watches the heart.
  tube([0.1, 2.2, 0.1], [1.4, 1.1, -1.4], STEEL, "metal"),
  box([0.9, 0.7, 0.24], [1.4, 2.4, -1.4], "#e8ecf2"),
  box([0.74, 0.54, 0.04], [1.4, 2.4, -1.26], "#12332c", "plastic"),
  ...range(5).map((i) =>
    box(
      [0.13, 0.05, 0.02],
      [1.14 + i * 0.13, 2.4 + (i === 2 ? 0.12 : i === 3 ? -0.08 : 0), -1.22],
      "#5fff9a",
      "glow",
      [0, 0, i === 2 ? 60 : 0],
    ),
  ),
];
function hospital(isNight: boolean): Surroundings {
  const wall = (wide: number) => boards(wide, 1.5, MINT, "#ffffff");
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...wall(13),
          box([4.6, 1, 0.14], [0.6, 4.4, 0.08], "#2f8f8a"),
          words("RECEPTION", 4, [0.6, 4.4, 0.18], "#ffffff", "sign", undefined, 0.8),
          ...cross([-3.6, 3.5, 0.1], 1.6),
          box([1.4, 1.9, 0.5], [3.9, 2.8, 0.28], "#ffffff"),
          ...cross([3.9, 3.2, 0.56], 0.7),
          ...range(4).map((i) =>
            box(
              [0.24, 0.4, 0.2],
              [3.45 + i * 0.3, 2.2, 0.5],
              ["#e0392c", "#f0b02c", "#5fb0dc", MINT][i]!,
            ),
          ),
        ],
      },
      {
        ...{ at: [-6.46, 0, 0], turn: 90 },
        pieces: [
          ...wall(26),
          ...skyline([-3, 3.2], [3.4, 2.2], isNight),
          ...skyline([-7.6, 3.2], [3.4, 2.2], isNight),
        ],
      },
      {
        ...{ at: [6.46, 0, 0], turn: -90 },
        pieces: [
          ...wall(26),
          ...poster("WASH HANDS", "poster", [4, 3.3], [2.2, 1.8], ["#fff7e6", "#2f7fd0"]),
        ],
      },
      {
        ...{ at: [0, 0, 9.96], turn: 180 },
        pieces: [
          ...wall(13),
          ...skyline([-3, 3.2], [4, 2.2], isNight),
          ...[1.9, 3.7].flatMap((x) => [
            box([1.7, 3.4, 0.14], [x, 1.7, 0.08], "#ffffff"),
            tube([0.7, 0.05, 0.7], [x, 2.5, 0.16], "#a6dcff", "plastic", [90, 0, 0]),
          ]),
        ],
      },
    ],
    loose: [
      ...inParts(desk, [-2.45, -0.8, 0.45, 2.45], [0.6, 0, -1.5]),
      { pieces: ward, at: [-4.6, 0, 1.6], turn: 90, half: 1.8 },
      { pieces: ward, at: [-4.6, 0, 6], turn: 90, half: 1.8 },
      ...[0.6, 1.9, 3.2, 6.4].map((z, i) => ({
        ...{ at: [5.5, 0, z] as Way, turn: -90, half: 0.6 },
        pieces: [
          box([1.1, 0.14, 0.9], [0, 0.48, 0], ["#e8785a", "#f0b02c"][i % 2]!),
          box([1.1, 0.9, 0.12], [0, 1.1, -0.42], ["#e8785a", "#f0b02c"][i % 2]!),
          ...[-0.45, 0.45].map((x) => box([0.08, 0.46, 0.8], [x, 0.23, 0], STEEL, "metal")),
        ],
      })),
      { pieces: pot(1.3), at: [5.4, 0, -1.8], half: 0.8 },
    ],
    floor: [
      box([13, 0.03, 0.3], [0, 0.01, 0.2], "#2f8f8a"),
      ...[-3, 0.6, 4.2].map((x) => box([2.2, 0.08, 0.7], [x, 5.04, 1.6], "#fff7ea", "glow")),
    ],
    lights: [],
  };
}
/** The desk where one asks. */
const desk: Piece[] = [
  box([4.6, 1.3, 1], [0, 0.65, 0], "#ffffff"),
  box([4.6, 0.3, 1.04], [0, 0.9, 0], "#2f8f8a"),
  box([4.9, 0.12, 1.24], [0, 1.36, 0], WOOD, "wood"),
  box([0.9, 0.6, 0.08], [1, 1.8, -0.1], "#2a3144"),
  ...range(3).map((i) =>
    box([0.4, 0.06, 0.5], [-1.4 + i * 0.1, 1.45 + i * 0.05, 0.1], CREAM, "plastic", [0, i * 9, 0]),
  ),
];
const NURSE = {
  outfit: "coat",
  top: "#5fb0dc",
  trim: "#ffffff",
  legs: "#5fb0dc",
  hat: "none",
} as const;
export const HOSPITAL: World = {
  about:
    "a clean hospital: a desk to ask, beds, people who wait, nurses. Id: door. Words: sign, poster",
  place: {
    ...{ inside: true, ground: "tiles", groundColour: "#c4ece0", room: [13, 5.2, 13] },
    ...{ wall: "plaster", wallColour: "#a9e2dc", mood: "warm" },
    props: [{ prop: "door", id: "door", at: [-5.2, 0, -2.76], colour: "#5fb0dc" }],
  },
  crowd: 7,
  spots: [
    { at: [0.2, -2.25], facing: 0, doing: "serve", wears: NURSE },
    { at: [5.4, 0.6], facing: -90, doing: "sit" },
    { at: [3.4, -0.6], facing: 220, doing: "wait" },
    { at: [-2.8, 1.9], facing: -90, doing: "serve", wears: NURSE },
    { at: [5.4, 1.9], facing: -90, doing: "read" },
    { at: [5.4, 3.2], facing: -90, doing: "sit", child: true },
    {
      at: [-2.4, 8.6],
      facing: 90,
      doing: "walk",
      to: [4, 8.4],
      wears: { ...NURSE, top: "#ffffff" },
    },
  ],
  around: hospital,
};

const curtain = (wide: number, high: number, at: Way): Piece[] =>
  range(Math.round(wide / 0.46)).map((i, _, all) =>
    tube(
      [0.5, high, 0.3],
      [at[0] + (i - (all.length - 1) / 2) * 0.46, at[1] + high / 2, at[2] + (i % 2) * 0.1],
      i % 2 ? "#b01f2c" : "#d02c38",
      "cloth",
    ),
  );
const chair: Piece[] = [
  box([1, 0.16, 0.9], [0, 0.46, 0], "#a8202c", "cloth"),
  box([1, 1, 0.16], [0, 1.04, 0.44], "#c42a36", "cloth"),
  ...[-0.52, 0.52].map((x) => box([0.1, 0.8, 0.9], [x, 0.4, 0], DARK, "wood")),
];
const ROWS: Way[] = [5.4, 7.4, 9.4].flatMap((z, k) =>
  range(6).map((i): Way => [-3.75 + i * 1.5 + (k % 2) * 0.3, 0, z]),
);
function theatre(): Surroundings {
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...curtain(14, 6, [0, 0, 0.04]),
          // The cloth above, with gold at its edge.
          ...range(7).flatMap((i) => [
            ball([2.3, 1.9, 0.5], [-6 + i * 2, 5.9, 1.2], "#c42a36", "cloth"),
            ball([2.3, 1.9, 0.3], [-6 + i * 2, 5.78, 1.16], "#f0b429", "cloth"),
          ]),
          box([5.6, 1.1, 0.14], [0, 4.4, 1.1], "#f0b429", "metal"),
          box([5.3, 0.84, 0.14], [0, 4.4, 1.16], "#5a1420", "wood"),
          words("TALENT SHOW", 4.7, [0, 4.4, 1.26], "#ffe9a8", "banner", undefined, 0.8),
          ...range(14).map((i) =>
            ball([0.16, 0.16, 0.16], [-2.6 + i * 0.4, 5.06, 1.2], "#ffe08a", "glow"),
          ),
        ],
      },
      ...[-1, 1].map((s) => ({
        ...{ at: [s * 6.96, 0, 0] as Way, turn: -s * 90 },
        pieces: [
          ...boards(26, 1.6, "#7a3b1c", "#f0b429"),
          ...[-6, -2.6, 0.8, 4.2].flatMap((x) => [
            box([0.5, 4.6, 0.3], [x, 2.3, 0.1], "#e8c98a", "blocks"),
            tube([0.4, 0.3, 0.4], [x + 1.7, 3.2, 0.3], "#f0b429", "metal"),
            spire([0.5, 0.6, 0.5], [x + 1.7, 3.6, 0.3], "#ffc36a", "glow"),
          ]),
        ],
      })),
      {
        ...{ at: [0, 0, 11.96], turn: 180 },
        pieces: [
          ...boards(14, 1.6, "#7a3b1c", "#f0b429"),
          ...[-1, 1].map((x) => box([1.9, 3.6, 0.16], [x, 1.8, 0.08], "#a8202c", "wood")),
          box([2.4, 0.6, 0.1], [0, 4.2, 0.08], "#2f8f5a", "glow"),
          words("EXIT", 1.8, [0, 4.2, 0.16], "#ffffff", "exit", undefined, 0.5),
        ],
      },
    ],
    floor: [
      // The stage: people act on its boards, and the hall lies lower than its edge looks.
      box([14, 0.06, 6.6], [0, 0.0, 0.2], "#d99a52", "wood"),
      box([14, 0.14, 0.3], [0, 0.05, 3.6], "#f0b429", "metal"),
      ...range(9).map((i) =>
        ball([0.34, 0.26, 0.3], [-5.6 + i * 1.4, 0.16, 3.6], "#ffe9b0", "glow"),
      ),
    ],
    loose: [
      ...[-5.6, 5.6].map((x) => ({
        ...{ pieces: curtain(2.4, 6, [0, 0, 0]), at: [x, 0, -1.88] as Way, half: 1.2 },
      })),
      ...ROWS.map((at) => ({ pieces: chair, at, half: 0.6 })),
      {
        ...{ at: [3.1, 0, 0.2] as Way, half: 0.4 },
        pieces: [
          tube([0.7, 0.08, 0.7], [0, 0.06, 0], DARK, "metal"),
          tube([0.08, 2.1, 0.08], [0, 1.1, 0], STEEL, "metal"),
          ball([0.26, 0.32, 0.26], [0, 2.2, 0.06], "#2a3144", "metal"),
        ],
      },
      {
        ...{ at: [-4.4, 0, -0.8] as Way, turn: 24, half: 1.4 },
        pieces: [
          box([2.4, 1.6, 0.9], [0, 1, 0], "#3a1c14", "wood"),
          box([2.4, 0.14, 0.6], [0, 1.1, 0.6], "#3a1c14", "wood"),
          box([2.2, 0.1, 0.44], [0, 1.18, 0.64], "#fffaf0"),
          ...range(10).map((i) =>
            box([0.1, 0.08, 0.26], [-0.96 + i * 0.21, 1.25, 0.56], "#1a1414"),
          ),
        ],
      },
    ],
    lights: [
      { at: [-3, 4.8, 3.4], colour: "#ffd9a0", power: 14, reach: 11 },
      { at: [3, 4.8, 3.4], colour: "#ff9fd0", power: 10, reach: 11 },
    ],
  };
}
export const THEATRE: World = {
  about:
    "a stage with red curtains and lights, and rows of people who watch. The people act on the stage. Words: banner, exit",
  place: {
    ...{ inside: true, ground: "wood", groundColour: "#7a4a30", room: [14, 6.6, 15] },
    ...{ wall: "plaster", wallColour: "#a83a34", mood: "cosy" },
  },
  crowd: 12,
  spots: [2, 3, 1, 4, 0, 5, 8, 9, 7, 10, 6, 11, 14, 15, 13, 16, 12, 17].map((n): Spot => {
    const [x, , z] = ROWS[n]!;
    return { at: [x, z], facing: 180, doing: "sit", child: n % 4 === 1 };
  }),
  around: theatre,
};
