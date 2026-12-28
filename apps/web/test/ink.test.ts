import { expect, test } from "vitest";
import { inkOn } from "../src/lib/ink.ts";

test("words on a colour are black or white, whichever is clearer", () => {
  expect(["#000000", "#ffffff", "#808080", "#0000ff", "#ffee00"].map(inkOn)).toEqual([
    "#ffffff",
    "#000000",
    "#000000",
    "#ffffff",
    "#000000",
  ]);
});
