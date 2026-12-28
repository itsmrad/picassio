import type { FilmPlan, PlannedShot } from "../plan.ts";
import { Desk, type Sound } from "../score.ts";
import { clamp, mix, seeded, wander } from "../sums.ts";
import { type Bed, type Beds, bedsOf } from "./beds.ts";
import { Maker, RATE } from "./make.ts";

/**
 * The quiet sound of each place, so that a film is never dead silent. It is put together from what is
 * there: the air of a room, a fridge, a fire, rain, crickets at night, the sea.
 */

type Layer = keyof typeof LAYERS;

/** Something that sounds now and then: a chirp, a drop, a spark. */
interface Now {
  /** From the end of one to the start of the next, in seconds: least and most. */
  every: [number, number];
  long: number;
  make: (m: Maker) => void;
  /** How much each one differs in loudness: 0 not, 1 down to nothing. */
  differs: number;
  room: number;
}
/** Something that never stops: noise between two pitches, loud as `swell` says. */
interface Always {
  bands: [low: number, high: number, loud: number][];
  swell: (t: number, side: number) => number;
}

const even = () => 1;
const gusts = (name: string, least: number) => (t: number, side: number) =>
  mix(least, 1, clamp(0.5 + 0.6 * wander(t * 0.7 + side * 0.4, name)) ** 1.5);

/** Four short pulses near 4.7 kHz, as field crickets have them. */
const cricket = (pitch: number) => (m: Maker) => {
  const own = m.near(pitch, 0.01);
  for (let n = 0; n < 4; n++) {
    const at = n * 0.037;
    const start = Math.round(at * RATE);
    const count = Math.round(0.021 * RATE);
    for (let i = 0; i < count; i++)
      m.out[start + i]! +=
        (0.55 + 0.15 * n) *
        Math.sin((Math.PI * i) / count) ** 1.2 *
        Math.sin((2 * Math.PI * own * i) / RATE);
  }
};
/** A few short notes that slide, each bird a little phrase. */
const bird = (m: Maker) => {
  const count = 2 + Math.floor(m.random() * 4);
  const base = m.between(2600, 4200);
  const way = m.between(0.75, 1.35);
  for (let n = 0; n < count; n++) {
    const long = m.between(0.05, 0.11);
    const start = Math.round((n * m.between(0.12, 0.15) + 0.01) * RATE);
    const length = Math.round(long * RATE);
    const from = m.near(base, 0.06);
    let phase = 0;
    for (let i = 0; i < length && start + i < m.out.length; i++) {
      const k = i / length;
      phase += (2 * Math.PI * from * mix(1, way, k) * (1 + 0.03 * Math.sin(k * 40))) / RATE;
      m.out[start + i]! += Math.sin(phase) * Math.sin(Math.PI * k) ** 1.5 * m.near(0.7, 0.01);
    }
  }
};

const LAYERS = {
  /** What a closed room has when nobody moves. The part over 300 Hz is what a phone can play. */
  air: {
    bands: [
      [60, 300, 1],
      [300, 1400, 0.9],
    ],
    swell: (t: number) => 1 + 0.12 * wander(t, "air"),
  },
  hum: {
    bands: [
      [96, 104, 0.5],
      [196, 204, 0.5],
      [296, 304, 0.25],
      [500, 1600, 0.12],
    ],
    swell: even,
  },
  wind: {
    bands: [
      [90, 420, 1],
      [420, 1300, 0.9],
    ],
    swell: gusts("wind", 0.25),
  },
  leaves: { bands: [[1400, 6000, 0.4]], swell: gusts("leaves", 0.1) },
  town: {
    bands: [
      [60, 260, 1],
      [260, 1100, 0.65],
    ],
    swell: gusts("town", 0.35),
  },
  rain: {
    bands: [
      [400, 2200, 0.4],
      [2200, 9000, 0.75],
    ],
    swell: (t: number) => 1 + 0.15 * wander(t, "rain"),
  },
  cave: {
    bands: [
      [70, 180, 1],
      [310, 350, 0.3],
      [560, 610, 0.15],
    ],
    swell: gusts("cave", 0.6),
  },
  sea: {
    bands: [
      [90, 500, 0.7],
      [500, 3800, 0.9],
    ],
    // A wave comes in for a third of its time, breaks, and runs out.
    swell: (t: number, side: number) => {
      const k = ((((t + side * 0.35) / 6.7) % 1) + 1) % 1;
      return 0.16 + 0.84 * (k < 0.35 ? (k / 0.35) ** 2.2 : Math.exp((0.35 - k) * 5));
    },
  },
  fire: { bands: [[70, 420, 0.8]], swell: (t: number) => 0.6 + 0.4 * wander(t * 7, "fire") },
} satisfies Record<string, Always>;

