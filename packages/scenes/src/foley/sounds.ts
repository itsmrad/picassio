import { clamp } from "../sums.ts";
import { Maker, type Stuff } from "./make.ts";

/** What a sound is told about the thing and the moment. */
export interface Told {
  stuff: Stuff;
  /** 1 is a grown person, or a thing as large as usual. */
  size: number;
  /** For what goes on for a while. */
  seconds: number;
}
interface Kind {
  /** How long, in seconds, or as long as the deed. */
  long: number | ((told: Told) => number);
  /** Its loudest moment, in dB below full. */
  db: number;
  make(m: Maker, told: Told): void;
}
const swell = (k: number) => Math.sin(Math.PI * clamp(k));

export const KINDS = {
  step: {
    ...{ long: 0.4, db: -14 },
    make(m, { stuff, size }) {
      // The heel, and then the ball of the foot.
      const ball = m.between(0.055, 0.085) * Math.sqrt(size);
      const big = size * 1.3;
      m.strike(0, stuff, 1, { hard: 0.66, size: big });
      m.strike(ball, stuff, m.between(0.35, 0.6), { hard: 0.35, size: big * 0.8 });
      m.press(0, "earth", BELOW[stuff] ?? 0.25, size);
      // The sole itself.
      m.noise(0, 500, 3800, stuff === "wood" || stuff === "stone" ? 0.35 : 0, 0.001, 0.014);
    },
  },
  paws: {
    ...{ long: 0.3, db: -19 },
    make(m, { stuff, size }) {
      m.strike(0, stuff, 1, { hard: 0.25, size: size * 0.6 });
      m.strike(m.between(0.03, 0.06), stuff, m.between(0.5, 0.8), { hard: 0.25, size: size * 0.6 });
      // Claws.
      if (stuff === "wood" || stuff === "stone") m.noise(0.004, 2500, 7000, 0.12, 0.0005, 0.002);
    },
  },
  knock: {
    ...{ long: 0.45, db: -8 },
    make(m, { stuff }) {
      m.strike(0, stuff, 1, { hard: 0.62, size: 0.8 });
      m.noise(0, 350, 2400, 0.4, 0.0008, 0.012);
    },
  },
  touch: {
    ...{ long: 0.35, db: -17 },
    make(m, { stuff, size }) {
      m.strike(0, stuff, 1, { hard: 0.35, size: size * 0.5 });
      m.press(0, "cloth", stuff === "cloth" ? 0.35 : 0.1);
    },
  },
  /** One thing is put or falls on another. */
  put: {
    ...{ long: 0.6, db: -15 },
    make(m, { stuff, size }) {
      m.strike(0, stuff, 1, { hard: 0.6, size: size * 0.8 });
      m.strike(m.between(0.06, 0.09), stuff, 0.3, { hard: 0.6, size: size * 0.8 });
      m.strike(m.between(0.11, 0.14), stuff, 0.12, { hard: 0.6, size: size * 0.8 });
    },
  },
  bounce: {
    ...{ long: 0.4, db: -14 },
    make(m, { size }) {
      m.tone(0, m.near(230) / size, 0.7, 24, 150 / size, 0.02);
      m.strike(0, "hollow", 0.8, { hard: 0.55, size: size * 0.6 });
    },
  },
  thump: {
    ...{ long: 0.7, db: -8 },
    make(m, { stuff, size }) {
      m.tone(0, m.near(118) / Math.sqrt(size), 0.55, 20, 58, 0.035);
      m.noise(0, 260, 2200, 1, 0.002, 0.04);
      m.strike(0, stuff, 0.8, { hard: 0.6, size });
      m.press(0.004, "cloth", 0.5, size);
      // Arms and legs come a little later.
      m.strike(m.between(0.07, 0.11), stuff, 0.3, { hard: 0.35, size });
      m.press(m.between(0.15, 0.2), "cloth", 0.25);
    },
  },
  hit: {
    ...{ long: 0.5, db: -7 },
    make(m, { stuff }) {
      m.noise(0, 900, 6000, 0.7, 0.0005, 0.012);
      m.tone(0, m.near(150), 0.45, 26, 70, 0.03);
      m.noise(0, 300, 1600, 0.8, 0.001, 0.03);
      m.strike(0, stuff, 0.5, { hard: 0.7 });
    },
  },
  clap: {
    ...{ long: 0.16, db: -14 },
    make(m) {
      m.noise(0, 700, 3600, 1, 0.0007, 0.008);
      m.noise(m.between(0.004, 0.009), 1100, 5000, 0.5, 0.0007, 0.012);
      m.tone(0, m.near(820, 0.12), 0.25, 160);
    },
  },
  rustle: {
    long: ({ seconds }) => clamp(seconds, 0.15, 0.5),
    db: -25,
    make(m, { seconds }) {
      const long = clamp(seconds, 0.15, 0.5) * 0.9;
      m.wash(0, long, 600, 4500, (k) => 0.5 * swell(k ** 0.7));
      m.grains(0, long, 30, 900, 5000, 0.7);
    },
  },
  creak: {
    ...{ long: ({ seconds }) => seconds, db: -16 },
    make(m, { seconds }) {
      // It goes in two or three moans, never evenly.
      const [a, b] = [m.between(5, 8), m.random() * 6];
      m.creak(0, seconds, 1, (k) => swell(k ** 0.75) * (0.3 + 0.7 * Math.sin(a * k + b) ** 2));
    },
  },
  /** The bolt of a door goes back. */
  latch: {
    ...{ long: 0.3, db: -18 },
    make(m) {
      m.strike(0, "metal", 0.6, { hard: 0.8, size: 0.35 });
      m.strike(0.035, "wood", 0.7, { hard: 0.7, size: 0.5 });
      m.noise(0.03, 1800, 7000, 0.6, 0.0006, 0.004);
    },
  },
  slam: {
    ...{ long: 0.8, db: -7 },
    make(m, { stuff }) {
      m.tone(0, m.near(96), 0.5, 15, 60, 0.05);
      m.strike(0, stuff, 1, { hard: 0.7, size: 1.2 });
      m.noise(0, 280, 2600, 1, 0.001, 0.04);
      // The frame and the wall go on after it.
      m.noise(0.02, 200, 1100, 0.35, 0.01, 0.09);
      m.strike(m.between(0.03, 0.05), "metal", 0.12, { hard: 0.8, size: 0.4 });
    },
  },
  handle: {
    ...{ long: 0.5, db: -14 },
    make(m) {
      for (const [at, loud] of [
        [0, 0.8],
        [0.05, 0.4],
        [0.12, 1],
        [0.17, 0.35],
      ] as const) {
        m.strike(m.near(at, 0.15), "metal", loud * 0.45, { hard: 0.7, size: 0.4 });
        m.strike(m.near(at, 0.15), "wood", loud * 0.6, { hard: 0.6, size: 0.6 });
      }
    },
  },
  switch: {
    ...{ long: 0.12, db: -17 },
    make(m) {
      m.strike(0, "hollow", 0.7, { hard: 0.85, size: 0.12 });
      m.strike(m.between(0.012, 0.02), "hollow", 1, { hard: 0.9, size: 0.07 });
    },
  },
  buzz: {
    ...{ long: ({ seconds }) => seconds, db: -22 },
    make(m, { seconds }) {
      for (const [i, gain] of [0.5, 1, 0.7, 0.55, 0.4, 0.3, 0.2].entries())
        m.tone(0, 100 * (i + 1), gain * 0.3, 1.2 / seconds);
      m.grains(0, seconds, 60 * seconds, 1800, 9000, 2.2, () => 1);
    },
  },
  ignite: {
    ...{ long: 0.6, db: -17 },
    make(m) {
      m.wash(0, 0.5, 150, 1100, (k) => k ** 0.4 * (1 - k) ** 1.6 * 2);
      m.grains(0, 0.45, 18, 1200, 6000, 0.6);
    },
  },
  puff: {
    ...{ long: 0.35, db: -20 },
    make: (m) => m.wash(0, 0.3, 300, 2600, (k) => k ** 0.25 * (1 - k) ** 2),
  },
  scrape: {
    ...{ long: ({ seconds }) => seconds, db: -18 },
    make(m, { stuff, seconds }) {
      const hard = !["grass", "sand", "snow", "earth", "water", "cloth"].includes(stuff);
      const [low, high] = hard ? [250, 2600] : [400, 4500];
      m.wash(0, seconds, low, high, (k) => 0.4 * swell(k ** 0.6));
      m.grains(0, seconds, 110 * seconds, low * 1.6, high * 1.6, 0.8);
      if (stuff === "wood") m.creak(0, seconds, 0.35, (k) => 0.7 * swell(k));
    },
  },
  shake: {
    ...{ long: ({ seconds }) => seconds, db: -16 },
    make(m, { stuff, size, seconds }) {
      // It goes to and fro this often in the picture.
      for (let at = 0; at < seconds - 0.05; at += m.between(0.04, 0.06))
        m.strike(at, stuff, (1 - at / seconds) * m.between(0.3, 1), {
          hard: 0.6,
          size: size * 0.5,
        });
    },
  },
  swish: {
    ...{ long: ({ seconds }) => clamp(seconds, 0.18, 0.5), db: -19 },
    make(m, { seconds }) {
      const long = clamp(seconds, 0.18, 0.5) * 0.95;
      m.wash(0, long, 500, 1800, (k) => swell(k ** 0.8) ** 2);
      m.wash(long * 0.15, long * 0.7, 1500, 6000, (k) => 0.6 * swell(k) ** 3);
    },
  },
  pop: {
    ...{ long: 0.2, db: -13 },
    make(m) {
      m.tone(0, m.near(420, 0.15), 1, 32, m.near(980, 0.15), 0.03);
      m.noise(0, 1500, 6000, 0.25, 0.0005, 0.003);
    },
  },
  poof: {
    ...{ long: 0.6, db: -15 },
    make(m) {
      m.tone(0, 160, 0.5, 26, 80, 0.03);
      m.wash(0, 0.5, 250, 3200, (k) => k ** 0.12 * (1 - k) ** 2.4);
    },
  },
  shimmer: {
    ...{ long: 1.4, db: -21 },
    make(m) {
      for (const [i, note] of [1047, 1319, 1568, 2093, 2637].entries()) {
        m.tone(i * 0.06, m.near(note, 0.002), 0.4, 3.2);
        m.tone(i * 0.06, m.near(note * 2.76, 0.004), 0.1, 9);
      }
    },
  },
  dig: {
    ...{ long: 0.7, db: -13 },
    make(m) {
      m.strike(0, "metal", 0.16, { hard: 0.7, size: 0.8 });
      m.press(0, "earth", 0.7);
      m.grains(0.004, 0.2, 90, 700, 4200, 1.3, (k) => (1 - k) ** 0.7);
      // What is lifted out falls down again.
      m.grains(0.32, 0.3, 45, 500, 2600, 0.35);
    },
  },
  munch: {
    ...{ long: 0.4, db: -19 },
    make(m) {
      m.grains(0, 0.09, 26, 900, 5200, 1, (k) => (1 - k) ** 0.5);
      m.noise(0, 250, 1200, 0.5, 0.004, 0.03);
      m.grains(m.between(0.16, 0.2), 0.08, 14, 700, 3400, 0.5);
    },
  },
  gulp: {
    ...{ long: 0.35, db: -15 },
    make(m) {
      m.tone(0, m.near(420), 0.7, 22, 190, 0.05);
      m.tone(0.12, m.near(210), 1, 20, 520, 0.09);
      m.bubble(0.13, 7, 0.3);
    },
  },
  splash: { long: 1, db: -13, make: (m, { size }) => m.splash(0, 1, clamp(size, 0.4, 1.6)) },
  clatter: {
    ...{ long: 1.1, db: -9 },
    make(m) {
      m.tone(0, 105, 0.8, 18, 60, 0.04);
      for (const stuff of ["wood", "metal", "glass"] as const) m.strike(0, stuff, 0.7);
      for (let at = 0.05; at < 0.8; at += m.between(0.035, 0.12))
        m.strike(
          at,
          (["wood", "metal", "glass", "wood"] as const)[Math.floor(m.random() * 4)]!,
          (1 - at) ** 2 * m.between(0.2, 0.7),
          { hard: 0.8, size: m.between(0.15, 0.7) },
        );
    },
  },
  boom: {
    ...{ long: 1.1, db: -7 },
    make(m) {
      m.tone(0, 150, 0.7, 6, 46, 0.07);
      // A phone plays nothing below 200 Hz, so the blow has to be heard higher up too.
      m.tone(0, 420, 0.6, 12, 210, 0.05);
      m.noise(0, 250, 2800, 1, 0.001, 0.07);
    },
  },
  boing: {
    ...{ long: 0.8, db: -14 },
    make(m) {
      const base = m.near(190, 0.1);
      // Wobbles faster and faster as it comes to rest.
      for (let at = 0, i = 0; at < 0.6; i++) {
        const long = 0.085 * 0.93 ** i;
        m.tone(at, base * 1.7, 0.8 * 0.84 ** i, 16, base, 0.03);
        m.tone(at, base * 5.1, 0.25 * 0.8 ** i, 30, base * 3, 0.03);
        at += long;
      }
    },
  },
  ding: {
    ...{ long: 1.4, db: -14 },
    make(m) {
      const base = m.near(1568, 0.03);
      m.tone(0, base, 0.8, 3.4);
      m.tone(0, base * 2.76, 0.35, 7);
      m.tone(0, base * 5.4, 0.15, 16);
    },
  },
  /** For a word that names no sound: two small notes, up. */
  blip: {
    ...{ long: 0.5, db: -16 },
    make(m) {
      const base = m.near(587, 0.08);
      for (const [at, times] of [
        [0, 1],
        [0.075, 1.5],
      ] as const) {
        m.tone(at, base * times, 0.7, 15);
        m.tone(at, base * times * 3.93, 0.2, 40);
      }
    },
  },
  grow: {
    ...{ long: ({ seconds }) => clamp(seconds, 0.3, 1.2), db: -18 },
    make(m, { seconds }) {
      const long = clamp(seconds, 0.3, 1.2);
      m.tone(0, m.near(170), 0.7, 2 / long, 620, long * 0.9);
      m.tone(0, m.near(342, 0.01), 0.25, 2 / long, 1240, long * 0.9);
    },
  },
  tap: {
    ...{ long: 0.7, db: -15 },
    make: (m) => m.strike(0, "glass", 1, { hard: 0.9, size: 0.7 }),
  },
} satisfies Record<string, Kind>;

