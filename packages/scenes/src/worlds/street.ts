import {
  box,
  moved,
  type Piece,
  range,
  type Spot,
  type Surroundings,
  tube,
  type Way,
  type World,
  words,
} from "./blocks.ts";
import { type House, hall, house, row } from "./houses.ts";
import { fallen, hills, lampLight, lampPost, planter, seat, townTree } from "./town.ts";

/** A street with shops that goes away from the viewer, to the town hall at its end. */
const [EDGE, PATH, CROSS] = [8.6, 4.6, -21];

const shopRow = (houses: House[], night: boolean) =>
  row(houses.map((it) => ({ wide: it.wide, pieces: house(it, night) })));
const LEFT: House[] = [
  { wide: 7, floors: 1, wall: "#f2a68c", roof: "#3a5f9c", shutters: "#fff3dc", flowers: "#ffd23d" },
  {
    ...{ wide: 7.4, floors: 2, wall: "#fbe6c4", roof: "#a8452f", timber: true, flowers: "#ff6f91" },
    shop: { name: "bakery", sign: "BAKERY", awning: ["#d8402c", "#fff7ea"] },
  },
  {
    ...{ wide: 7, floors: 1, wall: "#6fb0c8", roof: "#7a3f34", isPointed: true },
    shop: { name: "sweets", sign: "SWEETS", awning: ["#e0688a", "#fff7ea"], door: "#8a2f5a" },
  },
  {
    ...{ wide: 7.2, floors: 2, wall: "#f0c04a", roof: "#3a5f9c", shutters: "#2f7f6f" },
    shop: { name: "books", sign: "BOOKS", awning: ["#1f6fb0", "#fff7ea"], door: "#1c4f80" },
  },
  { wide: 7, floors: 1, wall: "#a7d3b0", roof: "#a8452f", timber: true, flowers: "#ffffff" },
];
const RIGHT: House[] = [
  { wide: 7, floors: 1, wall: "#8fb9dc", roof: "#a8452f", timber: true, flowers: "#ff6f91" },
  {
    ...{
      wide: 7.4,
      floors: 1,
      wall: "#c95f45",
      surface: "brick",
      roof: "#3a5f9c",
      isPointed: true,
    },
    shop: { name: "cafe", sign: "CAFE", awning: ["#2f8f6a", "#fff7ea"], door: "#1f5a44" },
  },
  {
    ...{ wide: 7, floors: 2, wall: "#f7d9a0", roof: "#7a3f34", shutters: "#b0432c" },
    shop: { name: "toys", sign: "TOYS", awning: ["#e0a100", "#fff7ea"], door: "#b0432c" },
  },
  {
    ...{ wide: 7.2, floors: 1, wall: "#e8785a", roof: "#a8452f", timber: true },
    shop: { name: "flowers", sign: "FLOWERS", awning: ["#4d9a3e", "#fff7ea"] },
  },
  { wide: 7, floors: 2, wall: "#fff0cf", roof: "#3a5f9c", shutters: "#2f5f8f", isPointed: true },
];

/** Hangs out over the path, so that it is read along the street. */
const hanging = (text: string, name: string, tone: string): Piece[] => [
  box([0.1, 0.1, 1.7], [0, 5.1, 0.85], "#20344a", "metal"),
  box([0.14, 1.05, 1.5], [0, 4.4, 0.95], tone, "wood"),
  words(text, 1.36, [0.08, 4.4, 0.95], "#fff7e6", name, [0, 90, 0]),
  words(text, 1.36, [-0.08, 4.4, 0.95], "#fff7e6", name, [0, -90, 0]),
];
const crossing = (z: number) =>
  range(7).map((i) => box([0.66, 0.05, 2.4], [-3.3 + i * 1.1, 0.03, z], "#fff7ea"));

