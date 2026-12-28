import { expect, test } from "vitest";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import { kitText } from "../src/kit.ts";
import { checkPace, paceOf, tooSlow } from "../src/pace.ts";
import { toldIn, WAYS, wayText } from "../src/ways/index.ts";
import * as stories from "./stories/index.ts";

const { yawn } = stories;
const planOf = (film: FilmInput, voices = yawn.voices) => planFilm(Film.parse(film), voices).plan;
const changed = (change: (shot: FilmInput["shots"][number], i: number) => object) => ({
  ...yawn.film,
  shots: yawn.film.shots.map((shot, i) => ({ ...shot, ...change(shot, i) })),
});

test.each(Object.entries(stories))("the story %s has the pace of its way", (_, story) => {
  expect(checkPace(planOf(story.film, story.voices), story.way)).toEqual([]);
});

test("a fast story is too much for the quiet way", () => {
  const found = checkPace(planOf(yawn.film), "quiet").join("\n");
  expect(found).toContain("Leave out words");
  expect(found).toContain("Join shots");
});

test("a slow film is told what to change", () => {
  const found = checkPace(planOf(changed((shot) => ({ seconds: shot.seconds! * 3 }))), "town");
  const text = found.join("\n");
  expect(text).toMatch(/It says \d+ words a minute, and this way needs 185 to 245/);
  expect(text).toContain("Give each phrase a shot of its own");
  expect(text).toMatch(/shot s\d+[a-z]: it lasts .* Only 3 shots may be longer/);
  expect(text).toContain("Nobody speaks for");
});

test("three shots may be held, four may not", () => {
  const long = (...ids: string[]) =>
    checkPace(planOf(changed((shot) => (ids.includes(shot.id) ? { seconds: 2.6 } : {}))), "town");
  expect(long("s14a").join()).not.toContain("it lasts");
  expect(long("s14a", "s8b", "s10c").join()).not.toContain("it lasts");
  expect(long("s14a", "s8b", "s10c", "s5a").join()).toContain("it lasts 2.6s");
});

test("something new has to happen often, most of all at the start", () => {
  const idle = (from: number, to: number) =>
    changed((_, i) =>
      i >= from && i < to ? { seconds: 2.9, does: [], effects: [], sounds: [] } : {},
    );
  const found = (film: FilmInput) => checkPace(planOf(film), "town").join("\n");
  expect(found(idle(1, 2))).toMatch(/Nothing new happens for 2.9s .* In the first 6s let there be/);
  expect(found(idle(12, 13))).toMatch(/Nothing new happens for 2.9s .* every 2.5s/);
  expect(found(yawn.film)).not.toContain("Nothing new");
});

test("finds a late face, people alone, and a new place at every cut", () => {
  const far = changed((shot, i) => ({
    ...(i < 3 && { camera: { on: [0, 2, -9] as [number, number, number], size: "wide" as const } }),
    only: shot.only!.slice(0, 1),
    place: i % 2 ? "class" : "hall",
  }));
  const text = checkPace(planOf(far), "town").join("\n");
  expect(text).toContain("Begin on one person");
  expect(text).toContain("of the shots show two or more people");
  expect(text).toContain("Only 0% of the cuts stay in the place");
});

test("a sentence without any change in the picture is named", () => {
  const { shots } = yawn.film;
  const first = { ...shots[0]!, seconds: 5, does: [] };
  const film = { ...yawn.film, shots: [first, ...shots.slice(3)] };
  const words = "At my school nobody yawns. My aunt did it once. She was very tired.";
  first.says = [{ who: "narrator", text: words, voice: "long" }];
  expect(paceOf(planOf(film, { ...yawn.voices, long: { seconds: 4.8 } })).still).toEqual([
    "My aunt did it once.",
    "She was very tired.",
  ]);
});

test("the kit names each way, and leaves its text for whoever chooses it", () => {
  const kit = kitText();
  for (const [name, { about, text, shapes }] of Object.entries(WAYS)) {
    expect(kit).toContain(`${name}: ${about}`);
    expect(kit).not.toContain(text);
    expect(text.length).toBeLessThan(6500);
    for (const shape of shapes ?? []) expect(text).toContain(`- ${shape}.`);
  }
});