/** How much of the dull weight of a step is heard under it, by ground. */
const BELOW: Partial<Record<Stuff, number>> = { stone: 0.35, wood: 0.2, earth: 0, water: 0 };

export type SoundName = keyof typeof KINDS;

/** One sound, with 1 as its loudest moment. The same chance gives the same sound. */
export function make(name: SoundName, random: () => number, told: Partial<Told> = {}) {
  const all: Told = { stuff: "wood", size: 1, seconds: 0.4, ...told };
  const { long, make: into } = KINDS[name] as Kind;
  const maker = new Maker(typeof long === "number" ? long : long(all), random);
  into(maker, all);
  return maker.done();
}
export const levelOf = (name: SoundName) => 10 ** (KINDS[name].db / 20);

/** What a scene may ask for by name. Whatever people do sounds by itself. */
export const MADE: Record<string, { about: string; sound: SoundName; stuff?: Stuff }> = {
  knock: { about: "one knock on a wooden door", sound: "knock" },
  step: { about: "one step on wood", sound: "step" },
  rattle: { about: "a door handle that is tried", sound: "handle" },
  tap: { about: "a spoon on a bowl", sound: "tap" },
  creak: { about: "old wood", sound: "creak" },
  slam: { about: "a heavy door", sound: "slam" },
  clatter: { about: "many things fall", sound: "clatter" },
  splash: { about: "into water", sound: "splash" },
  boing: { about: "a spring, funny", sound: "boing" },
  gulp: { about: "somebody swallows", sound: "gulp" },
  munch: { about: "one bite", sound: "munch" },
};

