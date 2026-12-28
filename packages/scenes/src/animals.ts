import type { ANIMALS, Figure } from "./schema.ts";

/** Lengths in blocks. Ears, snout, and nose are in heads. */
export interface AnimalShape {
  long: number;
  wide: number;
  high: number;
  legs: number;
  thick: number;
  neck: number;
  head: number;
  snout: { wide: number; high: number; long: number };
  nose: string;
  ears: { kind: "point" | "round" | "hang" | "tall"; size: [number, number] };
  tail: [number, number];
  tip?: boolean;
  pale?: boolean;
  hooves?: boolean;
  horns?: boolean;
  patches?: boolean;
}

const dog: AnimalShape = {
  ...{ long: 1.35, wide: 0.72, high: 0.66, legs: 0.5, thick: 0.24, neck: 0.22, head: 0.9 },
  snout: { wide: 0.52, high: 0.36, long: 0.34 },
  nose: "#1d1614",
  ears: { kind: "hang", size: [0.24, 0.6] },
  ...{ tail: [0.18, 0.7], pale: true },
};
export const ANIMAL_SHAPES: Record<(typeof ANIMALS)[number], AnimalShape> = {
  dog,
  cat: {
    ...dog,
    ...{ long: 1.05, wide: 0.56, high: 0.5, legs: 0.42, thick: 0.18, neck: 0.16, head: 0.84 },
    snout: { wide: 0.36, high: 0.22, long: 0.12 },
    nose: "#d9777a",
    ears: { kind: "point", size: [0.36, 0.42] },
    tail: [0.15, 1],
  },
  wolf: {
    ...dog,
    ...{ long: 1.7, wide: 0.86, high: 0.84, legs: 0.8, thick: 0.28, neck: 0.36, head: 1 },
    snout: { wide: 0.46, high: 0.34, long: 0.5 },
    ears: { kind: "point", size: [0.32, 0.42] },
    ...{ tail: [0.3, 0.95], tip: true },
  },
  fox: {
    ...dog,
    ...{ long: 1.2, wide: 0.6, high: 0.54, legs: 0.48, thick: 0.2 },
    snout: { wide: 0.36, high: 0.26, long: 0.4 },
    ears: { kind: "point", size: [0.36, 0.5] },
    ...{ tail: [0.36, 1.1], tip: true },
  },
  bear: {
    ...dog,
    ...{ long: 2.1, wide: 1.4, high: 1.25, legs: 0.7, thick: 0.46, neck: 0.3, head: 1.3 },
    snout: { wide: 0.46, high: 0.32, long: 0.26 },
    ears: { kind: "round", size: [0.36, 0.36] },
    tail: [0.24, 0.1],
  },
  rabbit: {
    ...dog,
    ...{ long: 0.8, wide: 0.6, high: 0.56, legs: 0.22, thick: 0.2, neck: 0.14, head: 0.76 },
    snout: { wide: 0.38, high: 0.24, long: 0.1 },
    nose: "#d9777a",
    ears: { kind: "tall", size: [0.24, 0.95] },
    tail: [0.3, 0.1],
  },
  cow: {
    ...dog,
    ...{ long: 2.2, wide: 1.15, high: 1.1, legs: 0.85, thick: 0.32, neck: 0.3, head: 1.05 },
    snout: { wide: 0.72, high: 0.42, long: 0.24 },
    nose: "#6b4a44",
    ears: { kind: "round", size: [0.44, 0.24] },
    ...{ tail: [0.12, 0.9], hooves: true, horns: true, patches: true },
  },
  pig: {
    ...dog,
    ...{ long: 1.5, wide: 0.95, high: 0.86, legs: 0.34, thick: 0.26, neck: 0.05, head: 0.95 },
    snout: { wide: 0.42, high: 0.34, long: 0.18 },
    nose: "#b8606a",
    ears: { kind: "point", size: [0.3, 0.3] },
    ...{ tail: [0.18, 0.1], hooves: true },
  },
  horse: {
    ...dog,
    ...{ long: 2.3, wide: 0.95, high: 1.05, legs: 1.35, thick: 0.3, neck: 0.95, head: 0.95 },
    snout: { wide: 0.5, high: 0.42, long: 0.62 },
    nose: "#3a2a26",
    ears: { kind: "point", size: [0.22, 0.36] },
    ...{ tail: [0.26, 1.1], hooves: true },
  },
  // These stand on two legs, and are built like people. The numbers are for whoever asks how large they are.
  bird: dog,
  monkey: dog,
  dinosaur: dog,
  mouse: {
    ...dog,
    ...{ long: 0.7, wide: 0.48, high: 0.42, legs: 0.16, thick: 0.13, neck: 0.1, head: 0.62 },
    snout: { wide: 0.32, high: 0.22, long: 0.22 },
    nose: "#d9777a",
    ears: { kind: "round", size: [0.6, 0.6] },
    tail: [0.08, 0.9],
  },
};

interface Shape {
  /** The middle of the face, and how far forward it is. */
  y: number;
  z: number;
  /** Half the width of the face. */
  face: number;
  /** All of it: how high, and half its width. */
  high: number;
  half: number;
  /** Where it bends, and how much lower it is on a chair. */
  hips: number;
  sits: number;
}

const UPRIGHT: Shape = {
  ...{ y: 2.47, z: 0.2, face: 0.43, high: 3.05, half: 0.6, hips: 1, sits: 0.2 },
};
/** Animals that have hands. */
export const isUpright = ({ animal }: Extract<Figure, { kind: "animal" }>) =>
  animal === "bird" || animal === "monkey" || animal === "dinosaur";

/** Goes on four legs, and takes things with its mouth. All others have hands. */
export const isFourLegged = (figure: Figure | undefined): figure is FourLegged =>
  figure?.kind === "animal" && !isUpright(figure);
export type FourLegged = Extract<Figure, { kind: "animal" }>;

/** Of a figure at size 1. */
export function faceOf(figure: Figure): Shape {
  if (figure.kind === "animal" && isUpright(figure)) return UPRIGHT;
  if (figure.kind === "person")
    return figure.look === "big-head"
      ? { y: 2.3, z: 0.2, face: 0.62, high: 3.05, half: 0.8, hips: 0.78, sits: 0 }
      : UPRIGHT;
  if (figure.kind === "animal") {
    const { legs, high, neck, long, head, wide } = ANIMAL_SHAPES[figure.animal];
    const y = legs + high * 0.8 + neck;
    return {
      y: y + head * 0.38,
      z: long / 2 + head * 0.35 + neck * 0.35,
      high: y + head * 1.15,
      half: Math.max(wide, head * 1.2) / 2,
      face: Math.max(wide, head * 1.2) * 0.4,
      ...{ hips: 0, sits: 0 },
    };
  }
  const { face, parts } = figure;
  const top = Math.max(...parts.map((p) => p.at[1] + p.size[1] / 2));
  const half = Math.max(...parts.map((p) => Math.abs(p.at[0]) + p.size[0] / 2));
  return {
    y: face?.at[1] ?? top / 2,
    z: face?.at[2] ?? 0,
    high: top,
    half,
    face: half * 0.8,
    hips: 0,
    sits: 0,
  };
}