test("a film that is told too slowly is not filmed, unless only the voices are slow", () => {
  expect(tooSlow(planOf(yawn.film), "town")).toBeUndefined();
  const slow = planOf(changed((shot) => ({ seconds: shot.seconds! * 1.6 })));
  expect(tooSlow(slow, "town")).toMatch(/too slowly: \d+ words a minute, .* 185 or more/);
  expect(tooSlow(slow, "quiet")).toBeUndefined();

  const told = (words: number, voice?: string) => ({
    ...yawn.film,
    narration: [{ who: "narrator", text: "Nobody yawns. ".repeat(words / 2), voice }],
    shots: yawn.film.shots
      .slice(0, 5)
      .map(({ seconds: _, says: __, ...shot }, i) => ({ ...shot, ...(!i && { on: "Nobody" }) })),
  });
  // Nobody said how fast, so the way does.
  const usual = planOf({ ...told(20), way: "town" }, {});
  expect(paceOf(usual).wordsAMinute).toBeGreaterThan(185);
  const long = planOf({ ...told(20, "v"), way: "town" }, { v: { seconds: 12 } });
  expect(paceOf(long).wordsAMinute).toBeLessThan(185);
  expect(tooSlow(long, "town")).toBeUndefined();
});

test("arms that go up all the time and people who only look are told", () => {
  const all = (deed: "raise-arms" | "look") =>
    checkPace(
      planOf(
        changed((shot) => ({ does: [{ who: shot.only?.[0] ?? "dot", do: deed, to: "camera" }] })),
      ),
      "town",
    ).join();
  expect(all("raise-arms")).toContain("Keep that for one real cheer or fright");
  expect(all("look")).toContain("Nobody does anything in 39 of 39 shots");
});

test("a request that leaves all open gets any of the shapes", () => {
  const { text, shapes } = WAYS.town;
  const taken = [0, 0.3, 0.5, 0.7, 0.99].map((by) => wayText("town", by).slice(text.length));
  expect(taken).toEqual(shapes!.map((shape) => expect.stringContaining(`take ${shape},`)));
  expect(wayText("quiet")).toBe(WAYS.quiet.text);
});

test("what was told is read from the lines and from the narration", () => {
  const shots = [{ says: [{ text: "Not the cake." }] }, {}];
  expect(toldIn({ narration: [{ text: "It rained." }], shots })).toBe("It rained. Not the cake.");
});

test("a film without a word can be filmed, also the usual way", () => {
  const { narration, ...rest } = yawn.film;
  const mute = planOf(
    {
      ...rest,
      shots: rest.shots.map(({ says, ...shot }) => ({ ...shot, seconds: 1 })),
    } as FilmInput,
    {},
  );
  expect(mute.sound.lines).toEqual([]);
  expect(tooSlow(mute, "town")).toBeUndefined();
  expect(tooSlow(mute, "quiet")).toBeUndefined();
  expect(checkPace(mute, "town").join(" ")).not.toMatch(/words a minute|Nobody speaks/);
});

test("words are counted also where no space stands between them", () => {
  const told = (text: string) =>
    paceOf(
      planFilm(
        Film.parse({
          title: "Cat",
          cast: { neko: { kind: "person" } },
          places: { yard: { from: "village" } },
          narration: [{ text }],
          shots: [{ id: "a", place: "yard", seconds: 10, people: { neko: { at: [0, 0] } } }],
        }),
      ).plan,
    ).wordsAMinute;
  expect(
    told("\u732b\u304c\u6bce\u65e5\u5e97\u3067\u9b5a\u3092\u8cb7\u3046\u3002"),
  ).toBeGreaterThan(36);
  expect(told("My cat's well-known fish, 24 of them.")).toBeCloseTo(42);
});

test("a film does not open on somebody who only stands and greets", () => {
  const opens = (deed: object) => {
    const [first, ...rest] = yawn.film.shots;
    const plan = planOf({
      ...yawn.film,
      shots: [{ ...first!, does: [deed] }, ...rest],
    } as FilmInput);
    return checkPace(plan, "town").join(" ");
  };
  const who = Object.keys(yawn.film.cast)[0]!;
  expect(opens({ who, do: "wave", at: 0 })).toContain("the film opens on somebody who only");
  expect(opens({ who, do: "grow", at: 1 })).toContain("the film opens on somebody who only");
  expect(opens({ who, do: "grow", at: 0 })).not.toContain("the film opens on");
});
