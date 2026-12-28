import { expect, test } from "vitest";
import { Film, FPS, planFilm, wordsIn } from "../src/index.ts";
import * as stories from "./stories/index.ts";
import { hung, voicesOf } from "./told.ts";

test.each(Object.entries(stories))("every cut of the story %s is on its word", (_, story) => {
  const film = hung(story);
  const voices = voicesOf(film);
  const { plan, problems } = planFilm(Film.parse(film), voices);
  expect(problems).toEqual([]);
  // Counted here by hand, and not with the times that the plan gives.
  const spoken = plan.sound.lines.flatMap(({ from, voice, speed = 1 }) =>
    voices[voice!]!.words!.map(([at]) => from + at / speed),
  );
  let word = 0;
  for (const shot of plan.shots) {
    if (word) expect(Math.abs(shot.from / FPS - spoken[word]!)).toBeLessThan(1 / FPS);
    word += wordsIn(story.phrases[shot.id]!).length;
  }
  expect(word).toBe(spoken.length);
  // The numbers of the fast way of telling: words a minute, and the mean shot.
  expect((spoken.length * 60) / plan.seconds).toBeGreaterThan(200);
  expect(plan.seconds / plan.shots.length).toBeLessThan(1.6);
});
