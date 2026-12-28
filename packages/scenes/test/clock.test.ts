import { expect, test } from "vitest";
import {
  directed,
  Film,
  type FilmInput,
  FPS,
  planFilm,
  spokenText,
  type Voices,
} from "../src/index.ts";
import { findWords, guessTimes, type Span, wordsIn } from "../src/words.ts";

const TOWN = "In this town everyone wears a hat. Big hats, small hats, one hat for the dog.";
const FILM: FilmInput = {
  title: "Hats",
  cast: { gus: { kind: "person" }, may: { kind: "person", hair: "curls" } },
  places: {
    square: {
      from: "street",
      people: { gus: { at: [-1.4, 1.2] }, may: { at: [1.4, 1.2] } },
    },
  },
  narration: [
    { text: TOWN, voice: "town" },
    { who: "gus", text: "Not *me*.", voice: "gus", pause: 0.5 },
    { text: "Then the wind came.", voice: "wind" },
  ],
  shots: [
    { id: "all", place: "square" },
    { id: "big", place: "square", on: "Big hats" },
    {
      ...{ id: "small", place: "square", on: "small" },
      does: [{ who: "may", do: "point", to: "gus", on: "hats" }],
    },
    { id: "dog", place: "square", on: "one hat" },
    { id: "no", place: "square", on: "Not me", camera: { on: "gus", size: "close" } },
    {
      ...{ id: "wind", place: "square", on: "then" },
      sounds: [{ sound: "whoosh-fast", on: "wind", word: "whoosh" }],
      does: [{ who: "gus", do: "look", on: "came", at: 0.1 }],
    },
  ],
};
/** Said at an uneven pace, as people do, with a rest after each sentence. */
const voiceOf = (text: string, seed: number) => {
  let at = 0.07;
  const words = wordsIn(text).map(({ text: word }, i): Span => {
    const from = at;
    const to = from + 0.12 + word.length * (0.028 + ((i * 7 + seed) % 5) * 0.007);
    at = to + (/[.]$/.test(word) ? 0.31 : /,$/.test(word) ? 0.18 : 0.013);
    return [from, to];
  });
  const seconds = words.at(-1)![1];
  const loud = Array.from({ length: Math.ceil(seconds * FPS) }, (_, f) =>
    words.some(([from, to]) => (f + 0.5) / FPS >= from && (f + 0.5) / FPS < to) ? "6" : "0",
  ).join("");
  return { seconds, words, loud };
};
const voices: Voices = {
  town: voiceOf(TOWN, 1),
  gus: voiceOf("Not me.", 2),
  wind: voiceOf("Then the wind came.", 3),
};
const plan = (change: Partial<FilmInput> = {}, heard = voices) =>
  planFilm(Film.parse({ ...FILM, ...change }), heard);

test("every shot, deed, and sound begins within one frame of its word", () => {
  const { plan: film, problems } = plan();
  expect(problems).toEqual([]);
  const [town, , wind] = film.sound.lines;
  const from = (id: string) => film.shots.find((shot) => shot.id === id)!.from / FPS;
  const near = (at: number, word: number) => expect(Math.abs(at - word)).toBeLessThan(1 / FPS);
  const said = (line: typeof town, n: number) => line!.from + voices[line!.voice!]!.words![n]![0];
  near(from("big"), said(town, 7));
  near(from("small"), said(town, 9));
  near(from("dog"), said(town, 11));
  near(from("no"), said(film.sound.lines[1], 0));
  near(from("wind"), said(wind, 0));
  expect(film.shots[0]!.from).toBe(0);
  const [points] = film.shots[2]!.does;
  near(from("small") + points!.at, said(town, 10));
  near(film.sound.noises[0]!.from, said(wind, 2));
  near(from("wind") + film.shots[5]!.does[0]!.at, said(wind, 3) + 0.1);
  // No frame is missing between two shots, and the last word is heard to its end.
  for (const [i, shot] of film.shots.entries())
    expect(shot.from + shot.frames).toBe(film.shots[i + 1]?.from ?? film.seconds * FPS);
  expect(film.seconds).toBeGreaterThan(wind!.from + wind!.seconds);
});

