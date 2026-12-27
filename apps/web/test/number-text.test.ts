import { describe, expect, it } from "vitest";
import { readNumber } from "../src/ui/number-text.ts";

describe("readNumber", () => {
  it.each([
    ["110%", 50, 110],
    [" 12.5 px", 0, 12.5],
    ["+10", 50, 60],
    ["−24", 0, -24],
    ["1,5", 0, 1.5],
    ["*2", 40, 80],
    ["/4", 40, 10],
    ["/0", 40, null],
    ["", 50, null],
    ["abc", 50, null],
  ])("reads %j typed over %d as %s", (text, current, expected) => {
    expect(readNumber(text, current)).toBe(expected);
  });
});
