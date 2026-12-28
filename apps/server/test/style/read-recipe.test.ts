import { describe, expect, test } from "vitest";
import {
  frameTimes,
  guessUsd,
  numberShots,
  putTogether,
  type RecipeFacts,
  type Seen,
  splitLines,
} from "../../src/style/read-recipe.ts";
import { Recipe } from "../../src/style/recipe.ts";

const say = (text: string, from: number) =>
  text.split(" ").map((word, i) => ({
    text: word,
    startMs: from + i * 200,
    endMs: from + i * 200 + 180,
  }));
const shots = numberShots([
  { startMs: 0, endMs: 2000, into: "cut", camera: "still" },
  { startMs: 2000, endMs: 5000, into: "crossfade", camera: "pan" },
]);
const facts: RecipeFacts = {
  ...{ aspect: "9:16", durationMs: 5000, shots, language: "en", languageGuessed: false },
  words: [...say("I can fly. No you cannot.", 300), ...say("He could not.", 3000)],
  wordsPerMin: 120,
  music: { present: true, sure: 0.8, bpm: 100 },
};
const sure = { sure: 0.9, shot: "s02", unclear: "" };
const seenShot = (id: string): Seen["shots"][number] => ({
  ...{ id, framing: "Both", camera: "Still", moves: true, cast: ["Tall One"], place: "street" },
  ...{ action: "They talk", text: "", sound: "", layout: "full", beside: "nothing" },
});
const seen: Seen = {
  cast: ["Tall One", "tall one", "narrator"].map((id) => ({
    ...{ id, role: "Boasts", look: "Blocky figure", voice: "", bestShot: "s01" },
  })),
  places: [{ id: "street", look: "A street", bestShot: "s99" }],
  shots: [seenShot("s01"), seenShot("s02")],
  speakers: [
    { line: 1, who: "tall one" },
    { line: 2, who: "somebody" },
    { line: 3, who: "narrator" },
  ],
  wordsFit: true,
  look: {
    ...{ rendering: "Blocks", lighting: "", lens: "", colours: "", background: "" },
    imperfections: "",
  },
  ...{ medium: "blocky-3d", kind: "Two blocky figures talk." },
  format: {
    ...{ hook: "A claim", turn: "", ending: "A fall", loops: false },
    beats: [
      { name: "claim", startsAtSecond: 0.4 },
      { name: "fall", startsAtSecond: 3 },
      { name: "end", startsAtSecond: 99 },
    ],
  },
  ...{ narratorManner: "Dry", musicMood: "Silly" },
  sure: {
    ...{ kind: sure, medium: sure, look: sure, cast: sure, places: sure, format: sure },
    ...{ shots: sure, speakers: sure },
  },
};