test("one voice goes on over the cuts, and only who speaks moves the mouth", () => {
  const { plan: film } = plan();
  expect(film.sound.lines.map(({ who, voice }) => [who, voice])).toEqual([
    ["narrator", "town"],
    ["gus", "gus"],
    ["narrator", "wind"],
  ]);
  const [town, gus] = film.sound.lines;
  expect(gus!.from - town!.from - town!.seconds).toBeCloseTo(0.5, 2);
  expect(gus!.text).toBe("Not me.");
  expect(film.shots[4]!.says).toMatchObject([{ who: "gus", text: "Not me." }]);
  // The next shot does not know what is said after it, so another ending leaves it as it is.
  expect(film.shots[1]!.says).toMatchObject([{ who: "narrator", text: "Big hats," }]);
});

test("words that something hangs on, or with stars around them, count", () => {
  const lines = plan().plan.sound.lines;
  const counting = lines.flatMap((l) => l.words.flatMap((w) => (w.stress ? w.text : [])));
  expect(counting).toEqual(["hats,", "me.", "wind", "came."]);
  expect(spokenText("Not *me*.")).toBe("Not me.");
  expect(wordsIn("[whispers] A *very big* hat — gone")).toEqual([
    { text: "A", stress: false },
    { text: "very", stress: true },
    { text: "big", stress: true },
    { text: "hat —", stress: false },
    { text: "gone", stress: false },
  ]);
});

test("a slow voice is played faster, and everything stays on its word", () => {
  const { plan: film } = plan({ pace: 260 });
  const [town] = film.sound.lines;
  const { seconds, words } = voices.town!;
  const own = (words!.length * 60) / seconds;
  expect(town!.speed).toBeCloseTo(Math.min(1.25, 260 / own), 2);
  expect(town!.seconds).toBeCloseTo(seconds / town!.speed!, 3);
  const word = town!.from + words![7]![0] / town!.speed!;
  expect(Math.abs(film.shots[1]!.from / FPS - word)).toBeLessThan(1 / FPS);
  // Before there is a voice, the pace gives the length.
  const [guessed] = plan({ pace: 220 }, {}).plan.sound.lines;
  expect((guessed!.words.length * 60) / guessed!.seconds).toBeCloseTo(220, 0);
  expect(guessed!.guessed).toBe(true);
  expect(town!.guessed).toBeUndefined();
});

test("says which words there are, when a word is not said", () => {
  const { problems } = plan({
    shots: [
      { id: "a", place: "square", on: "in this" },
      { id: "b", place: "square", on: "scarf" },
      {
        ...{ id: "c", place: "square", on: "big" },
        sounds: [{ sound: "pop", on: "wind" }],
      },
      { id: "d", place: "square", on: "town" },
      { id: "e", place: "square", on: "small hats" },
    ],
  });
  expect(problems).toEqual([
    expect.stringMatching(/^shot b: nobody says "scarf" there. The words there are: this town/),
    expect.stringMatching(/^shot d: nobody says "town" there. The words there are: hats, small/),
    expect.stringMatching(
      /^shot c, sound pop: nobody says "wind" there. The words there are: Big hats,$/,
    ),
  ]);
  const none = plan({ narration: undefined, shots: [{ id: "a", place: "square", on: "hat" }] });
  expect(none.problems.join()).toContain('"on" needs a narration');
});

