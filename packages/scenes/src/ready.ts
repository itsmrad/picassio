import { HAND_PROPS } from "./deeds/props.ts";
import type { FilmInput, MATERIALS, Part } from "./schema.ts";

/** Ready props and places. All are data in the form that a scene uses, so each can be changed. */

type Way = [number, number, number];
type Material = (typeof MATERIALS)[number];
const part =
  (shape: Part["shape"]) =>
  (size: Way, at: Way, colour: string, material: Material = "plastic", turn?: Way): Part => ({
    ...{ shape, size, at, colour, material },
    ...(turn && { turn }),
  });
const [box, tube, cone, ball, ring] = [
  part("box"),
  part("cylinder"),
  part("cone"),
  part("sphere"),
  part("ring"),
];
/** The same part at several places. */
const each = (places: Way[], make: (at: Way) => Part) => places.map(make);

export interface ReadyProp {
  about: string;
  colour: string;
  parts: (colour: string) => Part[];
  /** What opens, and around which upright line it turns. */
  door?: {
    parts: (colour: string) => Part[];
    hinge: Way;
    degrees: number;
    handle?: { at: Way; parts: Part[] };
  };
  light?: { at: Way; colour: string; power: number; reach: number; flame?: boolean };
  text?: { at: Way; width: number; colour: string };
  /** People may stand in it or on it, so it is never in their way. */
  soft?: boolean;
  /** Small enough to hold in a hand. */
  held?: boolean;
}

const DARK = "#4d2c18";
const legs4 = (x: number, z: number, h: number, w: number, c: string) =>
  each(
    [
      [-x, h / 2, -z],
      [x, h / 2, -z],
      [-x, h / 2, z],
      [x, h / 2, z],
    ],
    (at) => box([w, h, w], at, c, "wood"),
  );
const row = (
  from: number,
  step: number,
  colours: string[],
  make: (x: number, colour: string, i: number) => Part,
) => colours.map((c, i) => make(from + i * step, c, i));