describe("reading a recipe", () => {
  test("what is said is split at cuts, pauses, and the end of a sentence", () => {
    expect(splitLines(facts.words!, shots)).toEqual([
      { shot: "s01", words: "I can fly." },
      { shot: "s01", words: "No you cannot." },
      { shot: "s02", words: "He could not." },
    ]);
  });

  test("figures stay whole, and the rest of a transition is no shot", () => {
    const paid = numberShots([
      { startMs: 0, endMs: 60, into: "cut", camera: "still" },
      { startMs: 60, endMs: 3000, into: "crossfade", camera: "still" },
    ]);
    expect(paid).toMatchObject([{ id: "s01", startMs: 0, endMs: 3000 }]);
    const ending = numberShots([
      { startMs: 0, endMs: 2966, into: "cut", camera: "still" },
      { startMs: 2966, endMs: 3000, into: "crossfade", camera: "still" },
    ]);
    expect(ending).toMatchObject([{ id: "s01", startMs: 0, endMs: 3000, into: "cut" }]);
    expect(splitLines(say("Pay $48 ,000 now.", 100), paid)).toMatchObject([
      { words: "Pay $48,000 now." },
    ]);
  });

  test("measured times and words stay, and what a model says fits around them", () => {
    const recipe = putTogether(facts, seen);
    expect(recipe.shots.map((s) => [s.startMs, s.endMs, s.into])).toEqual([
      [0, 2000, "cut"],
      [2000, 5000, "crossfade"],
    ]);
    expect(recipe.shots.flatMap((s) => s.says)).toEqual([
      { who: "tall-one", words: "I can fly." },
      { who: "narrator", words: "No you cannot." },
      { who: "narrator", words: "He could not." },
    ]);
    // Two with one name, and one called like the narrator, each get an id of their own.
    expect(recipe.cast.map((c) => c.id)).toEqual(["tall-one", "tall-one-2", "narrator-2"]);
    expect(recipe.shots[0]!.cast).toEqual(["tall-one"]);
    expect(recipe.places[0]).not.toHaveProperty("bestShot");
    expect(recipe.format.beats.map((b) => b.share)).toEqual([0.6, 0.4]);
    expect(recipe.narrator).toMatchObject({ present: true, language: "en", wordsPerMin: 120 });
    expect(recipe.music).toEqual({ present: true, mood: "Silly", bpm: 100 });
    expect(recipe.sure.shots.unclear).toContain("Who says some of the lines");
    expect(recipe.sure.kind.atMs).toBe(2000);
  });

  test("long names get short ids, and stay apart", () => {
    const names = ["boy-with-a-red-cap-and-a-dog", "boy-with-a-red-cap-and-a-cat"];
    const recipe = putTogether(facts, {
      ...seen,
      cast: names.map((id) => ({ ...seen.cast[0]!, id })),
      shots: [{ ...seenShot("s01"), cast: [names[1]!] }],
    });
    expect(recipe.cast.map((c) => c.id)).toEqual(["boy-with-a-red-cap", "boy-with-a-red-2"]);
    expect(recipe.shots[0]!.cast).toEqual(["boy-with-a-red-2"]);
  });

  test("a poor answer still gives a recipe, which says what is missing", () => {
    const poor: Seen = {
      ...seen,
      ...{ cast: [], places: [], shots: [], speakers: [], kind: " ", wordsFit: false },
      format: { ...seen.format, beats: [], hook: "" },
    };
    const recipe = putTogether(facts, poor);
    expect(Recipe.parse(recipe)).toEqual(recipe);
    expect(recipe.shots.flatMap((s) => s.says)).toEqual([]);
    expect(recipe.sure.shots.unclear).toContain("s01, s02");
    expect(recipe.sure.narrator).toMatchObject({ sure: 0.2 });
    expect(recipe.sure.narrator.unclear).toContain("could not be written down");
  });

  test("long shots are looked at more often, within what a model takes", () => {
    expect(frameTimes(shots).map((t) => t.length)).toEqual([3, 3]);
    const many = Array.from({ length: 90 }, (_, i) => ({
      startMs: i * 2000,
      endMs: (i + 1) * 2000,
    }));
    const times = frameTimes(many);
    expect(times.every((t) => t.length >= 1)).toBe(true);
    expect(times.flat().length).toBeLessThanOrEqual(160);
    expect(
      times.every((t, i) => t.every((ms) => ms > many[i]!.startMs && ms < many[i]!.endMs)),
    ).toBe(true);
  });

  test("the guessed price fits what real videos cost", () => {
    const real = [
      { ms: 66_100, shots: 6, usd: 0.0717 },
      { ms: 156_363, shots: 12, usd: 0.1087 },
      { ms: 170_067, shots: 28, usd: 0.1699 },
    ];
    for (const { ms, shots: count, usd } of real) {
      for (const { low, high } of [guessUsd(ms, count), guessUsd(ms)]) {
        expect(low).toBeLessThan(usd);
        expect(high).toBeGreaterThan(usd);
      }
    }
  });
});
