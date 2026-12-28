import type { MOODS } from "./schema.ts";

/** Light has a source, a direction, and an end. Every person gets a key light and an edge light. */
export interface Mood {
  about: string;
  /** Top and foot of the sky. The foot is also the colour of what is far away. */
  sky: [string, string];
  /** Where far things begin to fade, and where they are gone. */
  far: [number, number];
  sun: { colour: string; power: number; from: [number, number, number] };
  /** Light from everywhere: from above, from the ground, and how much. */
  around: [string, string, number];
  key: { colour: string; power: number };
  rim: { colour: string; power: number };
  /** Of lamps and fires. */
  lamps: number;
  brightness: number;
  glow: number;
  /** Dark corners. */
  corners: number;
  stars: boolean;
  moon: boolean;
}

export const MOOD: Record<(typeof MOODS)[number], Mood> = {
  cosy: {
    about: "warm lamps, cold dark behind",
    ...{ sky: ["#0a1430", "#16264d"], far: [9, 34] },
    sun: { colour: "#4d8dff", power: 0.5, from: [5, 8, -4] },
    around: ["#c98a5c", "#1a2340", 0.5],
    key: { colour: "#ffb573", power: 46 },
    rim: { colour: "#5c97ff", power: 60 },
    ...{ lamps: 1, brightness: 1.12, glow: 0.5, corners: 0.6, stars: true, moon: true },
  },
  scary: {
    about: "nearly dark, one weak light, cold edges",
    ...{ sky: ["#04070f", "#121c2c"], far: [6, 24] },
    sun: { colour: "#5f86c8", power: 0.55, from: [-5, 9, -3] },
    around: ["#4a6288", "#0c1018", 0.5],
    key: { colour: "#c9d8f0", power: 30 },
    rim: { colour: "#4f8cff", power: 80 },
    ...{ lamps: 0.75, brightness: 1.05, glow: 0.65, corners: 0.8, stars: false, moon: true },
  },
  moonlight: {
    about: "blue night, clear shapes",
    ...{ sky: ["#071230", "#1d3f78"], far: [10, 38] },
    sun: { colour: "#7fa9ff", power: 1.7, from: [-6, 11, 7] },
    around: ["#5c86d8", "#14203c", 0.75],
    key: { colour: "#ffd9b0", power: 28 },
    rim: { colour: "#8fb8ff", power: 60 },
    ...{ lamps: 1, brightness: 1.1, glow: 0.5, corners: 0.6, stars: true, moon: true },
  },
  day: {
    about: "sunny and bright",
    ...{ sky: ["#3f8fe0", "#cfeaff"], far: [24, 80] },
    sun: { colour: "#fff0d0", power: 2.7, from: [7, 12, 6] },
    around: ["#cfe6ff", "#8a7a5c", 1.15],
    key: { colour: "#fff0dc", power: 12 },
    rim: { colour: "#fff6e0", power: 34 },
    ...{ lamps: 0.4, brightness: 0.92, glow: 0.22, corners: 0.28, stars: false, moon: false },
  },
  golden: {
    about: "low sun, long shadows",
    ...{ sky: ["#5a6fae", "#ffb36b"], far: [16, 60] },
    sun: { colour: "#ff9d4d", power: 3, from: [-9, 5, -5] },
    around: ["#ffc79a", "#5a4256", 0.85],
    key: { colour: "#ffd2a0", power: 26 },
    rim: { colour: "#ffae5c", power: 90 },
    ...{ lamps: 0.8, brightness: 1, glow: 0.45, corners: 0.42, stars: false, moon: false },
  },
  grey: {
    about: "a dull, sad day",
    ...{ sky: ["#75828f", "#aab4bc"], far: [10, 42] },
    sun: { colour: "#dfe6ee", power: 1.1, from: [4, 12, 5] },
    around: ["#c2ccd6", "#5c5c60", 1.05],
    key: { colour: "#eef2f6", power: 16 },
    rim: { colour: "#dcecff", power: 30 },
    ...{ lamps: 0.8, brightness: 0.95, glow: 0.2, corners: 0.45, stars: false, moon: false },
  },
  neon: {
    about: "a city night, pink and blue",
    ...{ sky: ["#0c0a26", "#3a1f5c"], far: [12, 44] },
    sun: { colour: "#6a6cff", power: 0.9, from: [6, 10, 4] },
    around: ["#7a5cd0", "#1a2a4a", 0.7],
    key: { colour: "#ff9ac0", power: 34 },
    rim: { colour: "#35d6ff", power: 90 },
    ...{ lamps: 1.1, brightness: 1.1, glow: 0.75, corners: 0.55, stars: false, moon: false },
  },
  red: {
    about: "danger, or a bad memory",
    ...{ sky: ["#1a0406", "#5a1414"], far: [8, 28] },
    sun: { colour: "#ff4a3a", power: 1, from: [-5, 8, -4] },
    around: ["#a8302a", "#1a0a14", 0.6],
    key: { colour: "#ff8a6a", power: 34 },
    rim: { colour: "#ff3a2a", power: 90 },
    ...{ lamps: 0.8, brightness: 1.05, glow: 0.65, corners: 0.75, stars: false, moon: true },
  },
  underground: {
    about: "torches, green dark",
    ...{ sky: ["#05080a", "#10201f"], far: [7, 26] },
    sun: { colour: "#4aa08c", power: 0.35, from: [4, 9, -3] },
    around: ["#7a8a70", "#10181a", 0.5],
    key: { colour: "#ffb066", power: 40 },
    rim: { colour: "#3fc0a0", power: 60 },
    ...{ lamps: 1.1, brightness: 1.1, glow: 0.6, corners: 0.7, stars: false, moon: false },
  },
};