export const PROPS: Record<string, ReadyProp> = {
  table: {
    about: "2.5 wide, top at 1.1",
    colour: "#9a6238",
    parts: (c) => [
      box([2.5, 0.16, 1.3], [0, 1.02, 0], c, "wood"),
      ...legs4(1.05, 0.45, 0.96, 0.17, DARK),
    ],
  },
  chair: {
    about: "seat at 0.5",
    colour: "#8a5733",
    soft: true,
    parts: (c) => [
      box([1, 0.14, 0.9], [0, 0.43, 0], c, "wood"),
      ...legs4(0.4, 0.35, 0.4, 0.13, DARK),
      box([1, 1.1, 0.12], [0, 1.05, -0.42], c, "wood"),
    ],
  },
  stool: {
    about: "seat at 0.5",
    colour: "#8a5733",
    soft: true,
    parts: (c) => [
      tube([0.95, 0.14, 0.95], [0, 0.43, 0], c, "wood"),
      ...legs4(0.28, 0.28, 0.4, 0.12, DARK),
    ],
  },
  bed: {
    about:
      "3.4 long, the pillow at its back end. Whoever has the pose lie is in it, without at or up",
    colour: "#3f6d86",
    soft: true,
    parts: (c) => [
      box([1.9, 0.4, 3.5], [0, 0.32, 0], "#7a4a2a", "wood"),
      box([1.8, 0.3, 3.4], [0, 0.6, 0], "#efe7d6", "cloth"),
      box([1.94, 0.24, 2.2], [0, 0.72, 0.62], c, "cloth"),
      box([1.3, 0.24, 0.6], [0, 0.84, -1.3], "#fffaf0", "cloth"),
      box([2, 1.7, 0.18], [0, 0.85, -1.8], "#6b3f22", "wood"),
    ],
  },
  sofa: {
    about: "3 wide, seat at 0.5",
    colour: "#7c2430",
    soft: true,
    parts: (c) => [
      box([3, 0.4, 1.2], [0, 0.32, 0], c, "cloth"),
      box([3, 1.1, 0.36], [0, 0.95, -0.5], c, "cloth"),
      box([0.36, 0.8, 1.2], [-1.5, 0.6, 0], c, "cloth"),
      box([0.36, 0.8, 1.2], [1.5, 0.6, 0], c, "cloth"),
      box([0.6, 0.5, 0.2], [-0.9, 0.8, -0.2], "#e0a100", "cloth", [-14, 8, 0]),
    ],
  },
  shelf: {
    about: "on a wall, with jars and books, at height 2.5",
    colour: DARK,
    soft: true,
    parts: (c) => [
      box([1.7, 0.1, 0.42], [0, 2.5, 0], c, "wood"),
      ...row(-0.65, 0.33, ["#1f6f69", "#b04a2c", "#c9b98e", "#5b3a78", "#7c2430"], (x, k, i) =>
        box([0.24, 0.34 + (i % 2) * 0.14, 0.24], [x, 2.74 + (i % 2) * 0.07, 0], k),
      ),
    ],
  },
  bookcase: {
    about: "3 high, full of books",
    colour: "#5b3820",
    parts: (c) => [
      box([2.2, 3.3, 0.14], [0, 1.65, -0.22], c, "wood"),
      box([0.14, 3.3, 0.55], [-1.1, 1.65, 0], c, "wood"),
      box([0.14, 3.3, 0.55], [1.1, 1.65, 0], c, "wood"),
      ...[0.1, 0.9, 1.7, 2.5, 3.25].map((y) => box([2.2, 0.12, 0.55], [0, y, 0], c, "wood")),
      ...[0, 1, 2, 3].flatMap((k) =>
        row(
          -0.86,
          0.29,
          ["#7c2430", "#1f6f69", "#e0a100", "#3d4f7a", "#b04a2c", "#5b3a78", "#c9b98e"],
          (x, tone, i) =>
            box(
              [0.2 + ((i + k) % 3) * 0.04, 0.44 + ((i * 3 + k) % 4) * 0.06, 0.36],
              [x, 0.42 + k * 0.8, 0.04],
              tone,
              "plastic",
            ),
        ),
      ),
    ],
  },
  rug: {
    about: "3.6 by 2.6",
    colour: "#7c2430",
    soft: true,
    parts: (c) => [
      box([3.6, 0.04, 2.6], [0, 0.03, 0], c, "cloth"),
      box([3.1, 0.045, 2.1], [0, 0.035, 0], "#c9a15a", "cloth"),
      box([2.8, 0.05, 1.8], [0, 0.04, 0], c, "cloth"),
    ],
  },
  door: {
    about: "3.6 high, opens. Behind it is cold light, or the colour of its open",
    colour: "#5f3218",
    parts: () => [
      box([0.26, 3.9, 0.42], [-1.1, 1.95, 0], DARK, "wood"),
      box([0.26, 3.9, 0.42], [1.1, 1.95, 0], DARK, "wood"),
      box([2.5, 0.28, 0.44], [0, 3.85, 0], DARK, "wood"),
      box([1.9, 3.6, 0.04], [0, 1.8, -0.07], "#14305f", "glow"),
    ],
    door: {
      hinge: [-0.95, 0, 0],
      degrees: 105,
      parts: (c) => [
        // A little wider than the opening, so that no light comes past it.
        box([1.96, 3.62, 0.18], [0, 1.83, 0], c, "wood"),
        ...[0.7, 2.9].map((y) => box([1.9, 0.2, 0.12], [0, y, 0.1], "#2c2a2b", "metal")),
        box([0.24, 0.5, 0.08], [0.68, 1.7, 0.12], "#8a6a2a", "metal"),
      ],
      handle: {
        at: [0.68, 1.74, 0.24],
        parts: [
          tube([0.14, 0.24, 0.14], [0, 0, -0.04], "#e0b04a", "metal", [90, 0, 0]),
          box([0.5, 0.13, 0.13], [-0.17, 0, 0.1], "#e0b04a", "metal"),
        ],
      },
    },
  },
  window: {
    about: "on a wall, middle at height 2.6",
    colour: "#2f68b8",
    soft: true,
    parts: (c) => [
      box([1.3, 1.4, 0.08], [0, 2.6, -0.02], c, "glow"),
      box([0.1, 1.5, 0.16], [0, 2.6, 0.04], DARK, "wood"),
      box([1.4, 0.1, 0.16], [0, 2.6, 0.04], DARK, "wood"),
      ...each(
        [
          [-0.7, 2.6, 0.04],
          [0.7, 2.6, 0.04],
        ],
        (at) => box([0.14, 1.6, 0.18], at, DARK, "wood"),
      ),
      ...each(
        [
          [0, 1.84, 0.08],
          [0, 3.36, 0.04],
        ],
        (at) => box([1.6, 0.14, 0.28], at, DARK, "wood"),
      ),
    ],
    light: { at: [0, 2.6, 0.6], colour: "#5c97ff", power: 5, reach: 6 },
  },
  lantern: {
    about: "lit, 0.6 high. Can be held or hung",
    colour: "#3b2b20",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.42, 0.08, 0.42], [0, 0.04, 0], c, "metal"),
      box([0.42, 0.08, 0.42], [0, 0.52, 0], c, "metal"),
      box([0.26, 0.1, 0.26], [0, 0.6, 0], c, "metal"),
      ...each(
        [
          [-0.17, 0.28, -0.17],
          [0.17, 0.28, -0.17],
          [-0.17, 0.28, 0.17],
          [0.17, 0.28, 0.17],
        ],
        (at) => box([0.045, 0.44, 0.045], at, c, "metal"),
      ),
      box([0.17, 0.25, 0.17], [0, 0.28, 0], "#ffb347", "glow"),
      ring([0.4, 0.4, 0.3], [0, 0.74, 0], c, "metal"),
    ],
    light: { at: [0, 0.3, 0], colour: "#ff9440", power: 9, reach: 13, flame: true },
  },
  candle: {
    about: "lit, small",
    colour: "#efe3c8",
    held: true,
    soft: true,
    parts: (c) => [
      tube([0.4, 0.06, 0.4], [0, 0.03, 0], "#c99a3a", "metal"),
      tube([0.16, 0.36, 0.16], [0, 0.22, 0], c),
      cone([0.1, 0.22, 0.1], [0, 0.52, 0], "#ffb347", "glow"),
    ],
    light: { at: [0, 0.6, 0], colour: "#ff9440", power: 4, reach: 7, flame: true },
  },
  torch: {
    about: "a burning stick",
    colour: "#6b4326",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.14, 1, 0.14], [0, 0.1, 0], c, "wood"),
      box([0.26, 0.26, 0.26], [0, 0.66, 0], "#ff7a1f", "glow"),
      cone([0.24, 0.42, 0.24], [0, 0.96, 0], "#ffc24a", "glow"),
    ],
    light: { at: [0, 0.9, 0], colour: "#ff8a30", power: 10, reach: 12, flame: true },
  },
  flashlight: {
    about: "shines",
    colour: "#2a2d33",
    held: true,
    soft: true,
    parts: (c) => [
      tube([0.2, 0.5, 0.2], [0, 0, 0.2], c, "metal", [90, 0, 0]),
      tube([0.32, 0.18, 0.32], [0, 0, 0.5], c, "metal", [90, 0, 0]),
      tube([0.27, 0.03, 0.27], [0, 0, 0.6], "#fff3cc", "glow", [90, 0, 0]),
    ],
    light: { at: [0, 0, 0.9], colour: "#fff0c8", power: 6, reach: 9 },
  },
  fireplace: {
    about: "burning, 3 wide, for a wall",
    colour: "#6d6560",
    parts: (c) => [
      box([0.6, 2.4, 0.9], [-1.2, 1.2, 0], c, "stone"),
      box([0.6, 2.4, 0.9], [1.2, 1.2, 0], c, "stone"),
      box([3.3, 0.36, 1.1], [0, 2.5, 0], DARK, "wood"),
      box([2.4, 3, 0.7], [0, 4.1, -0.1], c, "stone"),
      box([1.9, 2.3, 0.1], [0, 1.2, -0.4], "#17100d", "stone"),
      tube([0.26, 1.3, 0.26], [0, 0.2, 0.05], "#4a2c18", "wood", [0, 15, 90]),
      tube([0.26, 1.2, 0.26], [0, 0.4, -0.05], "#5a3820", "wood", [0, -20, 90]),
      cone([0.6, 0.95, 0.4], [0, 0.95, 0], "#ff8a2a", "glow"),
      cone([0.4, 0.7, 0.3], [-0.38, 0.8, 0.05], "#ff6a1a", "glow"),
      cone([0.4, 0.75, 0.3], [0.36, 0.82, 0.04], "#ffb02e", "glow"),
    ],
    light: { at: [0, 1, 0.8], colour: "#ff8a3a", power: 12, reach: 13, flame: true },
  },
  campfire: {
    about: "burning, 1.6 wide",
    colour: "#5a3820",
    parts: (c) => [
      ...[0, 60, 120].map((d) => tube([0.24, 1.5, 0.24], [0, 0.16, 0], c, "wood", [0, d, 82])),
      ...Array.from(
        { length: 8 },
        (_, i): Part =>
          ball(
            [0.38, 0.3, 0.38],
            [Math.cos(i * 0.785) * 0.9, 0.1, Math.sin(i * 0.785) * 0.9],
            "#77706a",
            "stone",
          ),
      ),
      cone([0.6, 1.1, 0.6], [0, 0.75, 0], "#ff8a2a", "glow"),
      cone([0.4, 0.7, 0.4], [0.24, 0.55, 0.16], "#ffc24a", "glow"),
      cone([0.4, 0.75, 0.4], [-0.24, 0.55, 0.1], "#ff6a1a", "glow"),
    ],
    light: { at: [0, 1, 0], colour: "#ff8a3a", power: 14, reach: 15, flame: true },
  },
  lamp: {
    about: "stands in a room, 2.8 high, lit",
    colour: "#f1d9a8",
    parts: (c) => [
      tube([0.7, 0.1, 0.7], [0, 0.05, 0], "#3b2b20", "metal"),
      tube([0.09, 2.2, 0.09], [0, 1.1, 0], "#3b2b20", "metal"),
      cone([1.0, 0.95, 1.0], [0, 2.5, 0], c, "glow"),
    ],
    light: { at: [0, 2.2, 0.2], colour: "#ffa850", power: 11, reach: 12 },
  },
  streetlight: {
    about: "5 high, lit",
    colour: "#23262c",
    parts: (c) => [
      box([0.5, 0.4, 0.5], [0, 0.2, 0], c, "metal"),
      box([0.2, 5, 0.2], [0, 2.6, 0], c, "metal"),
      box([1.3, 0.16, 0.2], [0.55, 5, 0], c, "metal"),
      box([0.5, 0.2, 0.4], [1.1, 4.86, 0], "#ffd890", "glow"),
    ],
    light: { at: [1.1, 4.4, 0], colour: "#ffb050", power: 22, reach: 14 },
  },
  crate: {
    about: "1.1 wide",
    colour: "#9a6a3c",
    parts: (c) => [
      box([1.1, 1.1, 1.1], [0, 0.55, 0], c, "wood"),
      ...each(
        [
          [0, 1.02, 0.02],
          [0, 0.08, 0.02],
        ],
        (at) => box([1.18, 0.16, 1.16], at, "#6b4326", "wood"),
      ),
      box([0.16, 1.0, 1.16], [-0.5, 0.55, 0.01], "#6b4326", "wood"),
      box([0.16, 1.0, 1.16], [0.5, 0.55, 0.01], "#6b4326", "wood"),
    ],
  },
  barrel: {
    about: "1 wide, 1.4 high",
    colour: "#8a5733",
    parts: (c) => [
      tube([0.95, 1.4, 0.95], [0, 0.7, 0], c, "wood"),
      ...[0.3, 1.1].map((y) => tube([1.02, 0.12, 1.02], [0, y, 0], "#35302e", "metal")),
    ],
  },
  chest: {
    about: "opens, gold inside",
    colour: "#7a4a2a",
    parts: (c) => [
      box([1.6, 0.8, 1], [0, 0.4, 0], c, "wood"),
      box([1.4, 0.1, 0.8], [0, 0.78, 0], "#ffcf4a", "glow"),
      box([0.14, 0.84, 1.04], [-0.6, 0.42, 0], "#c99a3a", "metal"),
      box([0.14, 0.84, 1.04], [0.6, 0.42, 0], "#c99a3a", "metal"),
    ],
    door: {
      hinge: [0, 0.82, -0.5],
      degrees: -100,
      parts: (c) => [
        box([1.64, 0.4, 1.04], [0, 1.02, 0], c, "wood"),
        box([0.26, 0.34, 0.1], [0, 0.86, 0.54], "#c99a3a", "metal"),
      ],
    },
  },
  bowl: {
    about: "of soup, small",
    colour: "#b04a2c",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.44, 0.16, 0.44], [0, 0.08, 0], c),
      box([0.34, 0.03, 0.34], [0, 0.165, 0], "#e7c27a"),
    ],
  },
  cup: {
    about: "small",
    colour: "#efe7d6",
    held: true,
    soft: true,
    parts: (c) => [
      tube([0.26, 0.32, 0.26], [0, 0.16, 0], c),
      tube([0.2, 0.02, 0.2], [0, 0.325, 0], "#5a2f18"),
      ring([0.2, 0.22, 0.2], [0.17, 0.17, 0], c),
    ],
  },
  cake: {
    about: "with a lit candle",
    colour: "#f4b6c2",
    soft: true,
    parts: (c) => [
      tube([1.1, 0.4, 1.1], [0, 0.2, 0], "#8a5733"),
      tube([1.14, 0.18, 1.14], [0, 0.46, 0], c),
      ...Array.from(
        { length: 6 },
        (_, i): Part =>
          ball(
            [0.18, 0.18, 0.18],
            [Math.cos(i * 1.047) * 0.42, 0.6, Math.sin(i * 1.047) * 0.42],
            "#d02a3a",
          ),
      ),
      tube([0.08, 0.34, 0.08], [0, 0.72, 0], "#fff7ea"),
      cone([0.09, 0.18, 0.09], [0, 0.98, 0], "#ffb347", "glow"),
    ],
    light: { at: [0, 1.1, 0], colour: "#ffa050", power: 4, reach: 6, flame: true },
  },
  book: {
    about: "small",
    colour: "#7c2430",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.5, 0.12, 0.66], [0, 0.07, 0], c),
      box([0.46, 0.09, 0.62], [0.03, 0.07, 0], "#f3ead2"),
    ],
    text: { at: [0, 0.135, 0], width: 0.4, colour: "#f3ead2" },
  },
  letter: {
    about: "a sheet of paper",
    colour: "#f3ead2",
    held: true,
    soft: true,
    parts: (c) => [box([0.5, 0.66, 0.02], [0, 0.2, 0.06], c, "cloth")],
  },
  key: {
    about: "golden, small",
    colour: "#e8b830",
    held: true,
    soft: true,
    parts: (c) => [
      ring([0.3, 0.3, 0.3], [0, 0.32, 0], c, "metal"),
      box([0.07, 0.42, 0.07], [0, 0, 0], c, "metal"),
      box([0.17, 0.07, 0.07], [0.09, -0.16, 0], c, "metal"),
      box([0.13, 0.07, 0.07], [0.07, -0.05, 0], c, "metal"),
    ],
  },
  phone: {
    about: "its screen shines",
    colour: "#16181d",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.34, 0.62, 0.06], [0, 0.16, 0.06], c),
      box([0.29, 0.54, 0.02], [0, 0.16, 0.095], "#7fb6ff", "glow"),
    ],
    light: { at: [0, 0.3, 0.4], colour: "#7fb6ff", power: 2.5, reach: 4 },
  },
  sword: {
    about: "long",
    colour: "#c8d2dc",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.15, 1.7, 0.06], [0, 1.1, 0], c, "metal"),
      box([0.6, 0.12, 0.14], [0, 0.24, 0], "#c99a3a", "metal"),
      box([0.12, 0.4, 0.12], [0, 0, 0], "#4d2c18", "wood"),
    ],
  },
  umbrella: {
    about: "open",
    colour: "#d02a3a",
    held: true,
    soft: true,
    parts: (c) => [
      tube([0.06, 2.4, 0.06], [0, 1, 0], "#23201f", "metal"),
      cone([2.6, 0.7, 2.6], [0, 2.4, 0], c, "cloth"),
    ],
  },
  gift: {
    about: "0.8 wide",
    colour: "#d02a3a",
    held: true,
    soft: true,
    parts: (c) => [
      box([0.8, 0.7, 0.8], [0, 0.35, 0], c),
      box([0.16, 0.72, 0.83], [0, 0.35, 0], "#ffe39a"),
      box([0.83, 0.72, 0.16], [0, 0.35, 0], "#ffe39a"),
      ring([0.34, 0.26, 0.3], [-0.15, 0.82, 0], "#ffe39a"),
      ring([0.34, 0.26, 0.3], [0.15, 0.82, 0], "#ffe39a"),
    ],
  },
  ball: {
    about: "0.7 wide",
    colour: "#d8402c",
    held: true,
    soft: true,
    parts: (c) => [
      ball([0.7, 0.7, 0.7], [0, 0.35, 0], c),
      ring([0.8, 0.8, 0.5], [0, 0.35, 0], "#fffaf0"),
    ],
  },
  pumpkin: {
    about: "with a shining face",
    colour: "#e87a1f",
    parts: (c) => [
      ...[-0.36, 0, 0.36].map((x) => ball([0.7, 0.95, 0.95], [x, 0.48, 0], c)),
      box([0.14, 0.26, 0.14], [0, 1.04, 0], "#3f5a2a"),
      cone([0.24, 0.24, 0.1], [-0.25, 0.62, 0.46], "#ffd54a", "glow"),
      cone([0.24, 0.24, 0.1], [0.25, 0.62, 0.46], "#ffd54a", "glow"),
      box([0.56, 0.12, 0.1], [0, 0.3, 0.47], "#ffd54a", "glow"),
    ],
    light: { at: [0, 0.5, 0.9], colour: "#ffa030", power: 4, reach: 6, flame: true },
  },
  tv: {
    about: "old, its screen shines",
    colour: "#5b3820",
    parts: (c) => [
      box([1.7, 1.4, 1], [0, 1.2, 0], c, "wood"),
      box([1.15, 1.0, 0.06], [-0.18, 1.22, 0.5], "#9cc4ff", "glow"),
      ...[1.5, 1.2].map((y) =>
        tube([0.16, 0.08, 0.16], [0.64, y, 0.52], "#c9b98e", "metal", [90, 0, 0]),
      ),
      box([0.05, 0.9, 0.05], [-0.25, 2.3, 0], "#b9bdc4", "metal", [0, 0, 24]),
      box([0.05, 0.9, 0.05], [0.25, 2.3, 0], "#b9bdc4", "metal", [0, 0, -24]),
      ...legs4(0.6, 0.35, 0.5, 0.12, DARK),
    ],
    light: { at: [-0.18, 1.3, 1.2], colour: "#8fbcff", power: 6, reach: 7 },
  },
  clock: {
    about: "on a wall, at height 3",
    colour: "#5b3820",
    soft: true,
    parts: (c) => [
      tube([1.1, 0.14, 1.1], [0, 3, 0.05], c, "wood", [90, 0, 0]),
      tube([0.92, 0.14, 0.92], [0, 3, 0.07], "#fff7ea", "plastic", [90, 0, 0]),
      box([0.06, 0.34, 0.04], [0, 3.13, 0.16], "#23201f"),
      box([0.24, 0.06, 0.04], [0.1, 3, 0.16], "#23201f"),
    ],
  },
  picture: {
    about: "on a wall, at height 2.7",
    colour: "#c99a3a",
    soft: true,
    parts: (c) => [
      box([1.2, 1.5, 0.1], [0, 2.7, 0.02], c, "metal"),
      box([0.98, 1.28, 0.12], [0, 2.7, 0.03], "#33424a"),
      box([0.46, 0.44, 0.13], [0, 2.86, 0.04], "#d99b74"),
      box([0.7, 0.42, 0.13], [0, 2.4, 0.04], "#5b2a30"),
    ],
  },
  blackboard: {
    about: "4 wide, for a wall, with text",
    colour: "#1f4a3a",
    soft: true,
    parts: (c) => [
      box([4.2, 2.1, 0.12], [0, 2.5, 0], "#8a5733", "wood"),
      box([3.9, 1.8, 0.14], [0, 2.5, 0.01], c, "plaster"),
      box([3.9, 0.08, 0.26], [0, 1.5, 0.1], "#8a5733", "wood"),
    ],
    text: { at: [0, 2.55, 0.1], width: 3.4, colour: "#f4f7ee" },
  },
  desk: {
    about: "of a school, 1.6 wide",
    colour: "#c08a4e",
    parts: (c) => [
      box([1.6, 0.12, 0.9], [0, 1.02, 0], c, "wood"),
      ...legs4(0.7, 0.35, 0.98, 0.1, "#4a5058"),
      box([0.4, 0.08, 0.52], [0.3, 1.12, 0], "#d8402c"),
    ],
  },
  counter: {
    about: "of a shop, 4 wide, with a till",
    colour: "#8a5733",
    parts: (c) => [
      box([4, 1.3, 1], [0, 0.65, 0], c, "wood"),
      box([4.2, 0.14, 1.2], [0, 1.36, 0], "#efe7d6", "plaster"),
      box([0.7, 0.5, 0.6], [1.3, 1.68, 0], "#3d4f7a"),
      box([0.5, 0.26, 0.06], [1.3, 1.98, -0.1], "#8fe0a0", "glow"),
      ...row(-1.6, 0.4, ["#d8402c", "#e0a100", "#1f6f69"], (x, k) =>
        tube([0.3, 0.44, 0.3], [x, 1.65, 0.1], k, "glass"),
      ),
    ],
  },
  fridge: {
    about: "opens, 3 high",
    colour: "#cfe3e0",
    parts: (c) => [
      box([1.6, 3, 1.1], [0, 1.5, -0.1], c),
      box([1.4, 2.8, 0.06], [0, 1.5, 0.46], "#eaf6ff", "glow"),
      ...row(-0.4, 0.4, ["#d8402c", "#e0a100", "#4d8a3a"], (x, k) =>
        tube([0.26, 0.42, 0.1], [x, 1.7, 0.5], k),
      ),
    ],
    door: {
      hinge: [-0.8, 0, 0.5],
      degrees: -110,
      parts: (c) => [
        box([1.6, 3, 0.16], [0, 1.5, 0.56], c),
        box([0.1, 0.8, 0.12], [0.62, 1.7, 0.7], "#9aa4ad", "metal"),
      ],
    },
  },
  sign: {
    about: "on a post, with text",
    colour: "#a8703c",
    parts: (c) => [
      box([0.18, 2.2, 0.18], [0, 1.1, 0], DARK, "wood"),
      box([2.2, 0.9, 0.14], [0, 2.1, 0.08], c, "wood"),
    ],
    text: { at: [0, 2.1, 0.17], width: 1.9, colour: "#2a160a" },
  },
  gravestone: {
    about: "with text",
    colour: "#8d9196",
    parts: (c) => [
      box([1.2, 1.2, 0.3], [0, 0.6, 0], c, "stone"),
      box([0.92, 0.36, 0.28], [0, 1.32, 0], c, "stone"),
      box([1.5, 0.2, 0.6], [0, 0.1, 0], "#6f7378", "stone"),
    ],
    text: { at: [0, 0.9, 0.17], width: 0.95, colour: "#2b2e31" },
  },
  tree: {
    about: "round, 5 high",
    colour: "#4d8a3a",
    parts: (c) => [
      box([0.5, 2, 0.5], [0, 1, 0], "#5b3a24", "wood"),
      box([2.6, 1.3, 2.6], [0, 2.7, 0], c, "grass"),
      box([2, 1, 2], [0.15, 3.7, -0.1], c, "grass"),
      box([1.1, 0.7, 1.1], [-0.1, 4.4, 0.1], c, "grass"),
      box([1, 0.8, 1], [1.2, 2.4, 0.7], c, "grass"),
    ],
  },
  pine: {
    about: "5 high",
    colour: "#1c4a45",
    parts: (c) => [
      box([0.4, 1.4, 0.4], [0, 0.7, 0], "#33231d", "wood"),
      ...[0, 1, 2, 3].map((i) =>
        box([2.3 - i * 0.52, 0.62, 2.3 - i * 0.52], [0, 1.4 + i * 0.74, 0], c, "grass"),
      ),
    ],
  },
  "snowy-pine": {
    about: "5 high",
    colour: "#1c4a45",
    parts: (c) => [
      box([0.4, 1.4, 0.4], [0, 0.7, 0], "#33231d", "wood"),
      ...[0, 1, 2, 3].flatMap((i) => [
        box([2.3 - i * 0.52, 0.6, 2.3 - i * 0.52], [0, 1.4 + i * 0.74, 0], c, "grass"),
        box([2.16 - i * 0.49, 0.2, 2.16 - i * 0.49], [0, 1.76 + i * 0.74, 0], "#cfe0ff", "snow"),
      ]),
    ],
  },
  "dead-tree": {
    about: "bare, 5 high",
    colour: "#3a2c28",
    parts: (c) => [
      box([0.6, 3, 0.6], [0, 1.5, 0], c, "wood"),
      box([0.32, 1.9, 0.32], [-0.6, 3.4, 0], c, "wood", [0, 0, 38]),
      box([0.3, 1.8, 0.3], [0.6, 3.6, 0.1], c, "wood", [12, 0, -34]),
      box([0.2, 1.1, 0.2], [-1.4, 4.2, 0], c, "wood", [0, 0, 62]),
      box([0.2, 1.2, 0.2], [0.9, 4.7, 0.2], c, "wood", [0, 0, 10]),
      box([0.2, 1, 0.2], [0.5, 2.4, 0.4], c, "wood", [50, 0, -40]),
    ],
  },
  bush: {
    about: "1.4 wide",
    colour: "#3f7a35",
    parts: (c) => [
      box([1.4, 0.8, 1.2], [0, 0.4, 0], c, "grass"),
      box([0.8, 0.5, 0.8], [0.2, 0.9, 0], c, "grass"),
    ],
  },
  flowers: {
    about: "a small patch",
    colour: "#e85a8a",
    soft: true,
    parts: (c) => [
      ...each(
        [
          [-0.3, 0.2, 0],
          [0.1, 0.24, 0.2],
          [0.35, 0.18, -0.1],
          [-0.05, 0.2, -0.25],
        ],
        (at) => box([0.05, at[1] * 2, 0.05], at, "#3f7a35"),
      ),
      ...each(
        [
          [-0.3, 0.44, 0],
          [0.1, 0.52, 0.2],
          [0.35, 0.4, -0.1],
          [-0.05, 0.44, -0.25],
        ],
        (at) => box([0.22, 0.14, 0.22], at, c),
      ),
    ],
  },
  rock: {
    about: "1.4 wide",
    colour: "#77797e",
    parts: (c) => [
      box([1.4, 0.8, 1.1], [0, 0.35, 0], c, "stone", [0, 14, 4]),
      box([0.8, 0.5, 0.7], [0.5, 0.8, 0.1], c, "stone", [8, 30, 0]),
    ],
  },
  mushroom: {
    about: "0.8 high",
    colour: "#d02a3a",
    parts: (c) => [
      tube([0.28, 0.5, 0.28], [0, 0.25, 0], "#f3ead2"),
      box([0.86, 0.32, 0.86], [0, 0.6, 0], c),
      ...each(
        [
          [0.2, 0.77, 0.2],
          [-0.22, 0.77, 0.1],
          [0.05, 0.77, -0.24],
        ],
        (at) => box([0.16, 0.04, 0.16], at, "#fffaf0"),
      ),
    ],
  },
  fence: {
    about: "3 wide",
    colour: "#8a6a4a",
    parts: (c) => [
      ...[-1.3, -0.65, 0, 0.65, 1.3].map((x) => box([0.24, 1.3, 0.12], [x, 0.65, 0], c, "wood")),
      ...[0.4, 0.95].map((y) => box([3, 0.16, 0.1], [0, y, -0.08], c, "wood")),
    ],
  },
  bench: {
    about: "2.6 wide, seat at 0.5",
    colour: "#8a5733",
    soft: true,
    parts: (c) => [
      box([2.6, 0.14, 0.8], [0, 0.43, 0], c, "wood"),
      box([2.6, 0.6, 0.12], [0, 1.1, -0.36], c, "wood"),
      ...legs4(1.1, 0.3, 0.4, 0.14, "#2c2a2b"),
    ],
  },
  well: {
    about: "with a roof, 3.4 high",
    colour: "#7d8086",
    parts: (c) => [
      tube([2, 1, 2], [0, 0.5, 0], c, "stone"),
      tube([1.6, 0.05, 1.6], [0, 1.0, 0], "#050608", "stone"),
      ...[-0.85, 0.85].map((x) => box([0.18, 2.2, 0.18], [x, 1.9, 0], DARK, "wood")),
      box([2.5, 0.16, 1.1], [0, 3.1, 0.42], "#6b3329", "wood", [32, 0, 0]),
      box([2.5, 0.16, 1.1], [0, 3.1, -0.42], "#6b3329", "wood", [-32, 0, 0]),
      tube([0.16, 1.7, 0.16], [0, 2.5, 0], DARK, "wood", [0, 0, 90]),
    ],
  },
  hut: {
    about: "a wooden hut from outside, 5 wide, 6 high, lit windows. Its front is at z +1.5",
    colour: "#6d4426",
    parts: (c) => hut(c, false),
  },
  "snowy-hut": { about: "the same in snow", colour: "#6d4426", parts: (c) => hut(c, true) },
  house: {
    about: "a house of a town, 5 wide, 7 high, lit windows. Its front is at z +1.5",
    colour: "#b9634a",
    parts: (c) => [
      box([5, 5, 3], [0, 2.5, 0], c, "brick"),
      ...[0, 1, 2, 3].map((i) =>
        box([5.6 - i * 1.3, 0.55, 3.5 - i * 0.3], [0, 5.2 + i * 0.52, 0], "#4a3540", "stone"),
      ),
      box([1.3, 2.6, 0.2], [0, 1.3, 1.5], "#2f5a4a", "wood"),
      box([1.7, 0.2, 0.5], [0, 2.75, 1.6], "#efe7d6"),
      ...each(
        [
          [-1.6, 1.7, 1.5],
          [1.6, 1.7, 1.5],
          [-1.6, 3.9, 1.5],
          [0, 3.9, 1.5],
          [1.6, 3.9, 1.5],
        ],
        (at) => box([0.9, 1.1, 0.1], at, "#ffb45a", "glow"),
      ),
      ...each(
        [
          [-1.6, 1.7, 1.54],
          [1.6, 1.7, 1.54],
          [-1.6, 3.9, 1.54],
          [0, 3.9, 1.54],
          [1.6, 3.9, 1.54],
        ],
        (at) => box([0.08, 1.2, 0.12], at, "#efe7d6"),
      ),
      ...each(
        [
          [-1.6, 1.1, 1.6],
          [1.6, 1.1, 1.6],
          [-1.6, 3.3, 1.6],
          [0, 3.3, 1.6],
          [1.6, 3.3, 1.6],
        ],
        (at) => box([1.1, 0.12, 0.3], at, "#efe7d6"),
      ),
    ],
  },
  tower: {
    about: "a tall building, 5 wide, 14 high",
    colour: "#39414f",
    parts: (c) => [
      box([5, 14, 4], [0, 7, 0], c, "plaster"),
      box([5.3, 0.4, 4.3], [0, 14, 0], "#262c37", "stone"),
      ...Array.from(
        { length: 18 },
        (_, i): Part =>
          box(
            [0.8, 1, 0.08],
            [-1.5 + (i % 3) * 1.5, 1.8 + Math.floor(i / 3) * 2.1, 2.01],
            (i * 7) % 5 < 3 ? "#ffc26a" : "#1c2836",
            (i * 7) % 5 < 3 ? "glow" : "glass",
          ),
      ),
    ],
  },
  car: {
    about: "3.6 long, looks to the right",
    colour: "#d8402c",
    parts: (c) => [
      box([3.6, 0.8, 1.6], [0, 0.8, 0], c),
      box([2, 0.75, 1.4], [-0.15, 1.5, 0], c),
      box([1.75, 0.5, 1.44], [-0.15, 1.52, 0], "#223344", "glass"),
      ...each(
        [
          [-1.1, 0.42, 0.75],
          [1.1, 0.42, 0.75],
          [-1.1, 0.42, -0.75],
          [1.1, 0.42, -0.75],
        ],
        (at) => tube([0.8, 0.3, 0.8], at, "#17181b", "plastic", [90, 0, 0]),
      ),
      ...each(
        [
          [1.8, 0.9, 0.5],
          [1.8, 0.9, -0.5],
        ],
        (at) => box([0.08, 0.22, 0.34], at, "#fff0c0", "glow"),
      ),
    ],
    light: { at: [2.8, 0.9, 0], colour: "#fff0c0", power: 5, reach: 8 },
  },
  robot: {
    about: "a toy, 1 high",
    colour: "#7f9aa8",
    parts: (c) => [
      box([0.6, 0.6, 0.4], [0, 0.45, 0], c, "metal"),
      box([0.5, 0.4, 0.4], [0, 0.98, 0], c, "metal"),
      box([0.1, 0.1, 0.06], [-0.12, 1.02, 0.2], "#6cf0ff", "glow"),
      box([0.1, 0.1, 0.06], [0.12, 1.02, 0.2], "#6cf0ff", "glow"),
      box([0.2, 0.2, 0.3], [-0.16, 0.1, 0], "#2a2d33"),
      box([0.2, 0.2, 0.3], [0.16, 0.1, 0], "#2a2d33"),
    ],
  },
  steps: {
    about: "three, 2.4 wide",
    colour: "#7d8086",
    soft: true,
    parts: (c) =>
      [0, 1, 2].map((i) =>
        box([2.4, 0.3, 1.5 - i * 0.5], [0, 0.15 + i * 0.3, -i * 0.25], c, "stone"),
      ),
  },
  pillar: {
    about: "4.6 high",
    colour: "#9a8f80",
    parts: (c) => [
      box([1.1, 0.4, 1.1], [0, 0.2, 0], c, "stone"),
      tube([0.8, 4, 0.8], [0, 2.3, 0], c, "stone"),
      box([1.1, 0.4, 1.1], [0, 4.4, 0], c, "stone"),
    ],
  },
  bars: {
    about: "of a cell, 4 wide, 4 high",
    colour: "#35383d",
    parts: (c) => [
      ...Array.from({ length: 9 }, (_, i) =>
        tube([0.13, 4, 0.13], [-2 + i * 0.5, 2, 0], c, "metal"),
      ),
      box([4.2, 0.16, 0.2], [0, 3.9, 0], c, "metal"),
      box([4.2, 0.16, 0.2], [0, 1.2, 0], c, "metal"),
    ],
  },
  ...HAND_PROPS,
};

