import { describe, expect, test } from "vitest";
import { Recipe } from "../../src/style/recipe.ts";
import { ANIME_SCENE, BLOCKY_JOKE } from "../../src/style/recipe-examples.ts";

const problems = (change: (recipe: Recipe) => void) => {
  const recipe = structuredClone(BLOCKY_JOKE);
  change(recipe);
  return Recipe.safeParse(recipe).error?.issues.map((i) => i.message) ?? [];
};

const STRANGER = 'Shot s01 still has "stranger", who is not one of the characters.';

describe("a recipe", () => {
  test("survives being saved", () => {
    for (const recipe of [BLOCKY_JOKE, ANIME_SCENE]) {
      expect(Recipe.parse(JSON.parse(JSON.stringify(recipe)))).toEqual(recipe);
    }
  });

  test("only points to characters, places, and shots that it has", () => {
    expect(problems((r) => r.shots[0]!.cast.push("stranger"))).toEqual([STRANGER]);
    expect(problems((r) => r.shots[0]!.says.push({ who: "stranger", words: "Hi" }))).toEqual([
      STRANGER,
    ]);
    expect(problems((r) => r.shots[0]!.says.push({ who: "narrator", words: "Hi" }))).toEqual([]);
    expect(problems((r) => Object.assign(r.shots[0]!, { place: "moon" }))).toEqual([
      'No place "moon".',
    ]);
    expect(problems((r) => Object.assign(r.cast[0]!, { bestShot: "s99" }))).toEqual([
      'No shot "s99".',
    ]);
  });

  test("has shots that follow each other, and story parts that add up", () => {
    expect(problems((r) => Object.assign(r.shots[1]!, { startMs: 100 }))).toEqual([
      "Shots must follow each other.",
    ]);
    expect(problems((r) => Object.assign(r.shots.at(-1)!, { endMs: 99_000 }))).toEqual([
      "A shot ends after the video.",
    ]);
    expect(problems((r) => r.format.beats.pop())).toEqual([
      "The parts of the story must add up to 1.",
    ]);
  });
});
