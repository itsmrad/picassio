import {
  ball,
  box,
  foliage,
  type Piece,
  range,
  type Spot,
  type Surroundings,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";

const [WOOD, DARK, CREAM] = ["#c98a4c", "#7a4a2a", "#fff3dc"];

/** A window of a room, with a piece of the world behind it. Its wall is at z = 0. */
export function lookOut(
  [x, y]: [number, number],
  [w, h]: [number, number],
  isNight: boolean,
  curtain?: string,
): Piece[] {
  return [
    box([w + 0.34, h + 0.34, 0.14], [x, y, 0.05], CREAM),
    box([w, h, 0.06], [x, y, 0.12], isNight ? "#16285a" : "#a6dcff", isNight ? "plastic" : "glow"),
    ...(isNight
      ? []
      : [
          box([w, h * 0.26, 0.02], [x, y - h * 0.37, 0.16], "#7fbf5a"),
          ball([w * 0.34, h * 0.4, 0.04], [x - w * 0.26, y - h * 0.16, 0.16], "#5aa845"),
          ball([w * 0.26, h * 0.3, 0.04], [x + w * 0.3, y - h * 0.2, 0.16], "#6fb84f"),
        ]),
    ...[-0.17, 0.17].map((k) => box([0.09, h, 0.08], [x + k * w, y, 0.2], CREAM)),
    box([w, 0.09, 0.08], [x, y + h * 0.16, 0.2], CREAM),
    box([w + 0.6, 0.16, 0.5], [x, y - h / 2 - 0.2, 0.2], CREAM),
    ...(curtain
      ? [
          tube([0.1, w + 1.7, 0.1], [x, y + h / 2 + 0.36, 0.3], DARK, "wood", [0, 0, 90]),
          ...[-1, 1].flatMap((s) =>
            range(3).map((i) =>
              box(
                [0.24, h + 0.7, 0.2],
                [x + s * (w / 2 + 0.56 - i * 0.22), y, 0.28 + (i % 2) * 0.08],
                curtain,
                "cloth",
              ),
            ),
          ),
        ]
      : []),
  ];
}
/** A sheet on a wall, with a coloured edge and words. */
export const poster = (
  text: string,
  name: string,
  [x, y]: [number, number],
  [w, h]: [number, number],
  [paper, ink]: [string, string],
): Piece[] => [
  box([w, h, 0.04], [x, y, 0.04], ink),
  box([w - 0.14, h - 0.14, 0.04], [x, y, 0.06], paper),
  words(text, w * 0.86, [x, y, 0.1], ink, name, undefined, h * 0.4),
];
/** The lower part of a wall, of boards. */
export const boards = (wide: number, high: number, tone: string, rail: string): Piece[] => [
  box([wide, high, 0.08], [0, high / 2, 0.02], tone, "wood"),
  box([wide, 0.14, 0.18], [0, high, 0.06], rail, "wood"),
  box([wide, 0.3, 0.16], [0, 0.15, 0.06], rail, "wood"),
];
/** Books that lean and stand, along x. */
export const books = (count: number, [x, y, z]: Way, start = 0): Piece[] =>
  range(count).map((i) => {
    const high = 0.42 + ((i * 5 + start) % 4) * 0.06;
    const tone = ["#d8402c", "#1f7f8f", "#f0b02c", "#3d5fa8", "#6fa84a", "#8a4fb0"][
      (i * 5 + start) % 6
    ]!;
    return box([0.17, high, 0.36], [x + i * 0.19, y + high / 2, z], tone);
  });

/** Seen from behind: the seat is at 0, and the table before it. */
function desk(tone: string, i: number): Piece[] {
  return [
    box([1.7, 0.12, 0.95], [0, 1.02, -1], WOOD, "wood"),
    box([1.56, 0.26, 0.8], [0, 0.86, -1], "#8fa0b4", "metal"),
    ...[-0.72, 0.72].flatMap((x) =>
      [-1.36, -0.64].map((z) => box([0.1, 0.8, 0.1], [x, 0.4, z], "#5a6a80", "metal")),
    ),
    box([0.86, 0.1, 0.76], [0, 0.46, 0.04], tone),
    box([0.86, 0.62, 0.1], [0, 1.02, 0.44], tone),
    ...[-0.34, 0.34].flatMap((x) =>
      [-0.26, 0.36].map((z) => box([0.08, 0.44, 0.08], [x, 0.22, z], "#5a6a80", "metal")),
    ),
    // An open book, a pencil, and here and there something else.
    box([0.36, 0.03, 0.44], [-0.19, 1.1, -0.94], "#fffaf0", "plastic", [0, 0, 4]),
    box([0.36, 0.03, 0.44], [0.19, 1.1, -0.94], "#fffaf0", "plastic", [0, 0, -4]),
    box([0.04, 0.04, 0.4], [0.5, 1.1, -0.9], "#f0b02c", "plastic", [0, 30, 0]),
    ...(i % 3 === 0 ? [ball([0.24, 0.24, 0.24], [-0.62, 1.2, -1.2], "#e0392c")] : []),
    ...(i % 3 === 1 ? books(3, [-0.74, 1.08, -1.22], i) : []),
  ];
}

const SEATS: Way[] = [
  [-3.5, 0, 1.4],
  [3.5, 0, 1.4],
  [-5.4, 0, 1.4],
  [5.4, 0, 1.4],
  [-3.5, 0, 4],
  [3.5, 0, 4],
  [-1.2, 0, 6.6],
  [1.2, 0, 6.6],
  [-5.4, 0, 4],
  [5.4, 0, 4],
  [-3.5, 0, 6.6],
  [3.5, 0, 6.6],
];
const [WIDE, DEEP] = [14, 13];

function room(isNight: boolean): Surroundings {
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...boards(WIDE, 1.3, "#2f8f8a", CREAM),
          ...poster("ABC", "poster", [-5.5, 3.3], [1.5, 1.9], ["#fff7e6", "#d8402c"]),
          // The letters above the board.
          ...range(9).map((i) =>
            box(
              [0.5, 0.56, 0.05],
              [-3 + i * 0.62, 4.62, 0.05],
              ["#f0b02c", "#e0688a", "#5fb0dc", "#7fbf5a"][i % 4]!,
            ),
          ),
          ...range(9).map((i) =>
            words(
              "ABCDEFGHI"[i]!,
              0.9,
              [-3 + i * 0.62, 4.62, 0.1],
              CREAM,
              undefined,
              undefined,
              0.5,
            ),
          ),
        ],
      },
      {
        ...{ at: [-WIDE / 2 + 0.04, 0, 0], turn: 90 },
        pieces: [
          ...boards(24, 1.3, "#2f8f8a", CREAM),
          ...[-0.2, -4, -7.8].flatMap((x) => lookOut([x, 2.95], [2.5, 2.1], isNight, "#f0b02c")),
          // Low shelves full of books, with plants on them.
          box([7.4, 1.1, 0.5], [-4, 0.75, 0.34], WOOD, "wood"),
          ...books(34, [-7.2, 0.34, 0.5], 3),
          ...[-6.6, -1.4].flatMap((x) => [
            tube([0.5, 0.46, 0.5], [x, 1.54, 0.4], "#d8693c"),
            foliage([0.95, 0.8, 0.95], [x, 2.05, 0.4], "#4fa03c", "leaves"),
          ]),
        ],
      },
      {
        ...{ at: [WIDE / 2 - 0.04, 0, 0], turn: -90 },
        pieces: [
          ...boards(24, 1.3, "#2f8f8a", CREAM),
          ...poster("READ!", "poster2", [7.6, 3.2], [1.7, 2], ["#ffe9a8", "#1f6fb0"]),
          // A map of a made-up world.
          box([3.3, 2.1, 0.06], [4.4, 3.1, 0.04], DARK, "wood"),
          box([3.1, 1.9, 0.06], [4.4, 3.1, 0.07], "#7fcbe8"),
          ...(
            [
              [3.6, 3.4, 0.9, 0.7],
              [4.7, 3.2, 1.1, 0.9],
              [5.3, 2.6, 0.7, 0.5],
              [3.9, 2.6, 0.6, 0.4],
            ] as const
          ).map(([x, y, w, h], i) =>
            ball([w, h, 0.05], [x, y, 0.11], ["#7fbf5a", "#f0c04a", "#e8785a", "#9fd07a"][i]!),
          ),
          // Coats and bags on hooks.
          box([5.4, 0.2, 0.12], [-0.6, 2.7, 0.06], WOOD, "wood"),
          ...range(6).flatMap((i) => [
            box([0.08, 0.1, 0.24], [-3 + i * 0.96, 2.66, 0.18], "#f0b429", "metal"),
            box(
              [0.6, 0.95 + (i % 2) * 0.3, 0.3],
              [-3 + i * 0.96, 2.06 - (i % 2) * 0.12, 0.24],
              ["#d8402c", "#2f7fd0", "#f0b02c", "#4f9a3f", "#e0688a", "#7a4fb0"][i]!,
              "cloth",
            ),
          ]),
        ],
      },
      {
        ...{ at: [0, 0, DEEP - 3.04], turn: 180 },
        pieces: [
          ...boards(WIDE, 1.3, "#2f8f8a", CREAM),
          // What the class has painted, each sheet by another child.
          box([8, 2.3, 0.08], [0, 3.1, 0.03], "#c98f5a", "plaster"),
          ...range(10).flatMap((i) => {
            const [x, y] = [-3.2 + (i % 5) * 1.6, i < 5 ? 3.62 : 2.56];
            return [
              box([1.1, 0.86, 0.03], [x, y, 0.09], "#fffaf0", "plastic", [0, 0, ((i * 7) % 5) - 2]),
              ball([0.4, 0.4, 0.03], [x - 0.2, y + 0.1, 0.12], ["#ffd23d", "#e0392c"][i % 2]!),
              box([0.7, 0.2, 0.03], [x, y - 0.26, 0.12], ["#7fbf5a", "#5fb0dc", "#e0688a"][i % 3]!),
            ];
          }),
          ...[-5.6, 5.6].flatMap((x) => [
            box([1.9, 2.4, 0.5], [x, 1.2, 0.3], WOOD, "wood"),
            ...books(8, [x - 0.7, 0.5, 0.42], 1),
            ...books(8, [x - 0.7, 1.4, 0.42], 4),
          ]),
        ],
      },
    ],
    loose: [
      ...SEATS.map((at, i) => ({
        ...{ pieces: desk(["#e0392c", "#2f7fd0", "#f0b02c", "#4f9a3f"][i % 4]!, i), at, half: 0.9 },
      })),
      {
        ...{ at: [4.3, 0, -1.5] as Way, turn: -14, half: 1.5 },
        pieces: [
          box([2.9, 0.16, 1.3], [0, 1.22, 0], WOOD, "wood"),
          box([2.6, 1.1, 1.1], [0, 0.6, -0.04], DARK, "wood"),
          ...books(5, [-1.2, 1.3, 0], 2),
          ball([0.3, 0.3, 0.3], [0, 1.45, 0.3], "#e0392c"),
          box([0.05, 0.14, 0.05], [0, 1.64, 0.3], "#4f7a2c"),
          tube([0.5, 0.08, 0.5], [0.95, 1.34, 0], DARK, "wood"),
          ball([0.76, 0.76, 0.76], [0.95, 1.86, 0], "#4fa8dc", "pane"),
          ball([0.5, 0.56, 0.72], [0.84, 1.9, 0.05], "#7fbf5a"),
        ],
      },
    ],
    floor: [
      ...[-3.6, 0.4, 4.2].flatMap((x, i) => [
        box([0.05, 0.9, 0.05], [x, 5.2, 3.6 + i * 0.5], DARK),
        ball([0.7, 0.62, 0.7], [x, 4.6, 3.6 + i * 0.5], "#ffe6b0", "glow"),
      ]),
      box([5, 0.03, 3.4], [0, 0.02, 0.9], "#d8573c", "cloth"),
      box([4.5, 0.034, 2.9], [0, 0.022, 0.9], "#f7d9a0", "cloth"),
      box([4.1, 0.038, 2.5], [0, 0.024, 0.9], "#d8573c", "cloth"),
    ],
  };
}

const pupils = SEATS.map(
  ([x, , z], i): Spot => ({
    ...{ at: [x, z], facing: 180, child: true },
    doing: (["write", "listen", "read", "write", "sit"] as const)[i % 5]!,
    wears: { extras: [] },
  }),
);
export const CLASSROOM: World = {
  about:
    "a class of children at desks, a board (id board, can hold text), a teacher's desk, windows, a door. Ids: board, door. Words: poster, poster2",
  place: {
    ...{ inside: true, ground: "wood", groundColour: "#c08a52", room: [WIDE, 5.6, DEEP] },
    ...{ wall: "plaster", wallColour: "#ffe3a8", mood: "day" },
    props: [
      { prop: "blackboard", id: "board", at: [-0.5, 0.35, -2.76], text: "1 + 1 = 2" },
      { prop: "door", id: "door", at: [5.4, 0, -2.76], colour: "#d8573c" },
      { prop: "clock", at: [3.3, 0.9, -2.8] },
    ],
  },
  crowd: 10,
  spots: [...pupils.map((it): Spot => (it.doing === "listen" ? { ...it, doing: "sit" } : it))],
  around: room,
};
