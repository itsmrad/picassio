import { expect, test } from "vitest";
import { checkFilm } from "../src/check.ts";
import { Film, planFilm } from "../src/index.ts";
import * as stories from "./stories/index.ts";

test.each(Object.entries(stories))("the story %s can be filmed as it is", (name, story) => {
  const { plan, problems } = planFilm(Film.parse(story.film), story.voices);
  expect.soft(problems).toEqual([]);
  const { faults, flaws } = checkFilm(plan);
  expect.soft(faults).toEqual([]);
  const words = plan.sound.lines.flatMap((line) => line.text.split(/\s+/)).length;
  if (process.env.STORY_NOTES)
    console.log([name, `${words} words, ${plan.seconds.toFixed(1)}s`, ...flaws].join("\n"));
  expect.soft(words).toBeGreaterThanOrEqual(110);
  expect.soft(words).toBeLessThanOrEqual(150);
  expect.soft(plan.seconds).toBeGreaterThanOrEqual(32);
  expect.soft(plan.seconds).toBeLessThanOrEqual(46);
});
