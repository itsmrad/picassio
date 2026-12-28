import { expect, test } from "vitest";
import { Acting } from "../src/act.ts";
import { bedsOf } from "../src/foley/beds.ts";
import { contactsOf, stuffOf } from "../src/foley/contacts.ts";
import { STUFFS, type Stuff } from "../src/foley/make.ts";
import { Recorded } from "../src/foley/recorded.ts";
import { airOf, playRooms, soundsOf } from "../src/foley/rooms.ts";
import { KINDS, make, type SoundName, soundOfWord } from "../src/foley/sounds.ts";
import { TAKES } from "../src/foley/takes.ts";
import { heardIn, playFoley } from "../src/foley/track.ts";
import { Film, type FilmInput, Prop, planFilm } from "../src/index.ts";
import { PLACES } from "../src/ready.ts";
import { Desk, RATE, type Sound } from "../src/score.ts";
import { seeded } from "../src/sums.ts";

/** Within one frame, nobody notices that a sound and a picture are apart. */
const FRAME = 1 / 24;

type ShotInput = Partial<FilmInput["shots"][number]>;
const film = (shots: ShotInput[], from = "bedroom") =>
  planFilm(
    Film.parse({
      title: "Test",
      cast: {
        ivy: { kind: "person" },
        rex: { kind: "animal", animal: "dog" },
      },
      places: {
        here: { from, people: { ivy: { at: [-2, 2.8] }, rex: { at: [2, 2.8] } } },
      },
      shots: shots.map((shot, i) => ({ id: `s${i}`, place: "here", seconds: 3, ...shot })),
    }),
  ).plan;
const heard = (does: ShotInput["does"], from?: string) => {
  const shot = film([{ does }], from).shots[0]!;
  return { all: contactsOf(shot).filter((c) => c.sound !== "rustle"), acting: new Acting(shot) };
};
const played = (playing: Generator<undefined, Sound | undefined>) => {
  for (;;) {
    const { done, value } = playing.next();
    if (done) return value as Sound | undefined;
  }
};
/** The moment within the span at which this is largest. */
const peak = (from: number, to: number, of: (t: number) => number) => {
  let best = from;
  for (let t = from; t <= to; t += 0.002) if (of(t) > of(best)) best = t;
  return best;
};
const loudness = ([left]: Sound, from: number, to: number) =>
  Math.sqrt(
    left.slice(from * RATE, to * RATE).reduce((a, v) => a + v * v, 0) / ((to - from) * RATE),
  );

test("a step is heard when the drawn foot lands, on the ground that is there", () => {
  const walk = [{ who: "ivy", do: "walk" as const, to: [3, 2.8] as [number, number], at: 0.2 }];
  const { all, acting } = heard(walk, "street");
  expect(all.length).toBeGreaterThan(3);
  expect(new Set(all.map((c) => `${c.sound} ${c.stuff}`))).toEqual(new Set(["step stone"]));
  const apart = (t: number) => {
    const { legL, legR } = acting.pose("ivy", t);
    return Math.abs(legL - legR);
  };
  for (const { at } of all.slice(0, -1))
    expect(Math.abs(peak(at - 0.15, at + 0.15, apart) - at), `at ${at}`).toBeLessThan(FRAME);
  for (const [place, stuff] of [
    ["forest", "grass"],
    ["beach", "sand"],
    ["snowy-hut", "snow"],
    ["village", "earth"],
  ] as const)
    expect(heard(walk, place).all[0]?.stuff, place).toBe(stuff);
  // Over the rug a step is soft, and beside it the floor is wood.
  const across = [{ who: "ivy", do: "walk" as const, to: [0.9, 0.9] as [number, number] }];
  expect(new Set(heard(across).all.map((c) => c.stuff))).toEqual(new Set(["wood", "cloth"]));
  expect(heard([{ who: "rex", do: "walk", to: "ivy" }]).all[0]?.sound).toBe("paws");
});

test("nothing is heard after the picture that makes it", () => {
  const { shots, sound, seconds } = film([
    { seconds: 1, does: [{ who: "door", do: "open", at: 0.1, for: 5 }] },
    { seconds: 1, does: [{ who: "bed", do: "shake", at: 0.4, for: 180 }] },
    { seconds: 1, does: [{ who: "ivy", do: "clap", at: 0.4, for: 180 }] },
  ]);
  const all = heardIn({ shots, sound });
  expect(all.map((h) => h.sound)).toEqual(expect.arrayContaining(["creak", "shake", "clap"]));
  for (const { at, seconds: long, why } of all) {
    const shot = shots.findLast((one) => one.from / 24 <= at + 1e-6)!;
    expect(at + long, why).toBeLessThanOrEqual((shot.from + shot.frames) / 24 + 1e-6);
  }
  expect(played(playFoley({ shots, sound, seconds }))![0]).toHaveLength(3 * RATE);
});

