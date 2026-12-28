import type { Person } from "../schema.ts";
import {
  ball,
  box,
  cone,
  type Loose,
  type Piece,
  range,
  ring,
  type SideOf,
  type Spot,
  type Surroundings,
  spire,
  tube,
  type Way,
  type World,
} from "./blocks.ts";

/** Cold places at the edge of a kingdom: a camp of an army, and a gate that is higher than ten people. */

const [SNOW, SHADE] = ["#e6eeff", "#a9bde6"];
const [STONE, IRON, GOLD, BRONZE] = ["#574f63", "#1c2338", "#d8a63c", "#80602f"];
const [MOSS, BARK] = ["#3f7a4a", "#1d1c28"];

/** Sharp rocks behind each other, white where snow stays. */
const crags = (wide: number, high: number, tones: [string, string], isWhite: boolean): Piece[] =>
  range(9).flatMap((i): Piece[] => {
    const x = (i - 4) * (wide / 8);
    const tall = high * (0.62 + ((i * 5) % 4) * 0.16);
    const deep = -((i * 3) % 4) * 2.4;
    const w = 5.4 + ((i * 7) % 3) * 1.5;
    return [
      spire([w, tall, w], [x, tall / 2, deep], tones[i % 2]!, "stone", [0, 24 + i * 17, 0]),
      spire(
        [w * 0.6, tall * 0.72, w * 0.6],
        [x + w * 0.44, tall * 0.36, deep + 1.4],
        tones[(i + 1) % 2]!,
        "stone",
        [0, 50 + i * 31, 0],
      ),
      ...(isWhite
        ? [
            spire([w * 0.45, tall * 0.42, w * 0.45], [x, tall * 0.805, deep], SNOW, "snow", [
              0,
              24 + i * 17,
              0,
            ]),
          ]
        : []),
    ];
  });
const around = (pieces: Piece[], far: number, turns = [0, 90, -90, 180]): SideOf[] =>
  turns.map((turn) => {
    const a = (turn * Math.PI) / 180;
    return { pieces, at: [-Math.sin(a) * far, 0, -Math.cos(a) * far] as Way, turn };
  });

/** A tree without leaves: a trunk that bends, and branches that part twice. */
const bareTree = (seed: number, high = 5.4): Piece[] => {
  const lean = ((seed * 7) % 5) - 2;
  return [
    tube([0.44, high * 0.5, 0.44], [0, high * 0.25, 0], BARK, "wood", [0, 0, lean * 2]),
    ...range(6).flatMap((i): Piece[] => {
      const a = (i * 137 + seed * 40) * (Math.PI / 180);
      const y = high * (0.4 + i * 0.055);
      const long = high * (0.5 - i * 0.035);
      const tilt = 32 + ((i * 11 + seed) % 4) * 7;
      const [s, c] = [Math.sin(a), Math.cos(a)];
      const out = Math.sin((tilt * Math.PI) / 180) * long;
      const up = Math.cos((tilt * Math.PI) / 180) * long;
      const turn: Way = [tilt * c, 0, -tilt * s];
      return [
        tube([0.17, long, 0.17], [(s * out) / 2, y + up / 2, (c * out) / 2], BARK, "wood", turn),
        cone(
          [0.11, long * 0.8, 0.11],
          [s * out * 0.98 + c * 0.24, y + up * 1.12, c * out * 0.98 - s * 0.24],
          BARK,
          "wood",
          [turn[0] * 0.4 - s * 26, 0, turn[2] * 0.4 - c * 26],
        ),
        cone(
          [0.11, long * 0.7, 0.11],
          [s * out * 1.08 - c * 0.22, y + up * 1.02, c * out * 1.08 + s * 0.22],
          BARK,
          "wood",
          [turn[0] * 1.3 + s * 22, 0, turn[2] * 1.3 + c * 22],
        ),
      ];
    }),
  ];
};
const drifts = (count: number, near: number, far: number): Piece[] =>
  range(count).map((i) => {
    const a = i * 2.39996;
    const r = near + (far - near) * Math.sqrt((i + 0.5) / count);
    const w = 2.4 + ((i * 13) % 7) * 0.5;
    return ball(
      [w, 0.5 + (i % 3) * 0.24, w * 0.8],
      [Math.sin(a) * r, 0, Math.cos(a) * r],
      i % 3 ? SNOW : SHADE,
      "snow",
    );
  });