function hut(c: string, snow: boolean): Part[] {
  const beam = "#3c2314";
  const white = (size: Way, at: Way) => (snow ? [box(size, at, "#cfe0ff", "snow")] : []);
  return [
    box([4.8, 3.2, 3], [0, 1.6, 0], c, "wood"),
    ...[-2.4, 2.4].map((x) => box([0.3, 3.3, 0.3], [x, 1.65, 1.45], beam, "wood")),
    ...[0, 1, 2, 3, 4, 5].flatMap((i) => {
      const w = 5.6 - i * 0.86;
      const cap = Math.min(0.9, w / 2);
      return [
        box(
          [w, 0.42, 3.9 - i * 0.1],
          [0, 3.3 + i * 0.38, 0],
          i % 2 ? "#5a2a22" : "#6b3329",
          "wood",
        ),
        ...[-1, 1].flatMap((s) => white([cap, 0.16, 4], [s * (w / 2 - 0.36), 3.56 + i * 0.38, 0])),
      ];
    }),
    box([0.6, 1.5, 0.6], [1.4, 5.1, -0.4], "#5b5552", "stone"),
    ...white([0.7, 0.2, 0.7], [1.4, 5.9, -0.4]),
    box([1.4, 2.4, 0.2], [0, 1.25, 1.5], "#4d2712", "wood"),
    box([0.12, 0.26, 0.14], [0.5, 1.2, 1.65], "#c99a3a", "metal"),
    box([1.8, 0.2, 0.36], [0, 2.55, 1.52], beam, "wood"),
    ...[-1.6, 1.6].flatMap((x) => [
      box([0.8, 0.8, 0.12], [x, 1.75, 1.48], "#ff9b3d", "glow"),
      box([0.08, 0.9, 0.18], [x, 1.75, 1.5], beam, "wood"),
      box([0.9, 0.08, 0.18], [x, 1.75, 1.5], beam, "wood"),
      box([1, 0.12, 0.3], [x, 1.3, 1.6], snow ? "#cfe0ff" : beam, snow ? "snow" : "wood"),
    ]),
  ];
}