test("the server can do something else while a long sound is put together", () => {
  const steps = [...new Desk(1).finish(() => 1)];
  // Each is one pass over the sound: six echoes and four that blur them, left and right.
  expect(steps.length).toBeGreaterThanOrEqual(20);
});

test("knocks, falls, and jumps are heard at the moment of the movement that makes them", () => {
  const knock = heard([{ who: "ivy", do: "knock", to: "door", at: 0.3, for: 1.4 }]);
  expect(knock.all.map((c) => `${c.sound} ${c.stuff}`)).toEqual(Array(3).fill("knock wood"));
  for (const { at } of knock.all) {
    const fist = peak(at - 0.15, at + 0.15, (t) => knock.acting.pose("ivy", t).armR[2]);
    expect(Math.abs(fist - at)).toBeLessThan(FRAME);
  }
  const clap = heard([{ who: "ivy", do: "clap", at: 0.3 }]);
  const inwards = (t: number) => {
    const [x, y, z] = clap.acting.pose("ivy", t).armL;
    return x / Math.hypot(x, y, z);
  };
  expect(clap.all.length).toBeGreaterThan(1);
  // The shoulder is 0.79 from the middle, a hand 0.98 from the shoulder, and half a hand is 0.2 wide.
  for (const { at } of clap.all) expect(0.79 - 0.98 * inwards(at)).toBeCloseTo(0.2, 1);
  const jump = heard([{ who: "ivy", do: "jump", at: 0.5 }]);
  const high = (t: number) => jump.acting.pose("ivy", t).at[1];
  const lands = jump.all.at(-1)!.at;
  expect(high(lands - FRAME)).toBeGreaterThan(0.1);
  expect(high(lands + FRAME)).toBeLessThan(0.02);
  const fall = heard([{ who: "ivy", do: "fall", at: 0.5 }]);
  const down = fall.all.find((c) => c.sound === "thump")!.at;
  const lean = (t: number) => fall.acting.pose("ivy", t).lean;
  expect(lean(down)).toBeLessThan(lean(down - 2 * FRAME) - 0.2);
  const shut = heard([
    { who: "door", do: "open", at: 0 },
    { who: "door", do: "close", at: 1 },
  ]);
  const slam = shut.all.find((c) => c.sound === "slam")!.at;
  expect(shut.acting.prop("door", slam - FRAME).open).toBeGreaterThan(0);
  expect(shut.acting.prop("door", slam + 0.001).open).toBeLessThan(0.001);
});

test("a thing sounds like what it is made of", () => {
  const stuff = (prop: string) => stuffOf(Prop.parse({ prop }));
  expect(["door", "table", "fridge", "bed", "rock", "cup", "tree"].map(stuff)).toEqual([
    ...["wood", "wood", "metal", "cloth", "stone", "glass", "grass"],
  ]);
});

test("a sound that is written near a contact is brought to it, and one that stands alone stays", () => {
  const { shots, sound } = film([
    {
      does: [{ who: "ivy", do: "knock", to: "door", at: 1, for: 0.9 }],
      sounds: [
        { sound: "knock", at: 1, word: "KNOCK", hit: true },
        { sound: "pop", at: 1.05, word: "2" },
        { sound: "knock", at: 2.6 },
      ],
    },
  ]);
  const [first, second] = contactsOf(shots[0]!);
  expect(sound.noises.map((n) => n.from)).toEqual([expect.closeTo(first!.at, 3), 1.05, 2.6]);
  // The picture trembles when it is heard.
  expect(shots[0]!.hits).toEqual([expect.closeTo(first!.at, 3)]);
  // It is not heard twice.
  const track = heardIn({ shots, sound });
  expect(track.map((h) => h.at)).toEqual([
    ...[1.05, expect.closeTo(first!.at, 3), expect.closeTo(second!.at, 3), 2.6],
  ]);
  expect(track[1]!.louder).toBeGreaterThan(track[2]!.louder);
});

test("each sound is whole, begins at once, and is never the same twice", () => {
  const late = new Set(["creak", "scrape", "swish", "rustle", "ignite", "puff", "buzz", "grow"]);
  for (const name of Object.keys(KINDS) as SoundName[]) {
    for (const stuff of name === "step" ? STUFFS : (["wood", "water"] as Stuff[])) {
      const [one, same, other] = ["a", "a", "b"].map((n) => make(name, seeded(n), { stuff }));
      expect(one!.every(Number.isFinite), `${name} ${stuff}`).toBe(true);
      expect(Math.max(...one!.map(Math.abs)), `${name} ${stuff}`).toBeCloseTo(1, 1);
      expect(one).toEqual(same);
      expect(one, `${name} ${stuff}`).not.toEqual(other);
      if (late.has(name)) continue;
      const soon = Math.max(...one!.slice(0, FRAME * RATE).map(Math.abs));
      expect(soon, `${name} ${stuff} begins late`).toBeGreaterThan(0.25);
    }
  }
});

