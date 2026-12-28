import { expect, test } from "vitest";
import { Film, type FilmInput, planFilm } from "../src/index.ts";
import { kitText } from "../src/kit.ts";
import { checkPace, paceOf } from "../src/pace.ts";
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
  expect(text).toMatch(/shot s\d+[a-z]: it lasts .* Only one shot, the breath/);
  expect(text).toContain("Nobody speaks for");
});

test("one breath may be longer than the other shots, two may not", () => {
  const long = (...ids: string[]) =>
    checkPace(planOf(changed((shot) => (ids.includes(shot.id) ? { seconds: 2.6 } : {}))), "town");
  expect(long("s14a").join()).not.toContain("it lasts");
  expect(long("s14a", "s8b").join()).toContain("it lasts 2.6s");
});

test("finds a late face, people alone, and a new place at every cut", () => {
  const far = changed((shot, i) => ({
    ...(i < 3 && { camera: { ...shot.camera, size: "wide" } }),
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

test("a request that leaves all open gets any of the shapes", () => {
  const { text, shapes } = WAYS.town;
  const taken = [0, 0.3, 0.5, 0.7, 0.99].map((by) => wayText("town", by).slice(text.length));
  expect(taken).toEqual(shapes!.map((shape) => expect.stringContaining(`take ${shape}.`)));
  expect(wayText("quiet")).toBe(WAYS.quiet.text);
});

test("what was told is read from the lines and from the narration", () => {
  const shots = [{ says: [{ text: "Not the cake." }] }, {}];
  expect(toldIn({ narration: [{ text: "It rained." }], shots })).toBe("It rained. Not the cake.");
});