/** The sign of this kingdom: a sun with eight rays. */
const sun = ([x, y, z]: Way, size: number): Piece[] => [
  ring([1.3 * size, 1.3 * size, size], [x, y, z], GOLD, "metal"),
  ball([0.6 * size, 0.6 * size, 0.2], [x, y, z], GOLD, "metal"),
  ...range(8).map((i) => {
    const a = (i / 8) * Math.PI * 2;
    const r = 0.9 * size;
    return cone(
      [0.24 * size, 0.4 * size, 0.1],
      [x + Math.sin(a) * r, y + Math.cos(a) * r, z],
      GOLD,
      "metal",
      [0, 0, -i * 45],
    );
  }),
];
const standard: Piece[] = [
  tube([0.12, 6.4, 0.12], [0, 3.2, 0], "#6b4a30", "wood"),
  cone([0.26, 0.6, 0.26], [0, 6.7, 0], GOLD, "metal"),
  tube([0.1, 2, 0.1], [0, 6, 0.1], GOLD, "metal", [0, 0, 90]),
  box([1.8, 2.7, 0.07], [0, 4.6, 0.14], MOSS, "cloth"),
  box([1.27, 1.27, 0.065], [0, 3.26, 0.14], MOSS, "cloth", [0, 0, 45]),
  ...[-0.84, 0.84].map((x) => box([0.09, 2.7, 0.09], [x, 4.6, 0.15], GOLD, "metal")),
  ...sun([0, 4.7, 0.2], 0.8),
];
const fire: Piece[] = [
  ...range(8).map((i) =>
    ball(
      [0.44, 0.34, 0.44],
      [Math.sin(i * 0.785) * 0.8, 0.12, Math.cos(i * 0.785) * 0.8],
      "#59607a",
      "stone",
    ),
  ),
  ...[0, 60, 120].map((a) => tube([0.22, 1.3, 0.22], [0, 0.28, 0], BARK, "wood", [90, a, 0])),
  cone([0.8, 1.2, 0.8], [0, 0.8, 0], "#ff7a1f", "glow"),
  cone([0.46, 0.9, 0.46], [0.08, 0.72, 0.1], "#ffd24a", "glow"),
];
const tent: Piece[] = [
  { shape: "roof", size: [4.4, 3.4, 5], at: [0, 1.76, 0], colour: "#c98a3a", material: "cloth" },
  { shape: "gable", size: [3.9, 3, 0.1], at: [0, 1.5, 2.3], colour: "#6b4520", material: "cloth" },
  tube([0.14, 4, 0.14], [0, 2, 2.4], "#6b4a30", "wood"),
  ball([0.3, 0.3, 0.3], [0, 4.1, 2.4], GOLD, "metal"),
];

const SOLDIER: Partial<Person> = {
  ...{ look: "painted", outfit: "armour", hat: "helmet", hatColour: "#94805a", beard: "none" },
  ...{ top: MOSS, trim: "#ece0c0", hair: "short", extras: ["cape", "fur"] },
};
/** Rows of soldiers on both sides of a way that stays free. They look at who leads them. */
const ranks = (rows: number, first: number, facing: number): Spot[] =>
  range(rows).flatMap((row) =>
    [-3.4, 3.4, -5.1, 5.1, -6.8, 6.8].map(
      (x): Spot => ({
        ...{ at: [x + (row % 2 ? 0.3 : -0.3), first - row * 1.9], facing },
        ...{ doing: "wait", wears: SOLDIER },
      }),
    ),
  );

function camp(isNight: boolean): Surroundings {
  const rocks: [string, string] = isNight ? ["#2b3558", "#36426a"] : ["#6d7ea8", "#8493ba"];
  const trees: [Way, number][] = [
    [[-9.6, 0, 4.4], 1],
    [[10, 0, 5.6], 2],
    [[-11, 0, -2], 3],
  ];
  return {
    sides: around(crags(46, 15, rocks, true), 25),
    floor: [
      // Ice that shines through where many feet went.
      ...range(9).map((i) =>
        tube([2.6, 0.03, 1.9], [Math.sin(i * 1.7) * 0.8, 0.012, 9 - i * 3.4], "#c4d8ff", "glass"),
      ),
    ],
    litter: drifts(90, 9.6, 30),
    loose: [
      ...[-8.6, 8.6].flatMap((x) =>
        [1, -5, -11].map((z): Loose => ({ pieces: standard, at: [x, 0, z], half: 1.1 })),
      ),
      { pieces: tent, at: [-12, 0, -8], turn: 40, half: 3 },
      { pieces: tent, at: [12.4, 0, -7], turn: -40, half: 3 },
      { pieces: fire, at: [-4.6, 0, 4.6], half: 1 },
      { pieces: fire, at: [4.8, 0, 5.2], half: 1 },
      ...trees.map(([at, seed]): Loose => ({ pieces: bareTree(seed), at, half: 1.2 })),
    ],
    lights: [
      { at: [-4.6, 1.2, 4.6], colour: "#ff9a4a", power: 7, reach: 9, flame: true },
      { at: [4.8, 1.2, 5.2], colour: "#ff9a4a", power: 7, reach: 9, flame: true },
    ],
  };
}
export const WAR_CAMP: World = {
  about:
    "an army in the snow under high rocks: 36 soldiers in rows behind whoever stands in the middle, banners, tents, two fires. For a hero before their army, from the front and low. mood blood-sky makes it a battle",
  place: { ground: "snow", mood: "moonlight", weather: "snow" },
  crowd: 36,
  spots: ranks(6, -3.2, 0),
  around: camp,
};