test("two steps in a row differ, and the same film sounds the same again", () => {
  const plan = film(
    [{ does: [{ who: "ivy", do: "walk", to: [3, 2.8], at: 0.1 }], seconds: 2.5 }],
    "street",
  );
  const [one, two] = [played(playFoley(plan))!, played(playFoley(plan))!];
  expect(one[0]).toEqual(two[0]);
  const [a, b] = heardIn(plan).map(({ at }) => {
    const from = Math.round(at * RATE);
    return one[0].slice(from, from + 2000);
  });
  expect(a!.some((v, i) => Math.abs(v - b![i]!) > 0.01)).toBe(true);
});

test("no place is dead silent, and all draw back before a big moment", () => {
  const airs = new Set<string>();
  for (const from of Object.keys(PLACES)) {
    const plan = film([{ sounds: [{ sound: "tap", at: 2, hit: true }] }], from);
    airs.add(JSON.stringify(airOf(plan.shots[0]!)));
    const room = played(playRooms(plan))!;
    for (const at of [0.1, 0.6, 1.1])
      expect(loudness(room, at, at + 0.3), from).toBeGreaterThan(0.001);
    expect(loudness(room, 1.8, 1.99), from).toBeLessThan(loudness(room, 0.6, 1.4) * 0.6);
  }
  // Nearly each place has a sound of its own.
  expect(airs.size).toBeGreaterThan(Object.keys(PLACES).length * 0.7);
});

test("a word that is drawn sounds like what it says", () => {
  const words = ["CRASH", "Booom!", "SPLASH", "Pop", "ding dong", "STRING", "HMM"];
  expect(words.map(soundOfWord)).toEqual([
    ...["clatter", "boom", "splash", "pop", "ding", undefined, undefined],
  ]);
});

test("no recorded take is heard again before two others, and a large thing sounds lower", () => {
  const ends = Object.values(TAKES).flatMap((takes) => takes.map(([from, count]) => from + count));
  // Each take holds its own number, so that one can tell which was played.
  const wave = new Float32Array(Math.max(...ends) + 2);
  for (const [n, [from, count]] of TAKES["step wood"]!.entries())
    wave.fill((n + 1) / 10, from, from + count + 1);
  const recorded = new Recorded(wave);
  const told = { stuff: "wood" as Stuff, size: 1, seconds: 0.4 };
  const random = seeded("walk");
  const played = Array.from({ length: 40 }, () => recorded.play("step", random, told)![9]!);
  for (const [i, one] of played.entries())
    expect(played.slice(Math.max(0, i - 2), i)).not.toContain(one);
  expect(new Set(played).size).toBe(5);
  const long = (size: number) => recorded.play("step", () => 0.5, { ...told, size })!.length;
  expect(long(2)).toBeGreaterThan(long(0.5));
  // What was not recorded is drawn.
  expect(recorded.play("swish", random, told)).toBeUndefined();
});

test("each place has its own recording, and nobody murmurs where nobody is", () => {
  const shotIn = (from: string, more: ShotInput = {}, crowd?: number) =>
    planFilm(
      Film.parse({
        title: "Test",
        cast: { ivy: { kind: "person" } },
        places: { here: { from, crowd, people: { ivy: { at: [0, 2.8] } } } },
        shots: [{ id: "s", place: "here", seconds: 3, ...more }],
      }),
    ).plan.shots[0]!;
  const beds = (...of: Parameters<typeof shotIn>) => Object.keys(bedsOf(shotIn(...of)));
  const places = ["square", "street", "bus-stop", "park", "playground", "beach", "classroom"];
  places.push("bakery", "shop", "kitchen", "bedroom", "office", "hospital", "stage");
  for (const place of places) expect(beds(place), place).toContain(place);
  expect(beds("forest-edge")).toEqual(["forest"]);
  for (const place of ["classroom", "bakery", "shop", "stage", "playground", "square"]) {
    expect(beds(place, {}, 0), place).not.toContain(place);
    expect(beds(place, { mood: "scary" }), place).not.toContain(place);
  }
  expect(beds("park", { mood: "moonlight" })).toEqual(["night"]);
  expect(beds("park", { weather: "rain" })).toContain("rain");
  // What was not recorded, such as a cave, is still drawn.
  for (const from of Object.keys(PLACES)) {
    const { drawn, beds } = soundsOf(shotIn(from));
    expect(Object.keys({ ...drawn, ...beds }).length, from).toBeGreaterThan(0);
  }
  // A recording takes the place of what was drawn, and is not laid over it.
  expect(soundsOf(shotIn("hut", { weather: "rain" })).drawn).toEqual({});
});