type ReadyPlace = Omit<FilmInput["places"][string], "from">;
/** Everything stands clear of the middle, x -2 to 2 and z -1 to 3, where people act. */
export const PLACES: Record<string, { about: string; place: ReadyPlace }> = {
  hut: {
    about:
      "a wooden room with a door, a table with stools at [-1.7,0.75] and [1.7,0.75], a hanging lantern. Ids: door, table, lantern",
    place: {
      ...{ inside: true, ground: "wood", groundColour: "#7a4a2a", room: [8.4, 5, 10] },
      ...{ wall: "wood", wallColour: "#8a5733", mood: "cosy" },
      props: [
        { prop: "door", id: "door", at: [0, 0, -2.8] },
        { prop: "window", at: [2.85, 0, -2.8] },
        { prop: "shelf", at: [-2.9, 0, -2.65] },
        { prop: "rug", at: [0, 0, 0.8] },
        { prop: "table", id: "table", at: [0, 0, 0.75] },
        { prop: "stool", at: [-1.7, 0, 0.75] },
        { prop: "stool", at: [1.7, 0, 0.75] },
        { prop: "bowl", at: [-0.72, 1.1, 0.95] },
        { prop: "bowl", at: [0.72, 1.1, 0.95] },
        { prop: "lantern", id: "lantern", at: [0, 3, 1.1] },
        { prop: "barrel", at: [-3.5, 0, -2] },
        { prop: "crate", at: [3.4, 0, -1.9], size: 0.9 },
      ],
    },
  },
  bedroom: {
    about: "a child's room at night. Ids: bed, door, lamp",
    place: {
      ...{
        inside: true,
        ground: "wood",
        groundColour: "#6b4a3a",
        room: [8.4, 5, 10],
        wall: "plaster",
        wallColour: "#4d6a8c",
        mood: "moonlight",
      },
      props: [
        { prop: "bed", id: "bed", at: [-2.2, 0, -0.9] },
        { prop: "door", id: "door", at: [2.6, 0, -2.8], colour: "#c9b08a" },
        { prop: "window", at: [0.2, 0, -2.8] },
        { prop: "lamp", id: "lamp", at: [-3.6, 0, -2.4], size: 0.85 },
        { prop: "rug", at: [0.9, 0, 0.9], colour: "#3f6d86" },
        { prop: "bookcase", at: [3.75, 0, 0.2], turn: -90, size: 0.85 },
        { prop: "robot", at: [1.5, 0, -2.2] },
        { prop: "ball", at: [0.9, 0, -2.3], size: 0.8 },
      ],
    },
  },
  kitchen: {
    about: "bright, a table with stools at [-1.7,0.75] and [1.7,0.75]. Ids: fridge, table, window",
    place: {
      ...{
        inside: true,
        ground: "tiles",
        groundColour: "#d8cdb8",
        room: [9, 5, 10],
        wall: "plaster",
        wallColour: "#e8b86a",
        mood: "day",
      },
      props: [
        { prop: "fridge", id: "fridge", at: [-3.3, 0, -2.3] },
        { prop: "counter", at: [0.4, 0, -2.3], colour: "#4f8a86" },
        { prop: "window", id: "window", at: [0.4, 0.3, -2.8], colour: "#bfe4ff" },
        { prop: "shelf", at: [3.2, 0.1, -2.65] },
        { prop: "table", id: "table", at: [0, 0, 0.75] },
        { prop: "stool", at: [-1.7, 0, 0.75] },
        { prop: "stool", at: [1.7, 0, 0.75] },
        { prop: "cup", at: [0.4, 1.1, 0.8] },
      ],
    },
  },
  classroom: {
    about: "a board that can hold text (id board), desks, a door. Ids: board, door",
    place: {
      ...{
        inside: true,
        ground: "wood",
        groundColour: "#a87848",
        room: [11, 5, 12],
        wall: "plaster",
        wallColour: "#d9cfa8",
        mood: "day",
      },
      props: [
        { prop: "blackboard", id: "board", at: [-0.6, 0, -2.85] },
        { prop: "door", id: "door", at: [3.9, 0, -2.8], colour: "#4f7a5a" },
        { prop: "clock", at: [2.2, 0.6, -2.85] },
        { prop: "desk", at: [-3.4, 0, 0.6] },
        { prop: "desk", at: [3.4, 0, 0.6] },
        { prop: "desk", at: [-3.4, 0, 3] },
        { prop: "desk", at: [3.4, 0, 3] },
        { prop: "bookcase", at: [-5, 0, -1.4], turn: 90 },
      ],
    },
  },
  shop: {
    about: "a counter with a till, full shelves. Ids: counter, door",
    place: {
      ...{
        inside: true,
        ground: "tiles",
        groundColour: "#c9b9a0",
        room: [10, 5, 10],
        wall: "wood",
        wallColour: "#7f9a72",
        mood: "cosy",
      },
      props: [
        { prop: "counter", id: "counter", at: [0, 0, -0.6] },
        { prop: "bookcase", at: [-3, 0, -2.6] },
        { prop: "bookcase", at: [3, 0, -2.6] },
        { prop: "shelf", at: [0, 0.4, -2.65] },
        { prop: "door", id: "door", at: [4.8, 0, 1.4], turn: -90 },
        { prop: "crate", at: [-4, 0, 0.4] },
        { prop: "barrel", at: [-4, 0, 1.9] },
        { prop: "lantern", at: [0, 3.2, 0.8] },
      ],
    },
  },
  dungeon: {
    about: "stone walls, bars, torches. Ids: bars, chest",
    place: {
      ...{
        inside: true,
        ground: "stone",
        groundColour: "#5d5a5c",
        room: [9, 5, 10],
        wall: "stone",
        wallColour: "#5a5660",
        mood: "underground",
      },
      props: [
        { prop: "bars", id: "bars", at: [-1.6, 0, -2.5] },
        { prop: "torch", at: [1.6, 2.2, -2.7] },
        { prop: "torch", at: [-4.1, 2.2, 0.4] },
        { prop: "chest", id: "chest", at: [3, 0, -1.8], turn: -20 },
        { prop: "pillar", at: [-3.8, 0, -1.6] },
        { prop: "barrel", at: [3.9, 0, 0.2] },
      ],
    },
  },
  forest: {
    about: "night, dark pines, a path. Id: rock",
    place: {
      ...{ ground: "grass", groundColour: "#2f4a35", mood: "moonlight", weather: "fog" },
      props: [
        { prop: "rock", id: "rock", at: [-2.8, 0, -1.6] },
        { prop: "bush", at: [3, 0, -2.2], colour: "#24513a" },
        { prop: "mushroom", at: [2.4, 0, 0.4], size: 0.7 },
        { prop: "dead-tree", at: [-4, 0, -4.4], size: 1.2 },
      ],
      scatter: [
        { prop: "pine", count: 34, nearest: 6.5, farthest: 24, size: 1.7 },
        { prop: "bush", count: 14, nearest: 5.5, farthest: 16, colour: "#24513a" },
      ],
    },
  },
  "snowy-hut": {
    about: "outside a lit hut in the snow, at night. Id: hut",
    place: {
      ...{ ground: "snow", mood: "moonlight", weather: "snow" },
      props: [{ prop: "snowy-hut", id: "hut", at: [0, 0, -4.4] }],
      scatter: [{ prop: "snowy-pine", count: 26, nearest: 7, farthest: 22, size: 1.8 }],
    },
  },
  meadow: {
    about: "a sunny day, trees, flowers, a fence",
    place: {
      ...{ ground: "grass", groundColour: "#6fae4a", mood: "day" },
      props: [
        { prop: "fence", at: [-3.4, 0, -3.2] },
        { prop: "fence", at: [-0.3, 0, -3.2] },
        { prop: "fence", at: [2.8, 0, -3.2] },
        { prop: "tree", at: [-4.6, 0, -4.8], size: 1.3 },
      ],
      scatter: [
        { prop: "tree", count: 16, nearest: 9, farthest: 26, size: 1.4 },
        { prop: "flowers", count: 30, nearest: 2.6, farthest: 12 },
        { prop: "bush", count: 10, nearest: 6, farthest: 16 },
      ],
    },
  },
  village: {
    about: "huts around a well, in evening light. Ids: well, hut",
    place: {
      ...{ ground: "dirt", groundColour: "#9a7650", mood: "golden" },
      props: [
        { prop: "hut", id: "hut", at: [-4.8, 0, -5.5], turn: 24 },
        { prop: "hut", at: [4.8, 0, -6], turn: -22, colour: "#80583a" },
        { prop: "hut", at: [0, 0, -11], colour: "#5f4a38" },
        { prop: "well", id: "well", at: [2.9, 0, -2.4] },
        { prop: "barrel", at: [-2.6, 0, -3.2] },
        { prop: "crate", at: [-3.5, 0, -2.7] },
      ],
      scatter: [{ prop: "tree", count: 14, nearest: 12, farthest: 26, size: 1.5 }],
    },
  },
  street: {
    about: "a town street at night, houses, a lit lamp. Ids: streetlight, car",
    place: {
      ...{ ground: "road", mood: "neon", weather: "rain" },
      props: [
        { prop: "house", at: [-5.4, 0, -6] },
        { prop: "house", at: [0, 0, -6], colour: "#6a7f94" },
        { prop: "house", at: [5.4, 0, -6], colour: "#a88a52" },
        { prop: "tower", at: [-8, 0, -13] },
        { prop: "tower", at: [2, 0, -14], colour: "#463a52" },
        { prop: "tower", at: [9, 0, -13] },
        { prop: "streetlight", id: "streetlight", at: [-3, 0, -2.6] },
        { prop: "car", id: "car", at: [3.8, 0, -2.9], turn: 180 },
      ],
    },
  },
  graveyard: {
    about: "fog, graves, bare trees. The stone with id grave can hold text",
    place: {
      ...{ ground: "grass", groundColour: "#34433a", mood: "scary", weather: "fog" },
      props: [
        { prop: "gravestone", id: "grave", at: [0, 0, -2.4], size: 1.3 },
        { prop: "dead-tree", at: [-4.2, 0, -4], size: 1.3 },
        { prop: "fence", at: [3.8, 0, -4.4], colour: "#3a3434" },
      ],
      scatter: [
        { prop: "gravestone", count: 16, nearest: 5, farthest: 16 },
        { prop: "dead-tree", count: 10, nearest: 9, farthest: 22, size: 1.4 },
      ],
    },
  },
  beach: {
    about: "sand and sea by day",
    place: {
      ...{ ground: "sand", mood: "day" },
      props: [
        {
          prop: "built",
          id: "sea",
          at: [0, 0, -34],
          parts: [
            {
              shape: "box",
              size: [80, 0.3, 56],
              at: [0, 0.02, 0],
              colour: "#2f8fb8",
              material: "glass",
            },
            {
              shape: "box",
              size: [80, 0.2, 0.5],
              at: [0, 0.12, 28],
              colour: "#eaf7ff",
              material: "snow",
            },
          ],
        },
        { prop: "umbrella", at: [-3, 0.2, -1.6], size: 1.3 },
        { prop: "rock", at: [3.6, 0, -2.4] },
      ],
    },
  },
};
