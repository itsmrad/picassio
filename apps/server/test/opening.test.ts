import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "vitest";
import { openingProblems } from "../src/media/opening.ts";

/** A picture with a white square at this place, or a black one. */
function picture(at?: number): Buffer {
  const canvas = createCanvas(108, 192);
  const pen = canvas.getContext("2d");
  pen.fillStyle = at === undefined ? "#000000" : "#805020";
  pen.fillRect(0, 0, 108, 192);
  pen.fillStyle = "#ffffff";
  if (at !== undefined) pen.fillRect(at, 60, 30, 30);
  return canvas.toBuffer("image/jpeg");
}
const at = (startMs: number) => [{ startMs }];

test("a first second that moves and speaks has nothing wrong", async () => {
  expect(await openingProblems([picture(10), picture(50)], at(120))).toEqual([]);
  // Without any words, none can be late.
  expect(await openingProblems([picture(10), picture(50)], [])).toEqual([]);
});

test("black, still, and silent beginnings are told", async () => {
  expect(await openingProblems([picture(), picture(50)], at(1400))).toEqual([
    "The first picture is black. Begin with a picture.",
    "The first word comes after 1.4s. Let it come at once.",
  ]);
  expect(await openingProblems([picture(10), picture(10)], at(0))).toEqual([
    "Nothing moves in the first half second. Begin with something that happens.",
  ]);
});
