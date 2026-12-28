/** What a figure does with its body at one moment. Written by `act.ts`, shown by `figure.ts`. */
export type Way = [number, number, number];
export interface Face {
  /** Lids: 0 shut, 1 wide open. */
  open: number;
  /** Brows: 1 worried, -1 angry. */
  worry: number;
  lift: number;
  pupil: number;
  /** Corners of the mouth: 1 up, -1 down. */
  smile: number;
  /** How far the mouth is open. */
  talk: number;
  /** One brow higher than the other. */
  doubt: number;
  /** While somebody speaks: 1 is a round mouth, -1 a wide one. */
  round?: number;
  /** Tears that run, eyes that go round, and a grin with all teeth: 0 or 1. */
  tears?: number;
  spin?: number;
  teeth?: number;
}
export interface Pose {
  at: Way;
  yaw: number;
  /** Leaning forward and to the side, in radians. */
  lean: number;
  tilt: number;
  /** Bent at the hips on top of `lean`. An animal bows down in front, or below 0 stands up. */
  bend?: number;
  /** Of an animal: how far each front leg goes forward, in radians. Without it they stand or walk. */
  paws?: [number, number];
  size: number;
  /** Below 1 pressed together, above 1 stretched. */
  squash: number;
  /** Which way each arm points, from the shoulder, seen from the body. */
  armL: Way;
  armR: Way;
  /** Legs forward, in radians. */
  legL: number;
  legR: number;
  /** Turned left, nodding down, and leaning over. */
  head: Way;
  /** Where the eyes look: left and up, -1 to 1. */
  eyes: [number, number];
  face: Face;
  glow: number;
  glowColour: string;
  hidden: boolean;
  /** Goes on by itself, for tails, wings, and ears. */
  t: number;
  /** 0 to 1, how fast they walk. */
  pace: number;
}
