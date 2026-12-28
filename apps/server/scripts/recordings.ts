/** Which part of which recording becomes which sound. Read by `cut-sounds.ts`. */

export interface Part {
  file: string;
  /** Where the hit is, or a bed begins, in seconds. The cut finds the exact start by itself. */
  at: number;
  long: number;
  /** It begins this long after the take does. */
  late?: number;
  db?: number;
  /** For a bed: nothing above this pitch, so that people murmur and no word is clear. */
  below?: number;
}

const part = (file: string, at = 0, long = 1, more: Partial<Part> = {}): Part => ({
  ...{ file, at, long },
  ...more,
});
const five = [0, 1, 2, 3, 4];
/** The five takes that a pack has of the same hit. */
const pack = (name: string, long = 0.8) =>
  five.map((n) => [part(`impact/${name}_00${n}.ogg`, 0, long)]);
/** Several moments of one recording. */
const from = (file: string, long: number, ...moments: number[]) =>
  moments.map((at) => [part(file, at, long)]);

/** By sound, and by what is touched if that is recorded too. Each take is one or more parts. */
export const TAKES: Record<string, Part[][]> = {
  "step stone": pack("footstep_concrete"),
  "step wood": pack("footstep_wood"),
  "step grass": pack("footstep_grass", 0.45),
  "step snow": pack("footstep_snow").slice(0, 4),
  "step cloth": pack("footstep_carpet"),
  "step earth": [0, 1, 4, 7, 9].map((n) => [part(`rpg/footstep_${n}.ogg`)]),
  "step water": from("pd/Bathtub water splashes.ogg", 0.35, 14.91, 15.715, 17.055, 45.45),
  "knock wood": from("pd/Knocking on wood or door.ogg", 0.19, 0.215, 0.76, 2.465, 4.435, 4.64),
  "put wood": pack("impactWood_light"),
  "put metal": pack("impactMetal_light"),
  "put glass": pack("impactGlass_light"),
  "put stone": pack("impactGeneric_light"),
  "put hollow": pack("impactPlank_medium", 0.4),
  "put cloth": pack("impactSoft_medium"),
  tap: pack("impactGlass_medium", 0.6),
  hit: pack("impactPunch_heavy", 0.6),
  // A body, then its arms and legs, and the clothes.
  thump: five.map((n) => [
    part(`impact/impactSoft_heavy_00${n}.ogg`),
    part(`impact/impactPunch_medium_00${n}.ogg`, 0, 0.4, { db: -6 }),
    part(`impact/impactSoft_medium_00${(n + 2) % 5}.ogg`, 0, 0.4, { late: 0.1, db: -8 }),
    part(`rpg/cloth_${(n % 4) + 1}.ogg`, 0, 0.5, { late: 0.03, db: -13 }),
  ]),
  slam: [
    [part("rpg/door_close_1.ogg", 0.21)],
    [part("rpg/door_close_2.ogg", 0.03)],
    [part("rpg/door_close_4.ogg", 0.2)],
    [part("pd/Closing an old door.ogg", 3.895, 0.5)],
  ],
  latch: [[part("rpg/metal_latch.ogg", 0.04)], [part("rpg/metal_click.ogg", 0.25, 0.15)]],
  handle: from("pd/Rusty metal door clasp.ogg", 0.45, 0.24, 4.6, 10.02, 21.455),
  creak: [
    [part("pd/Door handle creaking.ogg", 1.705, 1.4)],
    [part("pd/Creaky wooden swivel chair.ogg", 3.715, 0.7)],
    [part("rpg/creak_1.ogg", 0.175)],
    [part("rpg/creak_2.ogg", 0.325)],
  ],
  rustle: [1, 2, 3, 4].map((n) => [part(`rpg/cloth_${n}.ogg`, 0.03, 0.7)]),
  munch: [
    ...from("pd/Cereal raisin bran.ogg", 0.3, 1.54, 11.455, 15.145),
    ...from("pd/Eating potato snacks.ogg", 0.3, 2.53),
  ],
  gulp: [[part("pd/Swallowing gulp.ogg", 0.11, 0.3)]],
  // The blade goes in, and what it lifts falls down again.
  dig: [8.535, 11.005, 14.305].map((at, n) => [
    part("pd/Assorted gravel rock and stones.ogg", at, 0.32),
    part(`rpg/footstep_${[2, 5, 6][n]}.ogg`, 0, 0.3, { db: -5 }),
    part("pd/Small pebbles on concrete.ogg", 0.1 + n * 0.3, 0.4, { late: 0.36, db: -12 }),
  ]),
  splash: from("pd/Bathtub water splashes.ogg", 1.1, 3.55, 20.875, 25.035, 42.13),
  pop: from("pd/Mouth pop.ogg", 0.1, 1.065, 2.5, 3.56, 4.665, 5.78, 8.43),
  clap: from("pd/Clapping hurray.ogg", 0.13, 1.255, 0.985, 1.96, 2.41),
  clatter: [
    [part("pd/Clonk debris falling off table.ogg", 0.57, 1.2)],
    [part("pd/Dropping tool from desk.ogg", 0.58, 1.2)],
    [
      part("impact/impactPlank_medium_002.ogg"),
      part("rpg/metal_pot_1.ogg", 0.07, 1.1, { late: 0.04 }),
    ],
    [
      part("impact/impactWood_heavy_001.ogg"),
      part("pd/Plastic object clattering.ogg", 2.615, 1.1, { late: 0.03 }),
    ],
  ],
  boing: from("pd/Deep twang of loose bow string.ogg", 0.9, 0.45, 4.145, 6.525, 9.28),
  ding: [
    [part("pd/Ting.ogg", 0.31, 1.4)],
    [part("impact/impactBell_heavy_000.ogg", 0, 1.4)],
    [part("impact/impactBell_heavy_001.ogg", 0, 1.4)],
  ],
  switch: [
    ...from("pd/Clickick switch.ogg", 0.1, 0.055, 0.205),
    ...from("pd/Dipswitch on off.ogg", 0.1, 0.345, 2.04),
  ],
  ignite: from("pd/Cheap cigarette lighter.ogg", 0.6, 0.14),
};