const TIMES = {
  crickets: { every: [0.22, 0.32], long: 0.16, make: cricket(4700), differs: 0.25, room: 0.05 },
  "far crickets": { every: [0.3, 0.9], long: 0.16, make: cricket(4300), differs: 0.6, room: 0.3 },
  birds: { every: [1.2, 4.2], long: 0.9, make: bird, differs: 0.7, room: 0.25 },
  drops: {
    ...{ every: [0.02, 0.12], long: 0.06, differs: 0.8, room: 0.05 },
    make: (m: Maker) =>
      m.random() < 0.5
        ? m.bubble(0, m.between(1.6, 4), 1)
        : m.noise(0, 2500, 8000, 1, 0.0004, 0.003),
  },
  drips: {
    every: [1.3, 3.6],
    long: 0.3,
    make: (m: Maker) => m.bubble(0, m.between(4, 8), 1),
    differs: 0.5,
    room: 0.9,
  },
  sparks: {
    every: [0.03, 0.5],
    long: 0.08,
    make: (m: Maker) => m.grains(0, 0.02, 4, 1200, 7000, 1),
    differs: 0.9,
    room: 0.05,
  },
  clock: {
    every: [0.5, 0.5],
    long: 0.12,
    make: (m: Maker) => m.strike(0, "hollow", 1, { hard: 0.9, size: 0.12 }),
    differs: 0.15,
    room: 0.2,
  },
} satisfies Record<
  string,
  { every: number[]; long: number; make: (m: Maker) => void; differs: number; room: number }
>;
type Times = keyof typeof TIMES;

/** How loud each is beside the others, from 0 to 1. */
export type Air = Partial<Record<Layer | Times, number>>;

const has = (shot: PlannedShot, like: RegExp) => shot.place.props.some((p) => like.test(p.prop));

/** Of ready places, what is heard there beside what follows from their ground and their things. */
const OWN: Record<string, Air> = {
  ...{ bakery: { fire: 0.15, hum: 0.2 }, shop: { hum: 0.35 }, hospital: { hum: 0.5 } },
  ...{ office: { hum: 0.25, clock: 0.3 }, "bus-stop": { town: 0.9, birds: 0.1 } },
  ...{ stage: { air: 0.4, hum: 0.12 }, park: { birds: 0.5, leaves: 0.45 } },
  ...{ square: { town: 0.4, birds: 0.25 }, playground: { town: 0.25, birds: 0.4 } },
  ...{ "throne-hall": { air: 0.5, fire: 0.12 }, "winter-gate": { wind: 0.85, air: 0.2 } },
  "war-camp": { wind: 0.7, fire: 0.35, sparks: 0.4 },
};

/** What is heard at a place, by what is there and by the hour. */
export function airOf(shot: PlannedShot): Air {
  const { place, mood, weather } = shot;
  const air: Air = {};
  const isDay = ["day", "golden", "grey", "cosy", "warm"].includes(mood);
  if (place.inside) {
    if (mood === "underground" || place.wall === "stone")
      Object.assign(air, { cave: 0.7, drips: 0.35 });
    else air.air = 0.6;
    if (has(shot, /^fridge$/)) air.hum = 0.5;
    if (has(shot, /^clock$/)) air.clock = 0.3;
    if (has(shot, /^window$/) && isDay) air.birds = 0.06;
  } else {
    const hasTown =
      has(shot, /^(house|tower|streetlight|car)$/) ||
      ["road", "paving", "cobbles"].includes(place.ground ?? "");
    if (hasTown) air.town = 0.7;
    if (mood === "scary" || mood === "red" || weather === "fog") air.wind = 0.7;
    else if (!hasTown) air.wind = 0.35;
    const isGreen = place.ground === "grass" || place.ground === "dirt" || !place.ground;
    if (isGreen && weather !== "rain") {
      air.leaves = 0.35;
      if (isDay) air.birds = 0.4;
      else Object.assign(air, { crickets: 0.22, "far crickets": 0.12 });
    }
    if (place.ground === "sand" || place.ground === "water")
      Object.assign(air, { sea: 0.8, wind: 0.2 });
    if (weather === "snow" || place.ground === "snow") air.wind = 0.6;
  }
  if (has(shot, /^(fireplace|campfire)$/)) Object.assign(air, { fire: 0.5, sparks: 0.6 });
  else if (has(shot, /^torch$/)) Object.assign(air, { fire: 0.25, sparks: 0.25 });
  // Inside, it falls on the roof.
  if (place.from && Object.hasOwn(OWN, place.from)) Object.assign(air, OWN[place.from]);
  if (weather === "rain")
    Object.assign(air, place.inside ? { rain: 0.25 } : { rain: 1, drops: 0.6 });
  return air;
}

