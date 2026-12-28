import { expect, test } from "vitest";
import { checkFilm } from "../src/check.ts";
import { Figure, Film, type FilmInput, Place, planFilm, Score, Shot } from "../src/index.ts";
import { kitText } from "../src/kit.ts";
import { chordOf, noteOf, playScore, RATE, type Sound } from "../src/score.ts";

const SHOP: FilmInput = {
  title: "Test",
  cast: { tom: { kind: "person" }, ivy: { kind: "person", hair: "curls" } },
  places: {
    bakery: {
      from: "shop",
      people: {
        tom: { at: [-1.4, 1.2], facing: "ivy" },
        ivy: { at: [1.4, 1.2], facing: "tom" },
      },
    },
  },
  shots: [
    {
      ...{ id: "one", place: "bakery", seconds: 2, camera: { on: "ivy", size: "close" } },
      says: [{ who: "ivy", text: "Not the cake." }],
    },
    {
      ...{ id: "two", place: "bakery", seconds: 2, camera: { size: "full" } },
      sounds: [{ sound: "tap", at: 1, hit: true }],
    },
  ],
};
const plan = (change: Partial<FilmInput> = {}, voices = {}) =>
  planFilm(Film.parse({ ...SHOP, ...change }), voices);
const shot = (change: object) => ({ ...SHOP.shots[0]!, ...change });

test("tells everything that does not fit at once, with what there is instead", () => {
  const { problems } = plan({
    shots: [
      shot({ place: "moon" }),
      shot({ id: "b", says: [{ who: "bob", text: "Hello." }] }),
      shot({ id: "c", does: [{ who: "ivy", do: "walk" }] }),
      shot({ id: "d", camera: { on: "lamp-9" } }),
    ],
    score: { parts: [{ shot: "z", chords: "Dm H7", tune: "D5 X" }] },
  });
  const text = problems.join("\n");
  for (const part of [
    'no place "moon". There are: bakery',
    '"bob" speaks but is not in the cast',
    'ivy needs "to" for walk',
    'the camera is on "lamp-9" is not there',
    'no shot "z"',
    "H7, X cannot be played",
  ])
    expect(text).toContain(part);
});

test("a mouth goes on moving after a cut, for as long as the voice speaks", () => {
  const { plan: film } = plan(
    {
      shots: [shot({ says: [{ who: "ivy", text: "Not the cake.", voice: "v" }] }), SHOP.shots[1]!],
    },
    { v: { seconds: 3, loud: "555" } },
  );
  expect(film.shots[1]!.says).toMatchObject([{ who: "ivy", at: -2, seconds: 3, loud: "555" }]);
});

test("finds a cut that jumps, somebody in a wall, and a film where nothing sounds", () => {
  const same = shot({ id: "again" });
  const far = shot({ id: "wall", people: { ivy: { at: [9, 0] } } });
  const found = checkFilm(plan({ shots: [SHOP.shots[0]!, same, far] }).plan).join("\n");
  expect(found).toContain("shot again: it looks almost like shot one");
  expect(found).toContain("shot wall: ivy stands in a wall");
  expect(found).toContain("There is no music");
});

const played = (music: ReturnType<typeof playScore>) => {
  for (;;) {
    const { done, value } = music.next();
    if (done) return value as Sound | undefined;
  }
};
const loudness = ([left]: Sound, from: number, to: number) =>
  Math.sqrt(
    left.slice(from * RATE, to * RATE).reduce((a, v) => a + v * v, 0) / ((to - from) * RATE),
  );

test("the music is the same each time, is quiet before a big moment, and ends in silence", () => {
  const score = {
    tempo: 96,
    parts: [
      { shot: "one", chords: "Dm Bb", tune: "D5 F5 A5 -", play: ["box", "pluck", "strings"] },
    ],
  };
  const { plan: film } = plan({ score } as Partial<FilmInput>);
  const [one, two] = [played(playScore(film))!, played(playScore(film))!];
  expect(one[0]).toEqual(two[0]);
  expect(one[0].every(Number.isFinite)).toBe(true);
  // The big moment is at 3 seconds.
  expect(loudness(one, 2.85, 3)).toBeLessThan(loudness(one, 1, 2) * 0.02);
  expect(Math.abs(one[0].at(-1)!)).toBeLessThan(0.001);
});

test("reads chords and notes", () => {
  expect(chordOf("Bbm7")).toEqual({ root: 10, steps: [0, 3, 7, 10] });
  expect(chordOf("H")).toBeUndefined();
  expect(noteOf("A4")).toBe(69);
  expect(noteOf("Eb5")).toBe(75);
});

test("a model can send every example that it is shown", () => {
  const schemas = [Figure, Figure, Figure, Place, Shot, Score];
  const examples = kitText().match(/^\{".*?\}(?= |$)/gm)!;
  expect(examples).toHaveLength(schemas.length);
  for (const [i, example] of examples.entries())
    expect(schemas[i]!.safeParse(JSON.parse(example)).error?.message, example).toBeUndefined();
});
