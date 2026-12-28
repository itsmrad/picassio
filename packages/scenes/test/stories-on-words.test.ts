import { expect, test } from "vitest";
import { Film, type FilmInput, FPS, planFilm, type Voices, wordsIn } from "../src/index.ts";
import * as stories from "./stories/index.ts";
import type { Story } from "./stories/tell.ts";

/** The same story as one narration, with each shot hung on the first words of its phrase. */
function hung({ film, phrases }: Story): FilmInput {
  const narration = film.shots.flatMap(({ says = [] }) =>
    says.map(({ who, text }, i) => ({ who, text, voice: `${text}${i}` })),
  );
  const shots = film.shots.map(({ says: _, seconds: _s, ...shot }) => ({
    ...shot,
    on: phrases[shot.id]!,
  }));
  return { ...film, narration, pace: 230, shots };
}

/** Made-up voices with an uneven pace, as people have: when each word is said is known. */
const voicesOf = ({ narration = [] }: FilmInput): Voices =>
  Object.fromEntries(
    narration.map(({ text, voice }) => {
      let at = 0.04;
      const words = wordsIn(text).map(({ text: word }, i): [number, number] => {
        const from = at;
        at += 0.1 + word.length * (0.024 + ((i * 5 + text.length) % 4) * 0.007);
        const to = at;
        at += /[.,!?]$/.test(word) ? 0.14 : 0.01;
        return [from, to];
      });
      return [voice!, { seconds: words.at(-1)![1], words }];
    }),
  );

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