/** What no recording has, so that it is drawn under one too. */
const DRAWN: (Layer | Times)[] = ["wind", "cave", "drips", "clock"];
/** All that is heard under a shot when there are recordings. */
export function soundsOf(shot: PlannedShot): { drawn: Air; beds: Partial<Record<Bed, number>> } {
  const beds = bedsOf(shot);
  const air = airOf(shot);
  // A recording from outside has its own wind, unless the weather wants more.
  if (beds.beach || (beds.park ?? 0) + (beds.forest ?? 0) > 0) delete air.wind;
  const drawn = DRAWN.filter((name) => air[name]).map((name) => [name, air[name]! * 0.8]);
  return { drawn: Object.fromEntries(drawn), beds };
}

/** One place becomes the next in this time, in seconds. */
const CHANGE = 0.12;
/** Before a big moment it draws back, so that the moment is big. */
const HUSH = { before: 0.55, after: 0.5, to: 0.2 };

/** Loudness of one layer over the film. */
function curveOf<Name extends string>(
  plan: Pick<FilmPlan, "shots" | "sound">,
  name: Name,
  airs: Partial<Record<Name, number>>[],
) {
  const steps = plan.shots.map((shot, i) => [shot.from / 24, airs[i]![name] ?? 0] as const);
  const hits = plan.sound.noises.filter((n) => n.hit).map((n) => n.from);
  return (t: number) => {
    let loud = steps[0]![1];
    for (const [from, next] of steps) loud = mix(loud, next, clamp((t - from) / CHANGE + 0.5));
    for (const hit of hits) {
      if (t < hit - HUSH.before || t > hit + HUSH.after) continue;
      const down = t < hit ? (t - hit + HUSH.before) / 0.2 : 1 - (t - hit) / HUSH.after;
      loud *= mix(1, HUSH.to, clamp(down));
    }
    return loud;
  };
}

export function* playRooms(
  plan: Pick<FilmPlan, "shots" | "sound" | "seconds">,
  recorded?: Beds,
): Generator<undefined, Sound | undefined> {
  if (!plan.shots.length) return;
  const desk = new Desk(plan.seconds);
  const all = plan.shots.map(recorded ? soundsOf : (shot) => ({ drawn: airOf(shot), beds: {} }));
  const airs = all.map(({ drawn }) => drawn);
  const used = new Set(airs.flatMap((air) => Object.keys(air)));
  for (const [name, bed] of Object.entries(recorded ?? {}) as [Bed, Sound][]) {
    const curve = curveOf(
      plan,
      name,
      all.map(({ beds }): Partial<Record<Bed, number>> => beds),
    );
    // Each film begins somewhere else in it.
    const from = Math.floor(seeded(`${name}/${plan.seconds}`)() * bed[0].length);
    let now = 0;
    for (let i = 0; i < desk.length; i++) {
      if (i % 480 === 0) now = curve(i / RATE);
      for (const side of [0, 1] as const)
        desk.dry[side][i]! += bed[side][(from + i) % bed[side].length]! * now;
    }
    yield;
  }
  for (const [name, { bands, swell }] of Object.entries(LAYERS) as [Layer, Always][]) {
    if (!used.has(name)) continue;
    const curve = curveOf(plan, name, airs);
    for (const side of [0, 1] as const) {
      const into = desk.dry[side];
      for (const [n, [low, high, loud]] of bands.entries()) {
        // Left and right are not the same noise, which is what makes it wide.
        const noise = new Maker(plan.seconds, seeded(`${name}/${side}/${n}`));
        let now = 0;
        noise.wash(0, plan.seconds, low, high, (k) => {
          // Worked out now and then, since it changes slowly.
          const t = k * plan.seconds;
          if (Math.round(t * RATE) % 480 === 0) now = curve(t) * swell(t, side) * loud;
          return now;
        });
        for (let i = 0; i < into.length; i++) into[i]! += noise.out[i]! * 0.1;
        yield;
      }
    }
  }
  for (const [name, now] of Object.entries(TIMES) as [Times, Now][]) {
    if (!used.has(name)) continue;
    const curve = curveOf(plan, name, airs);
    const random = seeded(`${name}/when`);
    for (let at = random() * now.every[1]; at < plan.seconds; ) {
      const loud = curve(at) * (1 - now.differs * random()) * 0.25;
      if (loud > 0.001) {
        const maker = new Maker(now.long, random);
        now.make(maker);
        const { out } = maker;
        const pan = now.every[0] === now.every[1] ? 0.3 : random() * 1.6 - 0.8;
        desk.play(at, now.long, pan, now.room, (i) => (out[i] ?? 0) * loud);
      }
      at += (name === "clock" ? 0 : now.long) + mix(...now.every, random());
    }
    yield;
  }
  return yield* desk.finish((at) => Math.min(1, at / 0.03, (plan.seconds - at) / 0.4));
}
