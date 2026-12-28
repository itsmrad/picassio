import {
  ball,
  box,
  cone,
  foliage,
  moved,
  type Piece,
  range,
  type Surroundings,
  spire,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";
import { awning, house, row } from "./houses.ts";
import { hills, lampLight, lampPost, planter, school, seat, stall, townTree } from "./town.ts";

const [CREAM, WOOD, DARK] = ["#fff3dc", "#b8743c", "#6b3f22"];
const GREENS = ["#4fa03c", "#66b04a", "#3f9040", "#7fbf4f"];

/** Grass that stands up, and flowers in it. None grows in the middle. */
export function meadow(
  count: number,
  far: number,
  near = 3.2,
  tones = ["#58a83c", "#6fbf4a", "#4a9636"],
): Piece[] {
  return range(count).flatMap((i): Piece[] => {
    const a = i * 2.39996;
    const r = near + (far - near) * Math.sqrt((i + 0.5) / count);
    const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
    if (i % 7 === 0)
      return [
        box([0.04, 0.34, 0.04], [x, 0.17, z], "#3f8a34"),
        ball(
          [0.26, 0.14, 0.26],
          [x, 0.38, z],
          ["#ffffff", "#ffd23d", "#ff8fb0", "#c08af0"][(i / 7) % 4]!,
        ),
        ball([0.12, 0.12, 0.12], [x, 0.43, z], "#ffb02c"),
      ];
    return [-0.12, 0, 0.13].map((k, n) =>
      cone(
        [0.11, 0.34 + ((i + n) % 3) * 0.12, 0.11],
        [x + k, 0.18, z + ((n * 7 + i) % 3) * 0.06],
        tones[(i + n) % 3]!,
        "plastic",
        [(i * 31) % 22, 0, -k * 130],
      ),
    );
  });
}
/** A wood as seen from its edge: trees behind trees, darker at the back. */
export function woods(z: number, wide: number, tones: string[], back: string): Piece[] {
  const count = Math.round(wide / 3.4);
  return [
    box([wide + 12, 7, 1], [0, 3.5, z - 7], back, "grass"),
    ...range(count).flatMap((i) => {
      const x = (i - (count - 1) / 2) * 3.4 + ((i * 7) % 3) * 0.5;
      const deep = z - (i % 3) * 1.9;
      const high = 0.9 + ((i * 5) % 4) * 0.16;
      const tone = tones[(i * 3) % tones.length]!;
      return [
        tube([0.7, 4 * high, 0.7], [x, 2 * high, deep], "#6b4428", "wood"),
        foliage([4.6 * high, 3.8 * high, 4.4 * high], [x, 5.4 * high, deep], tone, "leaves"),
        foliage(
          [3.2 * high, 2.8 * high, 3.2 * high],
          [x + 0.8, 7.2 * high, deep],
          tones[(i * 3 + 1) % tones.length]!,
          "leaves",
        ),
      ];
    }),
  ];
}
const around = (pieces: (z: number, wide: number) => Piece[], far: number) =>
  [0, 90, -90, 180].map((turn) => {
    const a = (turn * Math.PI) / 180;
    const at: Way = [-Math.sin(a) * far, 0, -Math.cos(a) * far];
    return { pieces: pieces(0, 2 * far), at, turn };
  });

const roofs = (): Piece[] =>
  moved(
    row(
      [
        {
          wide: 6.4,
          pieces: house({
            wide: 6.4,
            floors: 1,
            wall: "#f4c65a",
            roof: "#a8452f",
            isPointed: true,
          }),
        },
        {
          wide: 7,
          pieces: house({ wide: 7, floors: 2, wall: "#7fb4d8", roof: "#3a5f9c", shutters: CREAM }),
        },
        {
          wide: 6.8,
          pieces: house({ wide: 6.8, floors: 1, wall: "#f2a68c", roof: "#7a3f34", timber: true }),
        },
        {
          wide: 6.4,
          pieces: house({
            wide: 6.4,
            floors: 2,
            wall: "#fff0cf",
            roof: "#a8452f",
            isPointed: true,
          }),
        },
      ],
      1.6,
    ),
    [0, 0, -9],
  );

function park(isNight: boolean): Surroundings {
  const posts: Way[] = [
    [-3.4, 0, -5.4],
    [4.4, 0, 6],
  ];
  const trees: [Way, number, number][] = [
    [[-7.4, 0, -3.4], 1.1, 0],
    [[7.8, 0, -4.4], 1.25, 1],
    [[8.4, 0, 5], 1.1, 3],
    [[-8, 0, 7.6], 1.2, 2],
  ];
  return {
    sides: around(
      (z, wide) => [...woods(z, wide, GREENS, "#2f6f34"), ...roofs(), ...hills(-22)],
      15,
    ),
    floor: [
      // A way through it, and a pond.
      ...range(16).map((i) =>
        tube(
          [3.9, 0.04, 2.7],
          [Math.sin(i * 0.42) * 1.2, 0.01, -15 + i * 2.1],
          "#ecd3a0",
          "plaster",
        ),
      ),
      tube([7.6, 0.05, 5.6], [5.4, 0.01, -8.4], "#cbbfa6", "blocks"),
      tube([7, 0.07, 5], [5.4, 0.02, -8.4], "#3fb0e0", "pane"),
      ...range(4).map((i) =>
        tube([0.8, 0.04, 0.8], [3.6 + i * 1.1, 0.07, -7.4 - (i % 2) * 1.6], "#5aa845"),
      ),
      ...[0, 1, 2].flatMap((i) => duck([4.4 + i * 1.1, 0.06, -8.6 + (i % 2) * 0.9], i ? 0.7 : 1)),
    ],
    litter: meadow(420, 15, 2.8),
    loose: [
      ...trees.map(([at, high, i]) => ({ ...townTree(GREENS[i]!, high), at })),
      ...posts.map((at) => ({ pieces: lampPost(isNight), at, half: 0.4 })),
      { pieces: seat, at: [-5, 0, -1], turn: 66, half: 1.5 },
      { pieces: seat, at: [5.2, 0, 1.6], turn: -76, half: 1.5 },
      {
        pieces: stall(
          ["#e0688a", "#fff7ea"],
          ["#ff9fb8", "#fff3dc", "#8fd6c8", "#c98a5a"],
          "ICE CREAM",
          "kiosk",
        ),
        ...{ at: [-4.4, 0, -7.4] as Way, turn: 20, half: 2.4 },
      },
      { pieces: planter("#ffd23d"), at: [3.4, 0, -4.6], half: 1 },
      { pieces: planter("#ff6f91"), at: [-3.6, 0, 5.4], half: 1 },
    ],
    lights: isNight ? posts.map(lampLight) : [],
    birds: isNight ? 0 : 7,
  };
}
const duck = ([x, y, z]: Way, size: number): Piece[] => [
  ball([0.8 * size, 0.5 * size, 0.5 * size], [x, y + 0.18, z], "#fffaf0"),
  ball([0.36 * size, 0.36 * size, 0.36 * size], [x + 0.36 * size, y + 0.5 * size, z], "#fffaf0"),
  box([0.2 * size, 0.08, 0.16], [x + 0.6 * size, y + 0.46 * size, z], "#f0a02c"),
];
export const PARK: World = {
  about:
    "a green park: a way, trees, benches, a pond with ducks, an ice cream stall, people. Word: kiosk",
  place: { ground: "grass", groundColour: "#6fba48", mood: "day" },
  crowd: 9,
  spots: [
    {
      at: [-4.8, -8.3],
      facing: 20,
      doing: "serve",
      wears: { outfit: "apron", top: "#e0688a", trim: CREAM },
    },
    { at: [-2.7, -5.9], facing: 200, doing: "queue", child: true },
    { at: [2.2, -5.2], facing: 140, doing: "watch", child: true },
    { at: [-0.6, -13], facing: 0, doing: "walk", to: [-1.4, -4.6] },
    { at: [-4.9, -1], facing: 66, doing: "read" },
    { at: [5.1, 1.6], facing: -76, doing: "sit" },
    { at: [-1.8, -6.7], facing: 210, doing: "queue" },
    { at: [-4.6, 8.4], facing: 150, doing: "play", child: true },
    { at: [-2.4, 9.4], facing: 210, doing: "play", child: true },
    { at: [1.2, 7.4], facing: 180, doing: "walk", to: [0.8, 14] },
    { at: [4.4, 9.4], facing: 230, doing: "talk" },
    { at: [3, 8.6], facing: 60, doing: "listen" },
  ],
  around: park,
};

const swing: Piece[] = [
  ...[-2.2, 2.2].flatMap((x) => [
    tube([0.16, 4.1, 0.16], [x, 2, 0.8], "#e0392c", "metal", [22, 0, 0]),
    tube([0.16, 4.1, 0.16], [x, 2, -0.8], "#e0392c", "metal", [-22, 0, 0]),
  ]),
  tube([0.18, 4.7, 0.18], [0, 3.84, 0], "#e0392c", "metal", [0, 0, 90]),
  ...[-1.1, 1.1].flatMap((x) => [
    ...[-0.36, 0.36].map((k) => box([0.05, 3, 0.05], [x + k, 2.36, 0], "#d9d9e0", "metal")),
    box([0.9, 0.1, 0.44], [x, 0.86, 0], "#f0b02c"),
  ]),
];
const slide: Piece[] = [
  ...[-0.7, 0.7].flatMap((x) => [-1, 0.4].map((z) => box([0.2, 3.4, 0.2], [x, 1.7, z], "#2f7fd0"))),
  box([1.7, 0.16, 1.7], [0, 1.9, -0.3], "#f0b02c"),
  spire([2.3, 1.2, 2.3], [0, 4, -0.3], "#e0392c", "cloth"),
  box([1.2, 0.12, 3.6], [0, 1.02, 2.1], "#ffd23d", "plastic", [31, 0, 0]),
  ...[-0.62, 0.62].map((x) =>
    box([0.12, 0.36, 3.6], [x, 1.16, 2.1], "#f0852c", "plastic", [31, 0, 0]),
  ),
  ...range(5).map((i) => box([1.2, 0.1, 0.14], [0, 0.3 + i * 0.36, -1.5 + i * 0.08], "#e0392c")),
];
const seesaw: Piece[] = [
  spire([0.9, 0.9, 0.9], [0, 0.45, 0], "#2f7fd0"),
  box([4.4, 0.14, 0.56], [0, 0.9, 0], "#f0b02c", "wood", [0, 0, 11]),
  ...[-1.9, 1.9].map((x) => box([0.1, 0.5, 0.5], [x * 0.86, 1.2 + x * 0.17, 0], "#e0392c")),
];
function playground(): Surroundings {
  const fence = range(17).flatMap((i): Piece[] => [
    box(
      [0.2, 1.3, 0.12],
      [-9 + i * 1.12, 0.65, 0],
      ["#e0392c", "#f0b02c", "#2f7fd0", "#4f9a3f"][i % 4]!,
    ),
    spire(
      [0.24, 0.24, 0.14],
      [-9 + i * 1.12, 1.42, 0],
      ["#e0392c", "#f0b02c", "#2f7fd0", "#4f9a3f"][i % 4]!,
    ),
  ]);
  const rails = [0.4, 0.95].map((y) => box([19, 0.12, 0.08], [0, y, -0.06], CREAM));
  const wood = (z: number, wide: number) => woods(z, wide, GREENS, "#2f6f34");
  const [back, ...others] = around(wood, 15);
  return {
    sides: [
      {
        ...back!,
        pieces: [...school(false), ...hills(-20), ...moved([...fence, ...rails], [0, 0, 5])],
      },
      ...others,
    ],
    floor: [
      tube([15, 0.05, 13], [0, 0, 0], "#e88a5a", "plaster"),
      tube([10.4, 0.07, 9], [0, 0.005, 0.4], "#f6b04a", "plaster"),
      ...range(6).map((i) =>
        box([0.8, 0.09, 0.8], [2.9, 0.01, 3.2 + i * 0.84], i % 2 ? "#fff7ea" : "#4fa8dc"),
      ),
    ],
    litter: meadow(300, 15, 8),
    loose: [
      { pieces: swing, at: [-4.6, 0, -4.6], turn: 16, half: 2.4 },
      { pieces: slide, at: [3.8, 0, -4.8], turn: -24, half: 1.7 },
      { pieces: seesaw, at: [-4.6, 0, 6.8], turn: 40, half: 2 },
      { pieces: seat, at: [6.4, 0, 1.4], turn: -84, half: 1.5 },
      { ...townTree(GREENS[1]!, 1.2), at: [-8.4, 0, 0.6] as Way },
      { ...townTree(GREENS[0]!, 1.1), at: [8.6, 0, -6.4] as Way },
      {
        ...{ at: [5.6, 0, 7.4] as Way, half: 1.8 },
        pieces: [
          ...[-1.6, 1.6].flatMap((k) => [
            box([3.4, 0.3, 0.3], [0, 0.15, k], WOOD, "wood"),
            box([0.3, 0.3, 3.4], [k, 0.15, 0], WOOD, "wood"),
          ]),
          box([3, 0.2, 3], [0, 0.08, 0], "#f3d896", "plaster"),
          cone([1.1, 0.8, 1.1], [0.4, 0.5, -0.3], "#e9c878", "plaster"),
          tube([0.4, 0.4, 0.4], [-0.7, 0.36, 0.5], "#e0392c"),
        ],
      },
    ],
    birds: 6,
  };
}
export const PLAYGROUND: World = {
  about:
    "a playground before a school: swings, a slide, a sandpit, children who play. Word: school",
  place: { ground: "grass", groundColour: "#6fba48", mood: "day" },
  crowd: 9,
  spots: [
    { at: [-2.6, -3.2], facing: 60, doing: "play", child: true },
    { at: [1.4, -4.6], facing: -60, doing: "play", child: true },
    { at: [-0.4, -5.4], facing: 10, doing: "play", child: true },
    { at: [-5.6, -4.3], facing: 16, doing: "sit", child: true, up: 0.28 },
    { at: [6.3, 1.4], facing: -84, doing: "read" },
    { at: [6.4, -1.4], facing: -110, doing: "watch" },
    { at: [4.6, 7], facing: 40, doing: "watch", child: true },
    { at: [-1.4, 8.4], facing: 150, doing: "play", child: true },
    { at: [0.8, 9.2], facing: 200, doing: "play", child: true },
    { at: [5.4, -7.6], facing: 0, doing: "walk", to: [-6, -8] },
  ],
  around: playground,
};

const shelter: Piece[] = [
  ...[-2.2, 2.2].flatMap((x) =>
    [-0.7, 0.8].map((z) => box([0.16, 3.6, 0.16], [x, 1.8, z], "#2b5a8c", "metal")),
  ),
  box([5, 0.22, 2.2], [0, 3.7, 0.05], "#2b5a8c", "metal"),
  box([5, 0.5, 0.12], [0, 3.98, 1.1], "#ffd23d"),
  words("BUS STOP", 3.4, [0, 3.98, 1.18], "#1d3a5c", "stop", undefined, 0.5),
  box([4.2, 2.4, 0.06], [0, 2.1, -0.7], "#cfeaff", "glass"),
  box([3, 0.12, 0.6], [-0.4, 0.55, -0.3], WOOD, "wood"),
  ...[-1.7, 0.9].map((x) => box([0.12, 0.5, 0.5], [x, 0.25, -0.3], "#2b5a8c", "metal")),
  box([1.1, 1.7, 0.1], [1.5, 2, -0.62], CREAM),
  ...range(6).map((i) => box([0.8, 0.06, 0.04], [1.5, 2.6 - i * 0.22, -0.55], "#5a6a80")),
];
const busSign: Piece[] = [
  tube([0.14, 3.8, 0.14], [0, 1.9, 0], "#5a6a80", "metal"),
  tube([1.3, 0.12, 1.3], [0, 3.9, 0.04], "#2f8f5a", "plastic", [90, 0, 0]),
  tube([1.1, 0.14, 1.1], [0, 3.9, 0.06], "#ffd23d", "plastic", [90, 0, 0]),
  words("BUS", 0.9, [0, 3.9, 0.16], "#1d3a5c", "line", undefined, 0.5),
];
function busStop(isNight: boolean): Surroundings {
  const ROAD = -8;
  const shops = row([
    {
      wide: 7,
      pieces: house(
        { wide: 7, floors: 1, wall: "#a7d3b0", roof: "#a8452f", timber: true, flowers: "#ff6f91" },
        isNight,
      ),
    },
    {
      wide: 7.4,
      pieces: house(
        {
          wide: 7.4,
          floors: 2,
          wall: "#fbe6c4",
          roof: "#3a5f9c",
          shop: { name: "cafe", sign: "CAFE", awning: ["#2f8f6a", "#fff7ea"] },
          shutters: "#2f8f6a",
        },
        isNight,
      ),
    },
    {
      wide: 7,
      pieces: house(
        {
          wide: 7,
          floors: 1,
          wall: "#e8785a",
          roof: "#7a3f34",
          isPointed: true,
          shop: { name: "books", sign: "BOOKS", awning: ["#1f6fb0", "#fff7ea"] },
        },
        isNight,
      ),
    },
    {
      wide: 7,
      pieces: house(
        {
          wide: 7,
          floors: 2,
          wall: "#f0c04a",
          roof: "#a8452f",
          shutters: "#b0432c",
          flowers: "#ffffff",
        },
        isNight,
      ),
    },
  ]);
  return {
    sides: [
      { pieces: [...shops, ...hills(-20)], at: [0, 0, ROAD - 5.6], turn: 0 },
      ...around(
        (z, wide) => [
          ...woods(z, wide, ["#e8782a", "#f0a52c", "#8fae3a"], "#7a5a2c"),
          ...hills(-16),
        ],
        15,
      ).slice(1),
    ],
    floor: [
      box([90, 0.04, 7], [0, 0, ROAD], isNight ? "#5a6480" : "#6b7280", "plaster"),
      ...[-1, 1].map((s) => box([90, 0.24, 0.4], [0, 0.08, ROAD + s * 3.6], "#d9d0bd", "blocks")),
      ...range(18).map((i) => box([1.6, 0.05, 0.16], [-34 + i * 4, 0.01, ROAD], "#fff3cf")),
      box([90, 0.2, 2.6], [0, 0.06, ROAD - 5], "#e8dcc2", "paving"),
    ],
    loose: [
      { pieces: shelter, at: [-2.9, 0, -3], turn: 8, half: 2.6 },
      { pieces: busSign, at: [1.9, 0, -3.4], half: 0.5 },
      { pieces: lampPost(isNight), at: [5, 0, -3.4], half: 0.4 },
      { pieces: planter("#ff6f91"), at: [4.6, 0, 0.2], half: 1 },
      { ...townTree("#e8782a", 1), at: [7, 0, -2.6] as Way },
      { ...townTree("#f0a52c", 1.1), at: [-8, 0, 1] as Way },
      { pieces: seat, at: [4, 0, 7.4], turn: 190, half: 1.5 },
      { ...townTree("#d8502c", 1.1), at: [-4, 0, 9.6] as Way },
    ],
    lights: isNight
      ? [lampLight([5, 0, -3.4]), { at: [-2.9, 3.2, -2.4], colour: "#ffe0a0", power: 9, reach: 8 }]
      : [],
    passing: [
      {
        prop: "bus",
        colour: "#e0392c",
        from: [-34, 0, ROAD + 1.7],
        to: [34, 0, ROAD + 1.7],
        speed: 6.5,
        every: 13,
        after: 4.4,
      },
      {
        prop: "car",
        colour: "#2f8fd0",
        from: [34, 0, ROAD - 1.7],
        to: [-34, 0, ROAD - 1.7],
        speed: 7,
        every: 10,
        after: 3,
      },
    ],
    birds: isNight ? 0 : 5,
  };
}
export const BUS_STOP: World = {
  about:
    "a bus stop at a road, people who wait, a bus that passes, shops behind. Words: stop, line, cafe, books",
  place: { ground: "paving", groundColour: "#dfc49a", mood: "day" },
  crowd: 7,
  spots: [
    { at: [-3.9, -3.2], facing: 8, doing: "sit" },
    { at: [-2.6, -3.4], facing: 8, doing: "read" },
    { at: [0.3, -3.2], facing: 190, doing: "wait" },
    { at: [3.1, -2.4], facing: 200, doing: "wait", child: true },
    { at: [-4, -13], facing: 90, doing: "walk", to: [9, -13] },
    { at: [3.9, 7.3], facing: 190, doing: "read" },
    { at: [-1.6, 8.4], facing: 90, doing: "walk", to: [9, 9.4] },
    { at: [-5.6, -1.8], facing: 60, doing: "wait" },
  ],
  around: busStop,
};

const parasol = (tone: string): Piece[] => [
  tube([0.12, 3.6, 0.12], [0, 1.8, 0], CREAM),
  ...range(8).map((i) => {
    const a = (i * Math.PI) / 4;
    return box(
      [1.42, 0.08, 1.6],
      [Math.sin(a) * 0.86, 3.36, Math.cos(a) * 0.86],
      i % 2 ? CREAM : tone,
      "cloth",
      [24, i * 45, 0],
    );
  }),
  ball([0.24, 0.24, 0.24], [0, 3.8, 0], tone),
  box([1.4, 0.06, 2.6], [1.5, 0.04, 0.4], tone, "cloth"),
  box([1, 0.07, 2.6], [1.5, 0.045, 0.4], CREAM, "cloth"),
];
const palm = (lean: number): Piece[] => [
  ...range(7).map((i) =>
    tube(
      [0.52 - i * 0.03, 0.9, 0.52 - i * 0.03],
      [lean * i * i * 0.035, 0.42 + i * 0.82, 0],
      i % 2 ? "#a8743c" : "#8a5a2c",
      "wood",
    ),
  ),
  ...range(8).flatMap((i) => {
    const a = (i * Math.PI) / 4;
    const [x, z] = [Math.sin(a), Math.cos(a)];
    const top = lean * 1.5;
    return [
      box([0.62, 0.07, 1.6], [top + x * 0.8, 6.1, z * 0.8], "#4fa03c", "cloth", [-8, i * 45, 0]),
      box([0.5, 0.07, 1.6], [top + x * 2, 5.62, z * 2], "#66b04a", "cloth", [38, i * 45, 0]),
    ];
  }),
  ...[0, 2.1, 4.2].map((a) =>
    ball([0.4, 0.4, 0.4], [lean * 1.5 + Math.sin(a) * 0.3, 5.7, Math.cos(a) * 0.3], "#7a4a24"),
  ),
];
function beach(): Surroundings {
  const dunes = (z: number): Piece[] =>
    range(7).flatMap((i) => [
      ball([12, 3 + (i % 3), 7], [-30 + i * 10, 0, z - 2 - (i % 2) * 3], "#ecd09a", "plaster"),
      ...range(3).map((k) =>
        cone(
          [0.7, 1.5, 0.7],
          [-31 + i * 10 + k * 1.3, 1.9 + (i % 3) * 0.4, z - 1],
          "#8fae4a",
          "cloth",
          [0, 0, (k - 1) * 14],
        ),
      ),
    ]);
  const hut = [
    ...house({
      wide: 5,
      floors: 0,
      wall: "#ffffff",
      roof: "#2f8fd0",
      isPointed: true,
      door: "#2f8fd0",
    }),
    ...awning(3, ["#2f8fd0", "#fff7ea"], [0, 3.6, 0]),
  ];
  return {
    sides: [
      {
        ...{ at: [0, 0, -7], turn: 0 },
        pieces: [
          box([160, 0.1, 60], [0, 0.04, -30.4], "#1f8fcf", "plastic"),
          box([160, 0.12, 9], [0, 0.05, -4.6], "#3fb8dc", "plastic"),
          box([160, 0.14, 2.4], [0, 0.06, -0.9], "#8fe0e6", "plastic"),
          ...range(26).map((i) =>
            ball([3.8, 0.3, 0.8], [-40 + i * 3.2, 0.06, 0.3 + (i % 3) * 0.24], "#ffffff", "snow"),
          ),
          ...range(16).map((i) =>
            box(
              [3.4 + (i % 3), 0.06, 0.2],
              [-34 + ((i * 17) % 68), 0.13, -5 - i * 2.2],
              "#eafaff",
              "snow",
            ),
          ),
          // A boat, and an island with a light.
          box([4.4, 0.9, 1.6], [-9, 0.6, -20], "#e0392c", "wood"),
          tube([0.14, 6, 0.14], [-9, 3.6, -20], CREAM),
          { ...spire([3.4, 4.6, 0.1], [-8, 3.8, -20], "#fff7ea", "cloth") },
          ball([15, 5, 8], [9, 0, -34], "#5a9a4a", "grass"),
          ...range(4).map((i) =>
            tube(
              [1.9 - i * 0.2, 1.8, 1.9 - i * 0.2],
              [9, 3.2 + i * 1.8, -34],
              i % 2 ? "#fff7ea" : "#e0392c",
            ),
          ),
          tube([1.5, 1, 1.5], [9, 10, -34], "#ffe08a", "glow"),
          spire([2, 1.2, 2], [9, 11.1, -34], "#e0392c"),
        ],
      },
      ...[90, -90].map((turn) => ({
        pieces: dunes(0),
        at: [turn > 0 ? -15 : 15, 0, 6] as Way,
        turn,
      })),
      {
        pieces: [...dunes(0), ...moved(hut, [-3.4, 0, 1.4]), ...moved(hut, [3.6, 0, 1.4])],
        at: [0, 0, 14],
        turn: 180,
      },
    ],
    floor: range(24).map((i) =>
      ball(
        [0.3, 0.1, 0.24],
        [Math.sin(i * 2.4) * (3 + i * 0.36), 0.03, Math.cos(i * 2.4) * (3 + i * 0.36) + 1],
        ["#ffd9c0", "#fff7ea", "#f0a58a"][i % 3]!,
      ),
    ),
    loose: [
      { pieces: parasol("#e0392c"), at: [-3.7, 0, -3], half: 1.6 },
      { pieces: parasol("#2f8fd0"), at: [4.6, 0, -3.8], half: 1.6 },
      { pieces: parasol("#f0b02c"), at: [-4.6, 0, 6.8], half: 1.6 },
      { pieces: palm(1), at: [6.6, 0, -1.2], half: 0.8 },
      { pieces: palm(-1), at: [-7, 0, 0.4], half: 0.8 },
      { pieces: palm(1), at: [5.6, 0, 8], half: 0.8 },
      {
        ...{ at: [2.4, 0, -3.6] as Way, half: 0.9 },
        pieces: [
          box([1.5, 0.7, 1.1], [0, 0.35, 0], "#e6c27a", "plaster"),
          ...[-0.7, 0.7].flatMap((x) =>
            [-0.5, 0.5].flatMap((z) => [
              tube([0.44, 1, 0.44], [x, 0.5, z], "#e6c27a", "plaster"),
              cone([0.52, 0.44, 0.52], [x, 1.2, z], "#e6c27a", "plaster"),
            ]),
          ),
          box([0.04, 0.6, 0.04], [0, 1, 0], WOOD),
          box([0.34, 0.22, 0.03], [0.18, 1.2, 0], "#e0392c", "cloth"),
        ],
      },
    ],
    birds: 8,
  };
}
export const BEACH: World = {
  about: "sand and sea by day: parasols, palms, a sand castle, a lighthouse far out, people",
  place: { ground: "sand", groundColour: "#f3d79a", mood: "day" },
  crowd: 7,
  spots: [
    { at: [1.2, -4.2], facing: 80, doing: "play", child: true },
    { at: [3.6, -4.9], facing: 300, doing: "watch", child: true },
    { at: [-9, -6.1], facing: 90, doing: "walk", to: [9, -6.2] },
    { at: [-2.2, -2.6], facing: 170, doing: "sit", up: -0.42 },
    { at: [-0.9, -6], facing: 180, doing: "watch" },
    { at: [-3.1, 7.2], facing: 160, doing: "sit", up: -0.42 },
    { at: [1.4, 9], facing: 200, doing: "play", child: true },
    { at: [-0.6, 9.8], facing: 150, doing: "play", child: true },
    { at: [6.4, 5], facing: 260, doing: "talk" },
  ],
  around: beach,
};

const log: Piece[] = [
  tube([0.9, 3, 0.9], [0, 0.42, 0], "#7a4f2c", "wood", [0, 0, 90]),
  ...[-1.51, 1.51].map((x) =>
    tube([0.76, 0.05, 0.76], [x, 0.42, 0], "#e0b67a", "wood", [0, 0, 90]),
  ),
  foliage([0.9, 0.4, 0.8], [0.4, 0.86, 0], "#5aa03c", "leaves"),
];
const post = (text: string, name: string): Piece[] => [
  tube([0.26, 3, 0.26], [0, 1.5, 0], DARK, "wood"),
  box([2.3, 0.74, 0.14], [0.3, 2.5, 0.16], WOOD, "wood", [0, 0, -3]),
  words(text, 2, [0.3, 2.5, 0.25], "#fff7e6", name, [0, 0, -3], 0.6),
];
const mushroom = (size: number): Piece[] => [
  tube([0.3 * size, 0.5 * size, 0.3 * size], [0, 0.25 * size, 0], "#fff0d8"),
  ball([0.95 * size, 0.6 * size, 0.95 * size], [0, 0.58 * size, 0], "#e0392c"),
  ...range(5).map((i) =>
    ball(
      [0.16 * size, 0.1 * size, 0.16 * size],
      [Math.sin(i * 1.26) * 0.28 * size, 0.8 * size, Math.cos(i * 1.26) * 0.28 * size],
      "#fff7ea",
    ),
  ),
];
function forestEdge(isNight: boolean): Surroundings {
  const tones = isNight
    ? ["#2f6a58", "#2a5f5a", "#3a7a5a"]
    : ["#3f8a3a", "#5aa03c", "#d8923a", "#4a9440"];
  return {
    sides: around(
      (z, wide) => [
        ...woods(z, wide, tones, isNight ? "#12302f" : "#1f4a2c"),
        ...moved(woods(0, wide, tones, "#1f4a2c"), [1.4, 0, -4.4]),
      ],
      11.5,
    ),
    floor: [
      ...range(14).map((i) =>
        tube(
          [3.2, 0.04, 2.6],
          [Math.sin(i * 0.5) * 1.3, 0.01, -13 + i * 2],
          isNight ? "#6a6a5c" : "#d9b67a",
          "plaster",
        ),
      ),
    ],
    litter: meadow(460, 12, 2.6, isNight ? ["#3a7a5a", "#2f6a50", "#4a8a60"] : undefined),
    loose: [
      { ...townTree(tones[0]!, 1.35), at: [-6, 0, -5] as Way },
      { ...townTree(tones[2]!, 1.5), at: [6.4, 0, -5.4] as Way },
      { ...townTree(tones[1]!, 1.3), at: [-7, 0, 4.4] as Way },
      { ...townTree(tones[0]!, 1.4), at: [6.6, 0, 6] as Way },
      { pieces: log, at: [-3.6, 0, -2.2], turn: 24, half: 1.6 },
      { pieces: post("DARK FOREST", "sign"), at: [2.7, 0, -3], turn: -14, half: 1 },
      {
        pieces: [...mushroom(1), ...moved(mushroom(0.6), [0.7, 0, 0.3])],
        at: [4, 0, 0.2],
        half: 0.6,
      },
      { pieces: mushroom(0.8), at: [-4.8, 0, 0.6], half: 0.5 },
      { pieces: mushroom(1), at: [-3.4, 0, 6.4], half: 0.5 },
    ],
    birds: isNight ? 0 : 5,
  };
}
export const FOREST_EDGE: World = {
  about:
    "where the meadow ends and the wood begins: old trees, a path, a log, mushrooms, a sign. Word: sign",
  place: { ground: "grass", groundColour: "#6aae44", mood: "golden" },
  crowd: 1,
  spots: [
    { at: [-0.4, -10], facing: 0, doing: "walk", to: [0.8, -4.6], wears: { extras: ["backpack"] } },
    { at: [-3.7, -2.4], facing: 24, doing: "sit" },
    { at: [1, 6.6], facing: 180, doing: "walk", to: [-0.4, 11] },
  ],
  around: forestEdge,
};
