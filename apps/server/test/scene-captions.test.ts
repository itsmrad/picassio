import { applyOps, emptyProject } from "@picassio/core";
import { Film, type FilmInput, planFilm, type SaidWord, type Voices } from "@picassio/scenes";
import { expect, test } from "vitest";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { captionStyle, filmCaptions, groupWords } from "../src/scenes/captions.ts";
import { changed, check } from "../src/scenes/change.ts";
import { arrange } from "../src/scenes/place.ts";
import { wordTimes } from "../src/scenes/voices.ts";

const said = (text: string, each = 0.3): SaidWord[] =>
  text.split(" ").map((word, i) => ({ text: word, from: i * each, to: (i + 1) * each - 0.02 }));
const read = (groups: SaidWord[][]) => groups.map((g) => g.map((w) => w.text).join(" "));

test("captions are read in small groups that end where the sentence or the picture does", () => {
  const words = said("Everyone here wears a hat. Big hats, small ones");
  expect(read(groupWords(words, []))).toEqual([
    "Everyone here wears",
    "a hat.",
    "Big hats,",
    "small ones",
  ]);
  // The picture cuts on "wears", half a frame late.
  expect(read(groupWords(said("he never wears hats"), [0.62]))).toEqual(["he never", "wears hats"]);
  const late = said("he never wears hats").map((w, i) =>
    i < 2 ? w : { ...w, from: w.from + 1, to: w.to + 1 },
  );
  expect(read(groupWords(late, []))).toEqual(["he never", "wears hats"]);
});

const FILM: FilmInput = {
  title: "Hats",
  cast: { gus: { kind: "person" } },
  places: { square: { from: "street", people: { gus: { at: [0, 1.2] } } } },
  pace: 200,
  narration: [{ text: "Everyone wears a hat.", voice: "v" }, { text: "Not *Gus*." }],
  shots: [
    { id: "a", place: "square" },
    { id: "b", place: "square", on: "hat", camera: { on: "gus", size: "close" } },
  ],
};
const voices: Voices = {
  v: {
    seconds: 2,
    words: [
      [0.1, 0.6],
      [0.65, 1],
      [1.05, 1.1],
      [1.2, 2],
    ],
  },
};

test("captions stand on the spoken word, and a stressed one is in colour", () => {
  const { plan, problems } = planFilm(Film.parse(FILM), voices);
  expect(problems).toEqual([]);
  const canvas = emptyProject({ width: 1080, height: 1920 }).canvas;
  const style = captionStyle(canvas);
  const clips = filmCaptions(plan, style, canvas, 5000);
  const words = plan.sound.lines.flatMap((line) => line.words);
  for (const clip of clips)
    for (const word of clip.words) {
      const one = words.find((w) => w.text === word.text)!;
      expect(Math.abs(clip.startMs + word.startMs - 5000 - one.from * 1000)).toBeLessThan(2);
    }
  expect(clips.flatMap((c) => c.words).filter((w) => w.emphasis)).toMatchObject([{ text: "Gus." }]);
  for (const [i, clip] of clips.entries())
    expect(clip.startMs + clip.durationMs).toBeLessThanOrEqual(clips[i + 1]?.startMs ?? 1e9);
  expect(style).toMatchObject({ highlight: "none", wordsPerCue: 3 });
  for (const { y = style.y } of clips) {
    expect(y - style.text.size).toBeGreaterThan(0.14);
    expect(y + style.text.size).toBeLessThan(0.66);
  }
});

test("a voice that is played faster keeps its whole length on the timeline", () => {
  const { plan } = planFilm(Film.parse(FILM), voices);
  const asset = (id: string, kind: "video" | "audio", durationMs: number) =>
    ({
      id,
      kind,
      name: id,
      durationMs,
      width: 1080,
      height: 1920,
      hasAudio: true,
    }) as unknown as Asset;
  const doc = emptyProject({ width: 1080, height: 1920 });
  const draft = new Draft(doc);
  arrange(draft, {
    ...{ asset: asset("film", "video", Math.round(plan.seconds * 1000)), plan, title: "Hats" },
    ...{ loudness: {}, files: new Map([["v", asset("v", "audio", 2100)]]), replaces: [] },
  });
  const [voice] = applyOps(doc, draft.ops).tracks.find((t) => t.role === "voice")!.clips;
  // 4 words in 2 seconds are 120 a minute, and nobody is hurried by more than a quarter.
  expect(voice).toMatchObject({ speed: 1.25, durationMs: 1680, startMs: 100 });
});

test("the words of a voice get their times, also with a name that was misheard", () => {
  const word = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 200 });
  const transcript = { language: "en", words: [word("Not", 100), word("Guss", 400)] };
  expect(wordTimes({ transcript }, "[sighs] Not — *Gus*.")).toEqual([
    [0.1, 0.3],
    [0.4, 0.6],
  ]);
  expect(wordTimes({ transcript: null }, "Not Gus.")).toBeUndefined();
});

test("a narration that is sent again keeps the voices of the parts that are the same", () => {
  const nobody = { cast: {}, places: {} };
  const old = changed(undefined, FILM as never, nobody).film;
  old.narration![0]!.voice = "voice-1";
  const { film, problems } = changed(
    old,
    { narration: [{ who: "narrator", text: "Everyone wears a hat." }, { text: "Not May." }] },
    nobody,
  );
  expect(problems).toEqual([]);
  expect(film.narration).toMatchObject([{ voice: "voice-1" }, { text: "Not May." }]);
  expect(film.pace).toBe(200);
  const bad = changed(old, { narration: [{ text: "Hi.", loud: 3 }] }, nobody);
  expect(bad.problems.join()).toContain("there is no loud here");
  expect(bad.film.narration).toEqual(old.narration);
  expect(check(old, {}).problems).toEqual([]);
});
