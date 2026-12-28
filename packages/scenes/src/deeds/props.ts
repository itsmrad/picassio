import type { ReadyProp } from "../ready.ts";
import type { MATERIALS, Part } from "../schema.ts";
import type { Piece } from "../worlds/blocks.ts";

/** Small things that people eat, drink, dig, and write with. `ready.ts` lists them with the others. */

type Way = [number, number, number];
const part =
  (shape: Part["shape"]) =>
  (
    size: Way,
    at: Way,
    colour: string,
    material: (typeof MATERIALS)[number] = "plastic",
    turn?: Way,
  ): Part => ({ shape, size, at, colour, material, ...(turn && { turn }) });
const [box, tube, cone, ball] = [part("box"), part("cylinder"), part("cone"), part("sphere")];

const small = (about: string, colour: string, parts: ReadyProp["parts"]): ReadyProp => ({
  ...{ about, colour, parts, held: true, soft: true },
});

export const HAND_PROPS: Record<string, ReadyProp> = {
  apple: small("to eat", "#d42a2a", (c) => [
    ball([0.46, 0.42, 0.46], [0, 0.21, 0], c),
    tube([0.04, 0.16, 0.04], [0, 0.46, 0], "#5a3a1c", "wood", [0, 0, 12]),
    ball([0.2, 0.04, 0.1], [0.11, 0.48, 0], "#4f9a3a"),
  ]),
  sandwich: small("to eat", "#e0b068", (c) => [
    box([0.6, 0.13, 0.46], [0, 0.07, 0], c, "plaster"),
    box([0.64, 0.05, 0.5], [0, 0.15, 0], "#5cb03c"),
    box([0.58, 0.07, 0.48], [0, 0.2, 0], "#d84a34"),
    box([0.63, 0.04, 0.5], [0, 0.25, 0], "#ffd24a"),
    box([0.6, 0.15, 0.46], [0, 0.34, 0], c, "plaster"),
  ]),
  cookie: small("to eat", "#c98a45", (c) => [
    tube([0.5, 0.1, 0.5], [0, 0.05, 0], c, "plaster"),
    ...[0, 1, 2, 3, 4].map((i) =>
      ball(
        [0.09, 0.06, 0.09],
        [Math.cos(i * 1.26) * 0.14 * (1 + (i % 2) * 0.3), 0.1, Math.sin(i * 1.26) * 0.15],
        "#3c1f12",
      ),
    ),
  ]),
  carrot: small("to eat", "#f07a1e", (c) => [
    cone([0.24, 0.62, 0.24], [0, 0.31, 0], c, "plastic", [180, 0, 0]),
    ...[-22, 0, 22].map((z) =>
      cone([0.09, 0.3, 0.09], [-z * 0.004, 0.74, 0], "#4f9a3a", "plastic", [0, 0, z]),
    ),
  ]),
  meat: small("a roast leg, to eat", "#a4502a", (c) => [
    ball([0.44, 0.5, 0.4], [0, 0.46, 0], c),
    tube([0.11, 0.36, 0.11], [0, 0.12, 0], "#f6ecd6"),
    ball([0.16, 0.12, 0.12], [-0.05, -0.04, 0], "#f6ecd6"),
    ball([0.16, 0.12, 0.12], [0.05, -0.04, 0], "#f6ecd6"),
  ]),
  bone: small("large and white", "#f6ecd6", (c) => [
    tube([0.17, 0.66, 0.17], [0, 0.12, 0], c, "plastic", [0, 0, 90]),
    ...[
      [-0.36, 0.2],
      [-0.36, 0.04],
      [0.36, 0.2],
      [0.36, 0.04],
    ].map(([x, y]) => ball([0.24, 0.2, 0.22], [x!, y!, 0], c)),
  ]),
  shovel: small("to dig with, 2.1 long", "#c0392b", (c) => [
    box([0.44, 0.5, 0.07], [0, 0.25, 0], "#aeb6be", "metal"),
    box([0.12, 0.2, 0.1], [0, 0.55, 0], "#aeb6be", "metal"),
    tube([0.1, 1.45, 0.1], [0, 1.28, 0], "#b98a50", "wood"),
    box([0.4, 0.1, 0.1], [0, 2.02, 0], c),
  ]),
  jug: small("of water, to pour", "#5f9fc8", (c) => [
    tube([0.42, 0.56, 0.42], [0, 0.28, 0], c),
    tube([0.34, 0.03, 0.34], [0, 0.56, 0], "#bfe6ff"),
    box([0.14, 0.1, 0.16], [0, 0.52, 0.24], c),
    box([0.08, 0.36, 0.08], [0, 0.32, -0.34], c),
    box([0.08, 0.08, 0.2], [0, 0.48, -0.26], c),
    box([0.08, 0.08, 0.2], [0, 0.16, -0.26], c),
  ]),
  stone: small("a grey one, to throw", "#8b8f96", (c) => [
    box([0.4, 0.32, 0.36], [0, 0.16, 0], c, "stone", [8, 20, 6]),
  ]),
  stick: small("of wood, 1.2 long", "#8a5a30", (c) => [
    tube([0.12, 1.2, 0.12], [0, 0.3, 0], c, "wood"),
    tube([0.08, 0.3, 0.08], [0.09, 0.62, 0], c, "wood", [0, 0, -40]),
  ]),
  pencil: small("to write with", "#f2b41e", (c) => [
    tube([0.1, 0.5, 0.1], [0, 0.36, 0], c, "wood"),
    cone([0.1, 0.14, 0.1], [0, 0.04, 0], "#f0d8b0", "wood", [180, 0, 0]),
    tube([0.11, 0.08, 0.11], [0, 0.64, 0], "#e0607a"),
  ]),
  laptop: {
    about: "open, 1 wide, its screen shines to its back side",
    colour: "#8f98a4",
    soft: true,
    parts: (c) => [
      box([0.95, 0.06, 0.62], [0, 0.03, 0], c, "metal"),
      ...[0, 1, 2].map((k) => box([0.8, 0.02, 0.09], [0, 0.07, -0.18 + k * 0.13], "#2a2e36")),
      box([0.95, 0.66, 0.05], [0, 0.38, 0.33], c, "metal", [12, 0, 0]),
      box([0.86, 0.56, 0.02], [0, 0.38, 0.3], "#9fd0ff", "glow", [12, 0, 0]),
    ],
    light: { at: [0, 0.4, -0.1], colour: "#9fd0ff", power: 2.5, reach: 4 },
  },
};