const wing = (s: number): Piece[] => [
  box([3.5, 11, 0.4], [s * 1.78, 5.5, 0], "#2f5f58", "wood"),
  ...range(8).map((i) => box([3.5, 0.2, 0.5], [s * 1.78, 0.8 + i * 1.4, 0], BRONZE, "metal")),
  ...[0.16, 1.2, 2.3, 3.4].map((x) => box([0.18, 11, 0.5], [s * x, 5.5, 0], BRONZE, "metal")),
  ...range(8).flatMap((i) =>
    [0.16, 1.2, 2.3, 3.4].map((x) =>
      ball([0.26, 0.26, 0.2], [s * x, 0.8 + i * 1.4, 0.28], "#c9a25a", "metal"),
    ),
  ),
  box([0.26, 2.6, 0.3], [s * 0.62, 3.6, 0.46], GOLD, "metal"),
];
const wall = (isOpen: boolean): Piece[] => [
  ...[-1, 1].flatMap((s) => [
    box([16, 13, 2.4], [s * 12.6, 6.5, -0.4], STONE, "blocks"),
    box([2.6, 15.4, 3.4], [s * 5, 7.7, 0], "#665d72", "blocks"),
    box([3, 0.7, 3.8], [s * 5, 15.6, 0], IRON, "stone"),
    box([2.9, 0.3, 3.7], [s * 5, 16.08, 0], SNOW, "snow"),
    ...range(6).map((i) =>
      box([1.3, 1.2, 2.5], [s * (7.4 + i * 2.3), 13.5, -0.4], STONE, "blocks"),
    ),
    box([16, 0.24, 2.6], [s * 12.6, 13.04, -0.4], SNOW, "snow"),
    // A lamp on each side, so that the gate is seen at night.
    box([0.5, 0.9, 0.5], [s * 5, 4.6, 2], IRON, "metal"),
    ball([0.42, 0.6, 0.42], [s * 5, 4.6, 2.1], "#ffb84a", "glow"),
  ]),
  box([9, 2.6, 3], [0, 13.2, 0], "#665d72", "blocks"),
  box([9.4, 0.3, 3.4], [0, 14.6, 0], SNOW, "snow"),
  ...sun([0, 13.2, 1.6], 1.3),
  ...range(11).map((i) =>
    cone(
      [0.3, 0.7 + ((i * 5) % 4) * 0.35, 0.3],
      [(i - 5) * 0.72, 11.6 - ((i * 5) % 4) * 0.17, 1.3],
      "#bcd6ff",
      "glass",
      [180, 0, 0],
    ),
  ),
  ...(isOpen ? [] : [wing(-1), wing(1)].flat()),
];
function gate(): Surroundings {
  const trees: [Way, number][] = [
    [[-5.6, 0, -2.6], 1],
    [[6, 0, -3.4], 2],
    [[-7.4, 0, 3.6], 3],
    [[7.8, 0, 4.4], 4],
    [[-6.4, 0, 10], 5],
    [[7, 0, 11], 6],
  ];
  return {
    sides: [
      { pieces: wall(false), at: [0, 0, -8], turn: 0 },
      ...around(crags(46, 13, ["#222b4a", "#2c3759"], true), 23, [90, -90, 180]),
    ],
    floor: range(26).map((i) =>
      box(
        [1.7 + (i % 3) * 0.3, 0.06, 1.2],
        [((i % 3) - 1) * 1.9, 0.02, -6.4 + Math.floor(i / 3) * 1.7 + (i % 2) * 0.2],
        i % 2 ? "#4d5b80" : "#5b6a92",
        "stone",
        [0, ((i * 13) % 9) - 4, 0],
      ),
    ),
    litter: drifts(110, 4.6, 24),
    loose: trees.map(([at, seed]): Loose => ({ pieces: bareTree(seed, 6.4), at, half: 1.2 })),
    lights: [
      { at: [-5, 4.6, -5.4], colour: "#ffb45a", power: 7, reach: 9, flame: true },
      { at: [5, 4.6, -5.4], colour: "#ffb45a", power: 7, reach: 9, flame: true },
    ],
  };
}
export const WINTER_GATE: World = {
  about:
    "a gate 11 blocks high in a wall at z -8, shut, between towers in deep snow at night: green wood and bronze, icicles, two lamps, bare trees, a stone path that leads to it. For a wide view stand people at z 3 with their backs to us",
  place: { ground: "snow", mood: "moonlight", weather: "snow" },
  crowd: 0,
  spots: [],
  around: gate,
};
