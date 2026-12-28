import type { FilmInput } from "@picassio/scenes";
import { expect, test } from "vitest";
import { type Change, changed, check } from "../src/scenes/change.ts";

const nobody = { cast: {}, places: {} };
const story: Change = {
  cast: { ivy: { kind: "person", hair: "curls" } },
  places: { bakery: { from: "shop", people: { ivy: { at: [0, 1.2] } } } },
  shots: [
    { id: "a", place: "bakery", camera: { size: "close" }, says: [{ who: "ivy", text: "Hello." }] },
    { id: "b", place: "bakery" },
  ],
};
const written = () => changed(undefined, story, nobody).film;
const withVoice = () => {
  const film = written();
  film.shots[0]!.says![0]!.voice = "voice-1";
  return film;
};

test("changes one thing and keeps the rest", () => {
  const { film, problems } = changed(
    withVoice(),
    {
      cast: { ivy: { hat: "cap" } },
      shots: [
        { id: "a", camera: { angle: 20 }, says: [{ who: "ivy", text: "Hello." }] },
        { id: "c", place: "bakery" },
      ],
      order: ["c", "a"],
    },
    nobody,
  );
  expect(problems).toEqual([]);
  expect(film.cast.ivy).toMatchObject({ hair: "curls", hat: "cap" });
  expect(film.shots.map((s) => s.id)).toEqual(["c", "a"]);
  expect(film.shots[1]).toMatchObject({
    camera: { size: "close", angle: 20 },
    says: [{ text: "Hello.", voice: "voice-1" }],
  });
});

test("a line said in another way needs another voice, and a forgotten feeling is as it was", () => {
  const sad = withVoice();
  Object.assign(sad.shots[0]!.says![0]!, { feeling: "sad", pace: "slow" });
  const again = (how: object) => {
    const says = [{ who: "ivy", text: "Hello.", ...how }];
    return changed(sad, { shots: [{ id: "a", says }] }, nobody).film.shots[0]!.says![0]!;
  };
  expect(again({})).toMatchObject({ feeling: "sad", pace: "slow", voice: "voice-1" });
  expect(again({ feeling: "sad" }).voice).toBe("voice-1");
  expect(again({ feeling: "happy" })).toMatchObject({ feeling: "happy", pace: "slow" });
  expect(again({ feeling: "happy" }).voice).toBeUndefined();
});

test("an unknown feeling of a voice is refused with those that there are", () => {
  const says = [{ who: "ivy", text: "Hello.", feeling: "sadd" }];
  const { problems } = changed(written(), { shots: [{ id: "a", says }] } as Change, nobody);
  expect(problems.join()).toContain("feeling: use one of calm, warm, happy, excited, laughing");
});

test("other words need another voice", () => {
  const says = [{ who: "ivy", text: "Come in." }];
  const { film } = changed(withVoice(), { shots: [{ id: "a", says }] }, nobody);
  expect(film.shots[0]!.says![0]!.voice).toBeUndefined();
});

test("what cannot be read is told all at once, and stays as it was", () => {
  const { film, problems } = changed(
    written(),
    {
      cast: { ivy: { hair: "purple rain" }, ben: { kind: "person" } },
      shots: [
        { id: "a", camera: { size: "huge" } },
        { id: "b", colour: "red" },
      ],
    },
    nobody,
  );
  expect(problems).toHaveLength(3);
  expect(problems.join("\n")).toMatch(/cast\.ivy\.hair: use one of .*curls/);
  expect(film.cast.ivy).toMatchObject({ hair: "curls" });
  expect(film.cast.ben).toBeTruthy();
  expect(film.shots[0]!.camera).toEqual({ size: "close" });
});

test("somebody known from an earlier scene comes along by name", () => {
  const known = written() as Pick<FilmInput, "cast" | "places">;
  const { film } = changed(undefined, { shots: [{ id: "x", place: "bakery" }] }, known);
  expect(Object.keys(film.cast)).toEqual(["ivy"]);
  expect(check(film).problems).toEqual([]);
});