const FLESH: Record<string, string> = { apple: "#fff3cf", carrot: "#ffb066", meat: "#e6a07c" };
/** What is left of food: `left` is 1 before the first bite and 0 after the last. */
export function eatenParts(name: string, parts: Piece[], left: number): Piece[] {
  if (left > 0.99) return parts;
  // A cup stays, and only what was in it is gone.
  if (/cup|bowl|jug/.test(name))
    return parts.filter((p) => !(p.size[1] < 0.05 && p.at[1] + p.size[1] / 2 > 0.1));
  if (left < 0.01) return [];
  if (name === "apple")
    // Bitten all around: only its middle is as thin as the core.
    return parts.flatMap((p, i): Piece[] =>
      i > 0
        ? [p]
        : [
            ball([0.36, 0.14, 0.36], [0, 0.35, 0], p.colour),
            ball([0.32, 0.12, 0.32], [0, 0.07, 0], p.colour),
            tube([0.14 + 0.24 * left, 0.28, 0.14 + 0.24 * left], [0, 0.21, 0], FLESH.apple!),
          ],
    );
  // Shorter from the side of the mouth, with its inside to be seen there.
  const low = Math.min(...parts.map((p) => p.at[1] - p.size[1] / 2));
  const high = Math.max(...parts.map((p) => p.at[1] + p.size[1] / 2));
  if (high - low < 0.5) {
    const wide = Math.max(...parts.map((p) => p.size[0]));
    const cut = -wide / 2 + wide * left;
    return parts.flatMap((p): Piece[] => {
      const from = p.at[0] - p.size[0] / 2;
      const to = Math.min(cut, p.at[0] + p.size[0] / 2);
      if (to - from < 0.03) return [];
      return [
        { ...p, size: [to - from, p.size[1], p.size[2]], at: [(from + to) / 2, p.at[1], p.at[2]] },
      ];
    });
  }
  return parts.map((p, i) =>
    i
      ? p
      : {
          ...p,
          size: p.size.map((v) => v * (0.5 + left * 0.5)) as Way,
          colour: FLESH[name] ?? p.colour,
        },
  );
}
