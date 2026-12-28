import { expect, test } from "vitest";
import { inkOn } from "../src/lib/ink.ts";

test.each([
  ["#000000", "#ffffff"],
  ["#ffffff", "#000000"],
  ["#808080", "#000000"],
  ["#0000ff", "#ffffff"],
  ["#008800", "#ffffff"],
  // See-through white is black in the picture.
  ["#ffffff00", "#ffffff"],
  ["#ffffffff", "#000000"],
])("words on %s are %s", (background, ink) => {
  expect(inkOn(background)).toBe(ink);
});
