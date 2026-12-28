import { type Film, type FilmInput, Film as FilmSchema, planFilm } from "@picassio/scenes";
import { expect, test } from "vitest";
import {
  type Answer,
  answered,
  heardIn,
  heardText,
  looked,
  lookOf,
  momentsOf,
  REPAIRS,
  type SeenShots,
  standing,
} from "../src/scenes/seen.ts";

const story: FilmInput = {
  title: "The cake",
  cast: { ivy: { kind: "person" }, tom: { kind: "person" } },
  places: {
    bakery: { from: "shop", people: { ivy: { at: [1.4, 1.2] }, tom: { at: [-1.4, 1.2] } } },
  },
  shots: [
    {
      ...{ id: "a", place: "bakery", seconds: 1 },
      does: [
        { who: "tom", do: "look", at: 0 },
        { who: "ivy", do: "knock", at: 0.4, for: 0.4 },
      ],
      says: [{ who: "ivy", text: "Wait. The cake has eaten three whole bakers." }],
    },
    { id: "b", place: "bakery", seconds: 1.5 },
    { id: "c", place: "bakery", seconds: 1 },
  ],
};
const planOf = (film: FilmInput) => planFilm(FilmSchema.parse(film) as Film).plan;
const toSee = (film: FilmInput) =>
  heardIn(planOf(film)).map((heard, i) => {
    const { id } = film.shots[i]! as { id: string };
    return { id, heard, look: lookOf(film, id, heard) };
  });

test("each shot stands with the words that are said in it, also when a sentence goes on after a cut", () => {
  const [a, b, c] = heardIn(planOf(story));
  expect(heardText(a!)).toBe('ivy: "[Wait. The] cake has eaten three whole bakers."');
  expect(b![0]!.before).toMatch(/^The/);
  // "Wait." is a sentence of its own, so a shot in the next one does not show it.
  expect(b![0]!.before).not.toContain("Wait");
  const all = [...a!, ...b!, ...c!].map((h) => h.here).join(" ");
  expect(all).toBe("Wait. The cake has eaten three whole bakers.");
  expect(heardText([])).toBe("(nobody speaks)");
});

test("the frames are before, at, and after what is done, not a glance beside it", () => {
  const { shots } = planOf(story);
  expect(momentsOf(shots[0]!)).toEqual([5, 14, 20]);
  // A deed that knows its contact is shown then.
  const deed = { ...shots[0]!.does[1]!, contact: 0.5 };
  expect(momentsOf({ ...shots[0]!, does: [deed] })[1]).toBe(12);
  // Where nothing is done, the middle.
  expect(momentsOf(shots[1]!)[1]).toBe(18);
  for (const frames of [8, 9, 200]) {
    const [first, contact, last] = momentsOf({ ...shots[2]!, frames });
    expect(first).toBeLessThan(contact);
    expect(contact).toBeLessThan(last);
    expect(last).toBeLessThan(frames);
  }
});

const see = (film: FilmInput, seen: SeenShots = {}): SeenShots =>
  Object.fromEntries(
    toSee(film).map(({ id, look }) => [id, looked(seen[id], look, undefined)] as const),
  );
const says = (shot: string, tells: Answer["tells"], sees = `ivy knocks on the table in ${shot}`) =>
  ({ shot, sees, tells, ...(tells !== "yes" && { fix: "show the cake" }) }) satisfies Answer;
const moved = (film: FilmInput, angle: number): FilmInput => ({
  ...film,
  shots: film.shots.map((shot) => (shot.id === "a" ? { ...shot, camera: { angle } } : shot)),
});

test("a shot that has changed is unseen again, and the others are not", () => {
  const seen = see(story);
  expect(standing(seen, toSee(story))).toMatchObject({ unseen: [], unanswered: ["a", "b", "c"] });
  expect(standing(seen, toSee(moved(story, 40))).unseen).toEqual(["a"]);
  // A voice that is a little slower moves the words over the cut, and the picture stays seen.
  const slower = planFilm(FilmSchema.parse(story) as Film).plan;
  for (const word of slower.sound.lines[0]!.words) {
    word.from *= 1.2;
    word.to *= 1.2;
  }
  const [, b] = heardIn(slower);
  expect(b![0]!.here).not.toBe(toSee(story)[1]!.heard[0]!.here);
  expect(lookOf(story, "b", b!)).toBe(toSee(story)[1]!.look);
  // An answer about what is not there any more does not count.
  const { problems } = answered(seen, toSee(moved(story, 40)), [says("a", "yes")]);
  expect(problems).toEqual(["shot a: it changed since you saw it. Look at it again."]);
});

test("an answer has to say what is in the picture", () => {
  const seen = see(story);
  const ask = (...answers: Answer[]) => answered(seen, toSee(story), answers).problems.join(" ");
  expect(ask(says("a", "yes", "The cake has eaten three bakers"))).toContain("not what is said");
  expect(ask(says("a", "yes", "a cake"))).toContain("say what is in its frames");
  expect(ask(says("a", "yes", "two people stand"), says("b", "yes", "Two people stand."))).toBe(
    "shot b: you said the same of a. Say what is in this one.",
  );
  expect(ask({ ...says("a", "no"), fix: undefined })).toContain("what has to change");
  expect(ask(says("z", "yes"))).toContain("no such shot");
  expect(ask(says("a", "yes"), says("b", "partly"))).toBe("");
});

test("a shot that does not tell its sentence is repaired twice, and then filmed as a weak one", () => {
  let film = story;
  let seen: SeenShots = {};
  for (let round = 0; round <= REPAIRS; round++) {
    film = moved(film, 10 * (round + 1));
    seen = answered(see(film, seen), toSee(film), [says("a", "no")]).seen;
    const { toRepair, weak } = standing(seen, toSee(film));
    expect(round < REPAIRS ? toRepair : weak).toEqual(["a"]);
    // Said again, or the other way round, about the same picture: that is no repair.
    const again = answered(seen, toSee(film), [says("a", "no")]);
    expect(again.seen.a!.bad).toBe(round + 1);
    const turned = answered(seen, toSee(film), [says("a", "yes")]);
    expect(turned.problems[0]).toContain("it has not changed since");
  }
  const better = moved(film, 99);
  seen = answered(see(better, seen), toSee(better), [says("a", "yes")]).seen;
  expect(standing(seen, toSee(better))).toMatchObject({ toRepair: [], weak: [] });
});