function street(night: boolean): Surroundings {
  const posts: Way[] = [
    [-5.2, 0, -4.6],
    [5.2, 0, -9.5],
    [-5.2, 0, -14.5],
    [5.2, 0, 4.6],
    [-5.2, 0, 9.5],
  ];
  const tones = ["#e8782a", "#f0a52c", "#d8502c"];
  return {
    sides: [
      {
        pieces: [...moved(hall(night), [0, 0, -8]), ...hills(-26)],
        ...{ at: [0, 0, CROSS - 3], turn: 0 },
      },
      {
        pieces: [
          ...shopRow(LEFT, night),
          ...moved(hanging("SWEETS", "sweets", "#c8406a"), [1.9, 0, 0]),
          ...moved(hanging("BOOKS", "books", "#1c4f80"), [9.2, 0, 0]),
          ...hills(-20),
        ],
        ...{ at: [-EDGE, 0, 1.5], turn: 90 },
      },
      {
        pieces: [
          ...shopRow(RIGHT, night),
          ...moved(hanging("TOYS", "toys", "#b0432c"), [-1.9, 0, 0]),
          ...moved(hanging("CAFE", "cafe", "#1f5a44"), [-9.2, 0, 0]),
          ...hills(-20),
        ],
        ...{ at: [EDGE, 0, 1.5], turn: -90 },
      },
      {
        pieces: [...shopRow([RIGHT[2]!, LEFT[1]!, RIGHT[0]!, LEFT[3]!], night), ...hills(-20)],
        ...{ at: [0, 0, 23], turn: 180 },
      },
    ],
    floor: [
      box([PATH * 2, 0.03, 80], [0, 0, 0], night ? "#3f4656" : "#5d6470", "plaster"),
      box([80, 0.034, 6], [0, 0, CROSS + 2], night ? "#3f4656" : "#5d6470", "plaster"),
      ...[-1, 1].map((s) => box([0.4, 0.26, 41], [s * PATH, 0.06, 2.2], "#d9d0bd", "blocks")),
      ...range(9).map((i) => box([0.16, 0.04, 1.6], [0, 0.02, -15 + i * 4.4], "#fff3cf")),
      ...crossing(-6.4),
      ...moved(fallen(110, 12), [0, 0, -1]),
    ],
    loose: [
      ...posts.map((at) => ({ pieces: lampPost(night), at, half: 0.4 })),
      ...(
        [
          [-5.9, 0, -9.6],
          [5.9, 0, -14.6],
          [5.9, 0, 9.6],
          [-5.9, 0, 14],
        ] as Way[]
      ).map((at, i) => ({ ...townTree(tones[i % 3]!, 0.86), at })),
      { pieces: seat, at: [-7.4, 0, -6.2], turn: 90, half: 1.5 },
      { pieces: seat, at: [7.4, 0, 1.6], turn: -90, half: 1.5 },
      { pieces: planter("#ffd23d"), at: [6.6, 0, -4.6], half: 1 },
      { pieces: planter("#ff6f91"), at: [-6.4, 0, 3.6], half: 1 },
      { pieces: menuBoard("SOUP TODAY", "menu"), at: [6.2, 0, -7.2], turn: -50, half: 0.7 },
    ],
    lights: night
      ? [
          ...posts.map(lampLight),
          // What falls out of the shop windows.
          ...([-1, 1] as const).flatMap((s) =>
            [-9, -2, 5].map((z) => ({
              ...{ at: [s * 7.4, 2, z] as Way, colour: "#ff9a40", power: 7, reach: 8 },
            })),
          ),
        ]
      : [],
    passing: [
      {
        ...{ prop: "car", colour: "#e0392c", speed: 7, every: 8, after: 2 },
        ...{ from: [-26, 0, CROSS + 3.4] as Way, to: [26, 0, CROSS + 3.4] as Way },
      },
      {
        ...{ prop: "car", colour: "#f0b02c", speed: 6, every: 10, after: 5 },
        ...{ from: [26, 0, CROSS + 0.6] as Way, to: [-26, 0, CROSS + 0.6] as Way },
      },
    ],
    birds: night ? 0 : 6,
  };
}
export const menuBoard = (text: string, name: string): Piece[] => [
  box([1.3, 1.9, 0.1], [0, 1, 0.16], "#8a5733", "wood", [-9, 0, 0]),
  box([1.1, 1.6, 0.1], [0, 1.03, 0.2], "#23443a", "plaster", [-9, 0, 0]),
  box([1.3, 1.9, 0.1], [0, 1, -0.16], "#8a5733", "wood", [9, 0, 0]),
  words(text, 1, [0, 1.1, 0.27], "#fff7e6", name, [-9, 0, 0]),
  tube([0.06, 0.06, 0.06], [0, 1.95, 0], "#20344a", "metal"),
];

const PEOPLE: Spot[] = [
  { at: [-6.6, -2.4], facing: 100, doing: "talk" },
  { at: [-5.2, -2.1], facing: -80, doing: "listen" },
  { at: [6.2, -16], facing: 0, doing: "walk", to: [6.3, 14] },
  { at: [3.2, -6.4], facing: 90, doing: "walk", to: [-5.4, -6.4] },
  { at: [7.1, -1.2], facing: 90, doing: "watch", child: true },
  { at: [-7.2, -6.2], facing: 90, doing: "read" },
  { at: [1.8, -11.4], facing: 200, doing: "talk" },
  { at: [0.4, -11.8], facing: 80, doing: "listen" },
  { at: [-6.3, 13], facing: 0, doing: "walk", to: [-6.8, -17] },
  { at: [7.2, 1.6], facing: -90, doing: "sit" },
  {
    ...{ at: [6.3, -3.1], facing: -120, doing: "sweep", holds: "broom" },
    wears: { outfit: "apron", top: "#2f8f6a", trim: "#f6ecd6" },
  },
  { at: [-1.4, 11.6], facing: 170, doing: "talk" },
  { at: [0.4, 12], facing: 230, doing: "listen" },
  { at: [-2.4, -14.6], facing: 0, doing: "wait" },
  { at: [4.4, 8.6], facing: 200, doing: "wait", child: true },
  { at: [-6.9, 6.6], facing: -90, doing: "watch" },
];

const signs = "Words: bakery, sweets, books, cafe, toys, flowers, menu";
export const STREET: World = {
  about: `a street with shops by day, the town hall at its end, people, a crossing. ${signs}`,
  place: { ground: "paving", groundColour: "#d8bf98", mood: "day" },
  crowd: 12,
  spots: PEOPLE,
  around: street,
};
export const NIGHT_STREET: World = {
  about: `the same street at night, warm windows and lamps, few people. Id: streetlight. ${signs}`,
  place: {
    ...{ ground: "paving", groundColour: "#8a90a8", mood: "evening" },
    props: [{ prop: "streetlight", id: "streetlight", at: [-4.4, 0, -2.4] }],
  },
  crowd: 7,
  spots: PEOPLE,
  around: street,
};
