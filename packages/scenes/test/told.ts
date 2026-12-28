import { type FilmInput, type Voices, wordsIn } from "../src/index.ts";
import type { Story } from "./stories/tell.ts";

/** The same story as one narration, with each shot hung on the first words of its phrase. */
export function hung({ film, phrases }: Pick<Story, "film" | "phrases">): FilmInput {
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
export const voicesOf = ({ narration = [] }: FilmInput): Voices =>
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
