import type { Person } from "../schema.ts";
import {
  ball,
  box,
  cone,
  type Loose,
  type Piece,
  range,
  ring,
  type Spot,
  type Surroundings,
  spire,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";

/** A throne hall: high, long, and full of cloth, gold, and candles. The back wall is at z -3. */

const [WIDE, HIGH, DEEP] = [24, 11, 34];
const END = DEEP - 3;
const [GOLD, RED, WINE, MARBLE, WALL] = ["#f0b83c", "#d21f34", "#8a1226", "#f3ead8", "#8f86c4"];
const [WOOD, NIGHT] = ["#4a1420", "#17307e"];

const diamond = (r: number, at: Way, colour: string, thick = 0.06): Piece =>
  box([r * 1.42, r * 1.42, thick], at, colour, colour === GOLD ? "metal" : "plastic", [0, 0, 45]);
/** The sign of this house: a gold ring with a stone in it. */
const crest = ([x, y, z]: Way, size: number): Piece[] => [
  ring([1.5 * size, 1.5 * size, 1.2 * size], [x, y, z], GOLD, "metal"),
  diamond(0.36 * size, [x, y, z + 0.03], GOLD),
  diamond(0.2 * size, [x, y, z + 0.08], "#5fd0ff"),
  ...[-1, 0, 1].map((k) =>
    cone(
      [0.3 * size, (0.62 - Math.abs(k) * 0.14) * size, 0.12],
      [x + k * 0.46 * size, y + (0.96 - Math.abs(k) * 0.16) * size, z],
      GOLD,
      "metal",
      [0, 0, -k * 20],
    ),
  ),
];
/** Cloth in deep folds. */
const drape = (wide: number, high: number, [x, y, z]: Way, colour: string): Piece[] => {
  const many = Math.max(2, Math.round(wide / 0.42));
  const one = wide / many;
  return range(many).map((i) =>
    tube(
      [one * 1.12, high, one * 0.9],
      [x + (i - (many - 1) / 2) * one, y, z + (i % 2) * 0.07],
      i % 2 ? colour : RED === colour ? "#b81a2e" : colour,
      "cloth",
    ),
  );
};
const banner = ([x, y, z]: Way): Piece[] => [
  tube([0.14, 2.1, 0.14], [x, y + 1.9, z + 0.16], GOLD, "metal", [0, 0, 90]),
  box([1.7, 3.5, 0.08], [x, y + 0.1, z + 0.12], RED, "cloth"),
  ...[-0.78, 0.78].map((k) => box([0.09, 3.5, 0.1], [x + k, y + 0.1, z + 0.13], GOLD, "metal")),
  box([1.2, 1.2, 0.07], [x, y - 1.66, z + 0.115], RED, "cloth", [0, 0, 45]),
  ...crest([x, y + 0.35, z + 0.2], 0.62),
];
const pillar = ([x, z]: [number, number], high = HIGH): Piece[] => [
  box([1.3, 0.5, 1.3], [x, 0.25, z], MARBLE),
  tube([0.92, high - 1.4, 0.92], [x, high / 2, z], MARBLE),
  tube([1.12, 0.18, 1.12], [x, 0.62, z], GOLD, "metal"),
  tube([1.12, 0.18, 1.12], [x, high - 0.9, z], GOLD, "metal"),
  box([1.4, 0.7, 1.4], [x, high - 0.4, z], MARBLE),
];
/** Towers far away under the night, or a garden by day, behind gold bars. */
const window = ([x, y]: [number, number], w: number, h: number, isNight: boolean): Piece[] => {
  const foot = y - h / 2;
  const tower = (at: number, wide: number, high: number): Piece[] => [
    box([wide, high, 0.03], [x + at, foot + high / 2, 0.15], "#0c1534"),
    spire([wide * 1.35, wide * 1.6, 0.05], [x + at, foot + high + wide * 0.8, 0.15], "#0c1534"),
    box([0.13, 0.24, 0.03], [x + at, foot + high * 0.72, 0.18], "#ffc94a", "glow"),
  ];
  return [
    box([w + 0.5, h + 0.5, 0.12], [x, y, 0.05], MARBLE),
    box([w, h, 0.05], [x, y, 0.11], isNight ? NIGHT : "#9fd8ff", isNight ? "plastic" : "glow"),
    ...(isNight
      ? [
          ...tower(-w * 0.3, w * 0.26, h * 0.42),
          ...tower(w * 0.08, w * 0.34, h * 0.56),
          ...tower(w * 0.36, w * 0.2, h * 0.34),
          ...range(7).map((i) =>
            ball(
              [0.07, 0.07, 0.03],
              [
                x + (((i * 37) % 17) / 17 - 0.5) * w * 0.86,
                y + h * (0.2 + ((i * 11) % 7) * 0.04),
                0.15,
              ],
              "#fff6cf",
              "glow",
            ),
          ),
        ]
      : [ball([w * 1.1, h * 0.5, 0.04], [x, foot + h * 0.1, 0.13], "#6dbb52")]),
    ...[-0.25, 0, 0.25].map((k) => box([0.09, h, 0.09], [x + k * w, y, 0.22], GOLD, "metal")),
    ...[-0.3, -0.1, 0.1, 0.3].map((k) => box([w, 0.09, 0.09], [x, y + k * h, 0.22], GOLD, "metal")),
    ...[-1, 1].flatMap((s) => drape(0.86, h + 0.5, [x + s * (w / 2 + 0.36), y, 0.34], RED)),
    box([w + 2, 0.7, 0.5], [x, y + h / 2 + 0.42, 0.34], WINE, "cloth"),
    box([w + 2, 0.1, 0.54], [x, y + h / 2 + 0.06, 0.34], GOLD, "metal"),
  ];
};
/** The lower part of a wall, and the gold that runs along the top of it. */
const panels = (wide: number): Piece[] => [
  box([wide, 1.5, 0.12], [0, 0.75, 0.04], "#6a62a4"),
  box([wide, 0.12, 0.2], [0, 1.55, 0.08], GOLD, "metal"),
  ...range(Math.floor(wide / 2)).map((i) =>
    box([1.5, 0.9, 0.06], [(i - (Math.floor(wide / 2) - 1) / 2) * 2, 0.78, 0.12], "#7a72b6"),
  ),
  box([wide, 0.5, 0.4], [0, HIGH - 0.6, 0.2], MARBLE),
  box([wide, 0.14, 0.5], [0, HIGH - 0.9, 0.24], GOLD, "metal"),
];
const candle = ([x, y, z]: Way, high = 0.4): Piece[] => [
  tube([0.12, high, 0.12], [x, y + high / 2, z], "#fff7e2"),
  ball([0.12, 0.22, 0.12], [x, y + high + 0.1, z], "#ffc84a", "glow"),
];
const candles = ([x, y, z]: Way): Piece[] => [
  tube([0.5, 0.1, 0.5], [x, y + 0.05, z], GOLD, "metal"),
  tube([0.12, 1.1, 0.12], [x, y + 0.6, z], GOLD, "metal"),
  box([1.1, 0.09, 0.09], [x, y + 0.86, z], GOLD, "metal"),
  ...[-0.5, 0, 0.5].flatMap((k) => candle([x + k, y + (k ? 0.92 : 1.14), z])),
];

const throne: Piece[] = [
  // Three steps, with the carpet over them.
  ...[0, 1, 2].flatMap((i) => [
    box([9.4 - i * 1.1, 0.3, 2.5 - i * 0.42], [0, 0.15 + i * 0.3, 1.25 - i * 0.21], MARBLE),
    box([9.44 - i * 1.1, 0.07, 0.05], [0, 0.27 + i * 0.3, 2.5 - i * 0.42], GOLD, "metal"),
    box([2.7, 0.32, 0.06], [0, 0.16 + i * 0.3, 2.53 - i * 0.42], RED, "cloth"),
  ]),
  box([2.7, 0.03, 1.7], [0, 0.92, 0.84], RED, "cloth"),
  // The seat.
  box([1.7, 0.75, 1], [0, 1.28, 0.62], GOLD, "metal"),
  box([1.4, 0.2, 0.9], [0, 1.7, 0.68], RED, "cloth"),
  box([1.9, 3, 0.26], [0, 2.8, 0.24], GOLD, "metal"),
  tube([1.9, 0.26, 1.9], [0, 4.3, 0.24], GOLD, "metal", [90, 0, 0]),
  box([1.45, 2.8, 0.1], [0, 2.9, 0.4], RED, "cloth"),
  tube([1.45, 0.1, 1.45], [0, 4.3, 0.4], RED, "cloth", [90, 0, 0]),
  ...[2.5, 3.2, 3.9].flatMap((y) => [-0.4, 0.4].map((x) => diamond(0.1, [x, y, 0.47], GOLD))),
  ...[-0.92, 0.92].flatMap((x) => [
    box([0.24, 0.2, 1], [x, 2.24, 0.66], GOLD, "metal"),
    box([0.2, 0.6, 0.2], [x, 1.9, 1.06], GOLD, "metal"),
    ball([0.34, 0.34, 0.34], [x, 2.4, 1.1], GOLD, "metal"),
  ]),
  ...crest([0, 5.6, 0.34], 0.7),
  // The roof of cloth over it.
  ...drape(5.6, 6.6, [0, 4.1, 0.05], WINE),
  ...[-1, 1].flatMap((s) => [
    ...drape(0.9, 6.4, [s * 2.9, 4.1, 0.7], RED),
    box([0.96, 0.14, 0.6], [s * 2.9, 2.6, 0.72], GOLD, "metal"),
  ]),
  box([7.2, 1.1, 1.5], [0, 7.7, 0.72], RED, "cloth"),
  box([7.4, 0.2, 1.6], [0, 7.14, 0.74], GOLD, "metal"),
  box([7.4, 0.2, 1.6], [0, 8.26, 0.74], GOLD, "metal"),
  ...range(9).map((i) =>
    box([0.56, 0.56, 0.08], [(i - 4) * 0.8, 7.02, 1.44], RED, "cloth", [0, 0, 45]),
  ),
  ...crest([0, 8.4, 1.56], 1.5),
];

const doors: Piece[] = [
  box([7, 8.4, 0.3], [0, 4.2, 0.1], MARBLE),
  ...[-1, 1].flatMap((s) => [
    box([2.8, 7.4, 0.24], [s * 1.44, 3.7, 0.26], WOOD, "wood"),
    ...[2, 5.4].flatMap((y) => [
      box([2.2, 2.9, 0.06], [s * 1.44, y, 0.4], GOLD, "metal"),
      box([2.04, 2.74, 0.08], [s * 1.44, y, 0.41], WINE, "wood"),
      diamond(0.74, [s * 1.44, y, 0.46], GOLD),
      diamond(0.6, [s * 1.44, y, 0.49], RED),
    ]),
    tube([0.14, 1.5, 0.14], [s * 0.26, 3.7, 0.6], GOLD, "metal"),
  ]),
  box([0.12, 7.4, 0.3], [0, 3.7, 0.28], GOLD, "metal"),
  box([7.4, 0.5, 0.6], [0, 8.6, 0.2], GOLD, "metal"),
  ...crest([0, 9.4, 0.4], 0.9),
];

const table: Piece[] = [
  box([4.4, 1.1, 1.5], [0, 0.55, 0], RED, "cloth"),
  box([4.6, 0.12, 1.7], [0, 1.14, 0], MARBLE, "cloth"),
  box([4.5, 0.1, 1.6], [0, 0.98, 0], GOLD, "metal"),
  ...candles([0, 1.2, -0.2]),
  // Fruit in a bowl, a cake, and glasses.
  tube([0.9, 0.16, 0.9], [-1.4, 1.3, 0.1], GOLD, "metal"),
  ...range(7).map((i) =>
    ball(
      [0.32, 0.32, 0.32],
      [
        -1.4 + Math.sin(i * 1.05) * 0.24,
        1.5 + (i === 6 ? 0.24 : 0),
        0.1 + Math.cos(i * 1.05) * 0.24,
      ],
      ["#e23b30", "#f0a02c", "#8cc63f"][i % 3]!,
    ),
  ),
  ...[0, 1, 2].flatMap((i) => [
    tube([1.1 - i * 0.3, 0.3, 1.1 - i * 0.3], [1.4, 1.36 + i * 0.3, 0], "#fff1ea"),
    tube([1.14 - i * 0.3, 0.06, 1.14 - i * 0.3], [1.4, 1.5 + i * 0.3, 0], "#ff8fb0"),
  ]),
  ball([0.2, 0.2, 0.2], [1.4, 2.2, 0], "#d21f34"),
  ...[-0.7, -0.45, 0.62].map((x) => tube([0.16, 0.34, 0.16], [x, 1.38, 0.5], "#ffe08a", "glass")),
];

const chandelier = ([x, y, z]: Way): Piece[] => [
  box([0.07, HIGH - y, 0.07], [x, (HIGH + y) / 2, z], GOLD, "metal"),
  ball([0.7, 0.7, 0.7], [x, y - 0.1, z], GOLD, "metal"),
  ...[
    [2.9, -0.2, 12],
    [1.6, 0.5, 7],
  ].flatMap(([wide, up, many]) => [
    ring([wide!, wide!, 1.3], [x, y + up!, z], GOLD, "metal", [90, 0, 0]),
    ...range(many!).flatMap((i) => {
      const a = (i / many!) * Math.PI * 2;
      const r = wide! * 0.42;
      return candle([x + Math.sin(a) * r, y + up! + 0.04, z + Math.cos(a) * r], 0.3);
    }),
  ]),
];
/** Stones of three colours laid into the floor as a star. */
const star = (z: number): Piece[] => [
  tube([8.6, 0.03, 8.6], [0, 0.012, z], GOLD),
  tube([8.3, 0.03, 8.3], [0, 0.018, z], MARBLE, "tiles"),
  ...range(8).flatMap((i) => {
    const long = i % 2 ? 2.7 : 3.9;
    const a = (i / 8) * 360;
    const [s, c] = [Math.sin((a * Math.PI) / 180), Math.cos((a * Math.PI) / 180)];
    return [
      box([0.92, 0.03, 0.92], [s * 0.9, 0.028, z + c * 0.9], i % 2 ? GOLD : RED, "plastic", [
        0,
        a + 45,
        0,
      ]),
      cone(
        [1.1, long, 0.03],
        [s * (long / 2 + 0.9), 0.03 + (i % 2) * 0.004, z + c * (long / 2 + 0.9)],
        i % 2 ? GOLD : RED,
        "plastic",
        [90, 0, 180 - a],
      ),
    ];
  }),
];

function hall(isNight: boolean): Surroundings {
  const [side, first, step] = [WIDE / 2 - 0.04, 2.6, 6.4];
  const bays = range(5).map((i) => first + i * step);
  // On the walls at the sides x runs along the room, and which way depends on the wall.
  const along = (s: number): Piece[] => [
    ...panels(DEEP + 4),
    ...bays.flatMap((z) => window([s * z, 5], 3, s > 0 ? 6 : 5.4, isNight)),
    ...bays.flatMap((z) => pillar([s * (z + step / 2), 0.3])),
  ];
  const tables: [Way, number][] = [
    [[-9.4, 0, 3.4], 90],
    [[9.4, 0, 4.4], -90],
    [[-9.4, 0, 13], 90],
    [[9.4, 0, 14], -90],
  ];
  return {
    sides: [
      {
        ...{ at: [0, 0, -2.88], turn: 0 },
        pieces: [
          ...panels(WIDE),
          ...throne,
          ...[-1, 1].flatMap((s) => [
            ...window([s * 7.6, 5.2], 3, 6, isNight),
            ...pillar([s * 5, 0.5]),
            ...pillar([s * 10.6, 0.5]),
            ...banner([s * 4.15, 6.3, 0.9]),
          ]),
        ],
      },
      { at: [-side, 0, 0], turn: 90, pieces: along(-1) },
      { at: [side, 0, 0], turn: -90, pieces: [...along(1)] },
      {
        ...{ at: [0, 0, END - 0.04], turn: 180 },
        pieces: [
          ...panels(WIDE),
          ...doors,
          ...[-1, 1].flatMap((s) => [
            ...pillar([s * 4.6, 0.6]),
            ...banner([s * 6.4, 6, 0.1]),
            ...window([s * 9.2, 5], 2.6, 5.4, isNight),
          ]),
          box([6.8, 0.96, 0.16], [0, 7.88, 0.42], GOLD, "metal"),
          box([6.6, 0.76, 0.18], [0, 7.88, 0.43], WINE, "wood"),
          words("LONG LIVE THE QUEEN", 6.2, [0, 7.88, 0.54], "#ffe6a0", "motto", undefined, 0.66),
        ],
      },
    ],
    floor: [
      box([3.3, 0.03, END], [0, 0.02, END / 2 - 0.3], GOLD, "cloth"),
      box([3, 0.03, END], [0, 0.03, END / 2 - 0.3], RED, "cloth"),
      ...star(7.4),
      ...[2, 12, 16, 20, 24].map((z) =>
        box([0.8, 0.03, 0.8], [0, 0.04, z], GOLD, "cloth", [0, 45, 0]),
      ),
      ...([-5.4, 5.4] as const).flatMap((x) =>
        [2.5, 11, 19.5].flatMap((z) => chandelier([x, 7.6, z])),
      ),
    ],
    loose: [
      ...tables.map(([at, turn]): Loose => ({ pieces: table, at, turn, half: 2.3 })),
      ...[-1, 1].map(
        (s): Loose => ({
          ...{
            pieces: candles([0, 0, 0]).map((p) => grown(p, 2)),
            at: [s * 3.5, 0, 0.6],
            half: 0.8,
          },
        }),
      ),
    ],
    lights: [
      { at: [0, 5.4, 1], colour: "#ffc27a", power: 7, reach: 13 },
      { at: [-5.4, 6.4, 10], colour: "#ffb866", power: 6, reach: 14 },
      { at: [5.4, 6.4, 10], colour: "#ffb866", power: 6, reach: 14 },
    ],
  };
}
const grown = (p: Piece, by: number): Piece => ({
  ...p,
  size: p.size.map((n) => n * by) as Way,
  at: p.at.map((n) => n * by) as Way,
});

/** Guests, dressed for a ball. Hair, skin, and size are by chance or as said here. */
const GOWNS: Partial<Person>[] = (
  [
    ["#d86a9c", "#ffe2ee", "#a8326a", "side-braid", "#5a2a16"],
    ["#2f8f7a", "#f0d27a", "#1c5a4c", "bun", "#2a1a14"],
    ["#7f58c8", "#f0d27a", "#4c2f8c", "wavy", "#d9a441"],
    ["#e8b04a", "#fff0c8", "#b8742a", "bun", "#8a2f1c"],
    ["#4f8fe0", "#ffffff", "#24508c", "side-braid", "#e8d9b0"],
  ] as const
).map(([top, trim, legs, hair, hairColour]) => ({
  ...{ look: "painted", outfit: "gown", top, trim, legs, hair, hairColour },
  ...{ beard: "none", hat: "none", extras: ["lashes"] },
}));
const COATS: Partial<Person>[] = (
  [
    ["#2f4f9a", "#f0c24a", "#f3ead8", "slicked", "#e0b050"],
    ["#1f6a56", "#f0c24a", "#22303a", "short", "#e9e4da"],
    ["#6a2a6a", "#f0c24a", "#2a2030", "side-part", "#4a2a18"],
    ["#b8742a", "#fff0c8", "#3a2a20", "curls", "#2a1a14"],
  ] as const
).map(([top, trim, legs, hair, hairColour]) => ({
  ...{ look: "painted", outfit: "uniform", top, trim, legs, hair, hairColour },
  ...{ hat: "none", extras: [] },
}));
const GUARD: Partial<Person> = {
  ...{ look: "painted", outfit: "armour", hat: "helmet", hatColour: "#98a4b8", beard: "none" },
  ...{ top: "#a3262c", trim: "#f0b83c", extras: ["cape"] },
};

/** Small circles of people who talk, on both sides of the carpet. */
const circles: [number, number][] = [
  [-5.6, 4.6],
  [5.8, 4.2],
  [-6, 9.4],
  [6.2, 9],
  [-5.6, 14.4],
  [5.8, 14],
  [-6, 19],
  [6, 19],
];
const guests: Spot[] = circles.flatMap(([x, z], c) =>
  range(4).map((i): Spot => {
    const a = i * 90 + c * 34;
    const [s, k] = [Math.sin((a * Math.PI) / 180), Math.cos((a * Math.PI) / 180)];
    const isGown = (i + c) % 2 === 0;
    const own = (c * 2 + i) % (isGown ? GOWNS.length : COATS.length);
    return {
      ...{ at: [x + s * 1.35, z + k * 1.35], facing: a + 180 },
      doing: (["talk", "listen", "watch", "listen"] as const)[(i + c) % 4]!,
      wears: (isGown ? GOWNS : COATS)[own]!,
    };
  }),
);
const guards: Spot[] = (
  [
    [-4.4, -0.9, 0],
    [4.4, -0.9, 0],
    [-3.4, 28.8, 180],
    [3.4, 28.8, 180],
  ] as const
).map(([x, z, facing]) => ({ at: [x, z], facing, doing: "wait", wears: GUARD }));

export const THRONE_HALL: World = {
  about:
    "a high hall of a palace: a throne on steps at the back wall (its floor at y 0.9, z -2), a red carpet, gold, tall windows, chandeliers, tables with food, great doors far behind at z 30, and a ball with guests and guards. Stand people along the carpet, also far from the throne, at z 8, for a wide view. Words: motto",
  place: {
    ...{ inside: true, ground: "tiles", groundColour: "#c99a86", room: [WIDE, HIGH, DEEP] },
    ...{ wall: "plaster", wallColour: WALL, mood: "ball" },
  },
  crowd: 26,
  spots: [...guards.slice(0, 2), ...guests, ...guards.slice(2)],
  around: hall,
};
