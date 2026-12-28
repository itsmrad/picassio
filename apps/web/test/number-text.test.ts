import { describe, expect, it } from "vitest";
import { readNumber, readSeconds } from "../src/ui/number-text.ts";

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

describe("readSeconds", () => {
  it.each([
    ["12:30", 750],
    ["1:02:03", 3723],
    ["0:07.5", 7.5],
    ["0:07,5 s", 7.5],
    ["12", 12],
    ["+10", 60],
    ["12:", null],
    ["12:3x", null],
  ])("reads %j as %s", (text, expected) => {
    expect(readSeconds(text, 50)).toBe(expected);
  });
});