const WORDS: [RegExp, SoundName][] = [
  [/kno+ck|tok|rap/i, "knock"],
  [/cra+sh|sma+sh|clatter|clang/i, "clatter"],
  [/boo+m|ba+m|wha+m|thu+d|thu+mp|ba+ng/i, "boom"],
  [/sla+m/i, "slam"],
  [/spla+sh|splosh|plop|drip|bloo+p|blub/i, "splash"],
  [/boi+ng|bou?nce|spro/i, "boing"],
  [/poo+f|puff/i, "poof"],
  [/po+p|po+w/i, "pop"],
  [/di+ng|ti+ng|ri+ng|pi+ng|do+ng|bell/i, "ding"],
  [/whoo+sh|zoo+m|swi+sh|swoo+sh|zi+p/i, "swish"],
  [/crea+k|squea+k/i, "creak"],
  [/mu+nch|cru+nch|cho+mp|no+m|bi+te/i, "munch"],
  [/gu+lp|glu+g/i, "gulp"],
  [/bu*z+|za+p/i, "buzz"],
  [/cli+ck|ti+ck|sna+p/i, "switch"],
];
/** The small funny sound of a word that is drawn in the picture. */
export const soundOfWord = (word: string): SoundName =>
  WORDS.find(([like]) => word.split(/[^a-z]+/i).some((w) => w.match(like)?.index === 0))?.[1] ??
  "blip";