test("shots without a word share the time until the next that has one", () => {
  const shots = (...some: object[]) =>
    plan({ shots: some.map((s, i) => ({ id: `s${i}`, place: "square", ...s })) }).plan.shots;
  const [a, b, c] = shots({}, { seconds: 0.5 }, { on: "not me" });
  expect(b!.seconds).toBeCloseTo(0.5, 1);
  expect(a!.frames + b!.frames).toBe(c!.from);
  const [d, e] = shots({ seconds: 28 }, { seconds: 14 }, { on: "not me" });
  expect(d!.frames / e!.frames).toBeCloseTo(2, 1);
  // The last picture may stay longer than the voice.
  const last = shots({}, { on: "not me" }, { on: "came", seconds: 3 }).at(-1)!;
  expect(last.seconds).toBeCloseTo(3, 1);
});

test("a cut that nobody hung on a word is never inside one", () => {
  const text = "Everybody understands extraordinary celebrations. Nobody complains whatsoever.";
  // The first sentence has three words after its first, so there is room for three cuts.
  for (const free of [1, 2, 3]) {
    const shots = Array.from({ length: free + 1 }, (_, i) => ({ id: `s${i}`, place: "square" }));
    const { plan: film, problems } = plan(
      {
        narration: [{ text, voice: "long" }],
        shots: [...shots, { id: "last", place: "square", on: "Nobody" }],
      },
      { long: voiceOf(text, 1) },
    );
    expect(problems).toEqual([]);
    for (const { id, from } of film.shots)
      for (const word of film.sound.lines[0]!.words) {
        const isInside = from / FPS > word.from + 0.51 / FPS && from / FPS < word.to - 0.51 / FPS;
        expect(isInside, `${id} of ${free} in ${word.text}`).toBe(false);
      }
  }
});

test("a short line is not hurried: a speaker has one speed", () => {
  const slow = (words: number, seconds: number) => ({
    seconds,
    words: Array.from(
      { length: words },
      (_, i): Span => [(i * seconds) / words, ((i + 1) * seconds) / words],
    ),
  });
  const { plan: film } = plan(
    {
      pace: 215,
      narration: [
        { text: "Every birthday she brings me a present and never says why.", voice: "one" },
        { text: "May.", voice: "two" },
        { who: "gus", text: "Now I know why she does.", voice: "three" },
      ],
      shots: [{ id: "a", place: "square" }],
    },
    { one: slow(11, 3.1), two: slow(1, 0.45), three: slow(6, 2.1) },
  );
  const [first, short, other] = film.sound.lines.map(({ speed = 1 }) => speed);
  // 12 words in 3.55 seconds are 203 a minute.
  expect(first).toBeCloseTo(215 / 203, 2);
  expect(short).toBe(first);
  expect(other).toBe(1.25);
});

test("a language without spaces has words too, and a shot can hang on them", () => {
  const text = "昨日、私は「市場」で*大きな*帽子を買いました。みんなが笑いました。";
  const words = wordsIn(text);
  expect(words.map((word) => word.text).join("")).toBe(spokenText(text));
  expect(words.length).toBeGreaterThan(8);
  expect(words.every((word) => /[\p{L}]/u.test(word.text))).toBe(true);
  expect(words.map((word) => word.text)).toContain("「市場」");
  expect(wordsIn("ฉันซื้อหมวกใบใหญ่").length).toBeGreaterThan(2);
  expect(wordsIn("오늘 모자를 샀다.")).toHaveLength(3);
  const { plan: film, problems } = plan({
    narration: [{ text }],
    shots: [
      { id: "a", place: "square" },
      { id: "b", place: "square", on: "みんなが" },
    ],
  });
  expect(problems).toEqual([]);
  const said = film.sound.lines[0]!.words.find((word) => word.text.startsWith("みんな"))!;
  expect(Math.abs(film.shots[1]!.from / FPS - said.from)).toBeLessThan(1 / FPS);
});

test("a sound that comes after its shot is told", () => {
  const { problems } = plan({
    shots: [
      { id: "a", place: "square" },
      { id: "b", place: "square", on: "came", sounds: [{ sound: "pop", word: "???", at: 2.5 }] },
    ],
  });
  expect(problems).toEqual([
    expect.stringMatching(/^shot b: the sound pop comes at 2.5s, but the shot ends at 0\.\ds/),
  ]);
});

