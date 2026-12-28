import type { Face, Way } from "./pose.ts";

/** Strong faces for the moment when a story turns. `act.ts` mixes them with the others. */
export const STRONG_FACES = {
  shocked: {
    ...{ open: 1, worry: 0.6, lift: 1, pupil: 0.42, smile: 0, talk: 1, doubt: 0 },
    ...{ nod: -0.12, round: 0.9 },
  },
  crying: {
    ...{ open: 0.6, worry: 1, lift: 0.1, pupil: 1.1, smile: -1, talk: 0.3, doubt: 0 },
    ...{ nod: 0.1, tears: 1 },
  },
  smug: {
    ...{ open: 0.46, worry: 0, lift: 0.1, pupil: 1, smile: 0.7, talk: 0, doubt: 0.6 },
    ...{ nod: -0.1 },
  },
  dizzy: {
    ...{ open: 0.8, worry: 0.4, lift: 0.2, pupil: 1, smile: -0.4, talk: 0.05, doubt: 0 },
    ...{ nod: 0.02, spin: 1 },
  },
  grinning: {
    ...{ open: 0.72, worry: -0.95, lift: 0, pupil: 0.7, smile: 1, talk: 0, doubt: 0 },
    ...{ nod: 0.17, teeth: 1 },
  },
} satisfies Record<string, Face & { nod: number }>;

export const STRONG_BODIES: Record<
  keyof typeof STRONG_FACES,
  { lean: number; arms: number; left: Way; right: Way; stir: number }
> = {
  shocked: { lean: -0.12, arms: 0.9, left: [-0.6, 0.1, 0.7], right: [0.6, 0.1, 0.7], stir: 1.4 },
  crying: {
    lean: 0.12,
    arms: 0.7,
    left: [0.35, -0.25, 0.8],
    right: [-0.35, -0.25, 0.8],
    stir: 1.3,
  },
  smug: {
    lean: -0.06,
    arms: 0.75,
    left: [0.75, -0.55, 0.6],
    right: [-0.75, -0.5, 0.65],
    stir: 0.6,
  },
  dizzy: { lean: 0.02, arms: 0.5, left: [-0.7, -0.6, 0.3], right: [0.7, -0.6, 0.3], stir: 3.2 },
  grinning: { lean: 0.12, arms: 0.85, left: [0.5, -0.4, 0.8], right: [-0.5, -0.3, 0.8], stir: 1.2 },
};

/** What most faces have nothing of. */
export const NONE = { round: 0, tears: 0, spin: 0, teeth: 0 };