const bed = (file: string, at: number, more: Partial<Part> = {}) =>
  part(`ap/${file}.mp3`, at, 0, more);
/** People who talk are laid over themselves and dulled, so that it is a murmur of nobody. */
const murmur = (file: string, ...moments: number[]) =>
  moments.map((at, n) => part(file, at, 0, { db: -2 * n, below: 2600 }));

export const BEDS: Record<string, Part[]> = {
  street: [bed("street", 105.5)],
  "bus-stop": [bed("taxi", 121, { below: 5000 }), bed("street", 60, { db: -4 })],
  square: [bed("fountain", 125), ...murmur("ap/cafe.mp3", 57.5, 80).map((p) => ({ ...p, db: -5 }))],
  park: [bed("park", 34.5)],
  playground: [bed("playground", 12), ...murmur("ap/kids.mp3", 57.5, 90)],
  beach: [bed("sea", 227)],
  forest: [bed("forest", 31), bed("trees", 19.5, { db: -8 })],
  classroom: murmur("pd/Ambient classroom mono.ogg", 23, 41),
  shop: [...murmur("ap/market.mp3", 18.5, 40), bed("fridge", 40, { db: -10 })],
  bakery: murmur("ap/bakery.mp3", 46, 120, 200),
  kitchen: [bed("fridge", 40)],
  bedroom: [bed("roomtone", 99.5, { below: 4000 })],
  office: [bed("office", 96.5)],
  hospital: [bed("corridor", 87)],
  stage: murmur("ap/theatre.mp3", 39.5, 70),
  night: [bed("crickets", 84.5)],
  rain: [bed("rain", 132.5)],
  fire: [bed("fire", 6.5)],
};