test("a shot too short to be seen is told", () => {
  const { problems } = plan({
    shots: [
      { id: "a", place: "square" },
      { id: "b", place: "square", on: "a hat" },
      { id: "c", place: "square", on: "hat" },
    ],
  });
  expect(problems.join()).toMatch(/shot b: it would last only 0\.\d\ds/);
});

test("without word times, pauses in the voice show where the sentences end", () => {
  const { words, seconds, loud } = voices.town!;
  const guessed = guessTimes(wordsIn(TOWN), seconds, loud);
  const wrong = guessed.map(([from], i) => Math.abs(from - words![i]![0]));
  expect(Math.max(...wrong)).toBeLessThan(0.15);
  // The first words after a pause are nearly right.
  for (const i of [7, 9, 11]) expect(wrong[i]).toBeLessThan(1.5 / FPS);
  // A breath in the middle of a sentence is not its end.
  const breath = `${"5".repeat(20)}0000${"5".repeat(30)}000000000${"5".repeat(20)}`;
  const text = wordsIn("Every single person in this whole town. Not one.");
  expect(guessTimes(text, 83 / FPS, breath)[7]![0]).toBeCloseTo(63 / FPS, 2);
});

test("finds words whatever their case and signs", () => {
  const said = wordsIn("Don’t look. The hat, THE HAT!");
  expect(findWords(said, "don't")).toBe(0);
  expect(findWords(said, "the hat", 3)).toBe(4);
  expect(findWords(said, "hat look")).toBe(-1);
  expect(findWords(said, "...")).toBe(-1);
});

test("somebody touches a thing on the word, and so begins before it", () => {
  const deedOn = (on: string) => {
    const does = [{ who: "may", do: "hit" as const, to: "gus", on }];
    const { plan: film } = plan({ shots: [{ id: "a", place: "square", does }] });
    return { deed: film.shots[0]!.does[0]!, said: film.sound.lines[1]!.words[0]!.from };
  };
  const { deed, said } = deedOn("not me");
  expect(deed.contact).toBeCloseTo(said, 2);
  expect(deed.at).toBeLessThan(said - 0.2);
  // There is no time for that before the first word, so it is done faster.
  expect(deedOn("in this").deed).toMatchObject({ at: 0, for: 0.4, contact: 0.2 });
});

test("a slow line takes longer than another, and does not make its speaker a slow one", () => {
  const [town, gus, wind] = FILM.narration!;
  const told = (how: object, film: Partial<FilmInput>, heard = voices) =>
    plan({ ...film, narration: [{ ...town!, ...how }, gus!, wind!] }, heard).plan.sound.lines[0]!;
  const usual = told({}, { pace: 220 }, {}).seconds;
  expect(told({ pace: "slow" }, { pace: 220 }, {}).seconds).toBeCloseTo(usual / 0.85, 2);
  expect(told({ pace: "fast" }, { pace: 220 }, {}).seconds).toBeCloseTo(usual / 1.15, 2);
  const own = (voices.town!.words!.length * 60) / voices.town!.seconds;
  const film = { pace: own * 1.1 };
  const drawnOut = { ...voices, town: { seconds: voices.town!.seconds / 0.85 } };
  const { speed, words, text } = told({}, film);
  expect(speed).toBeGreaterThan(1);
  expect(told({ pace: "slow" }, film, drawnOut).speed).toBeCloseTo(speed!, 2);
  expect(told({}, film, drawnOut).speed).toBeGreaterThan(speed!);
  // A feeling is for the voice alone.
  expect(told({ feeling: "sad" }, film)).toMatchObject({ words, text });
  expect(text).toBe(TOWN);
});

test("directed text is what a voice service is asked, and what is spoken has no direction", () => {
  expect(directed("He left.", { feeling: "sad", pace: "slow", pause: 0.5 })).toBe(
    "[sad, slow, pause 0.5] He left.",
  );
  expect(directed("He left.", {})).toBe("He left.");
});
