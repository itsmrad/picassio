import { expect, test } from "vitest";
import type { EditSession } from "../src/agent/session.ts";
import { OPENINGS, planOpening } from "../src/agent/tools/opening.ts";

const shark = {
  ...{ kind: "size", who: "a shark as long as a bus", where: "beside a school bus in the sea" },
  ...{ doing: "swims past the bus and turns to us", camera: "wide, from below, follows it" },
  words: "This shark was born before your country.",
};
const others = [
  { ...shark, kind: "detail", who: "one tooth of the shark" },
  { ...shark, kind: "reaction", who: "a diver who sees it" },
];
const plan = async (first: object, { more = {}, asked = "Facts about sharks" } = {}) => {
  const openings = [{ ...shark, ...first }, ...others];
  const input = planOpening.input.parse({ openings, choose: 1, why: "It is huge", ...more });
  return (await planOpening.run({ asked, doc: { tracks: [] } } as unknown as EditSession, input))
    .text;
};

test("an opening with a subject in a deed is made first and looked at", async () => {
  const text = await plan({});
  expect(text).toContain("Open with 1, size");
  expect(text).toContain("look at 0, 1, 2.5");
  expect(await plan({ words: "" })).toContain("Open with 1");
  for (const who of ["a card player", "the word processor", "a phone screen with a crack"])
    expect(await plan({ who })).toContain("Open with 1");
});

test("words, nobody in particular, and somebody who only stands there are no opening", async () => {
  for (const who of ["The title", "big text over blue", "our logo", "a dark background"])
    expect(await plan({ who })).toContain("is no subject");
  for (const doing of ["stands there", "is sitting in a chair", "fades in", "zoom in", "waits"])
    expect(await plan({ doing })).toContain("is not a deed yet");
  expect(await plan({ words: "Welcome to my channel." })).toContain("is an empty one");
  expect(await plan({ words: "word ".repeat(13) })).toContain("has 13 words");
  expect(await plan({ kind: "detail" })).toContain("of the same kind");
});

test("the person's wish to begin with their title wins", async () => {
  const more = { opening_asked: "start with my title" };
  const asked = "My holiday. Start with my title!";
  expect(await plan({ who: "The title" }, { more, asked })).toContain("open on words, so do that");
  await expect(plan({}, { more })).rejects.toThrow("The user did not write that");
});

test("each kind says what is seen at the start, after a second, and then", () => {
  for (const is of Object.values(OPENINGS)) expect(is.split(" > ")).toHaveLength(3);
});
