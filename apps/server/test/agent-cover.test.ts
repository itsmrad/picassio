import type { Phrase } from "@picassio/core";
import { expect, test } from "vitest";
import { placesToCover } from "../src/agent/cover.ts";

const line = (startMs: number, endMs: number): Phrase => ({ startMs, endMs, text: "", words: [] });

test("pictures cover a good part of a talk, and the face opens, makes the point, and ends", () => {
  const lines = [line(0, 4000), line(4000, 9000), line(9000, 15_000), line(15_000, 20_000)];
  const close: [number, number][] = [[9000, 15_000]];
  const places = placesToCover([...lines, line(20_000, 26_000), line(26_000, 30_000)], {
    ...{ close, endMs: 30_000, startsShut: false },
  });
  expect(places).toEqual([
    [4000, 9000],
    [15_000, 20_000],
    // As much as may still be covered.
    [21_300, 24_800],
  ]);
});

test("a long sentence is covered in pieces, and a short talk not at all", () => {
  const rest = { close: [], startsShut: false };
  const long = [line(0, 20_000), line(20_000, 24_000)];
  expect(placesToCover(long, { ...rest, endMs: 24_000 })).toEqual([
    [3000, 8000],
    [9300, 14_300],
  ]);
  const short = [line(0, 4500), line(4500, 8000)];
  expect(placesToCover(short, { ...rest, endMs: 8000 })).toEqual([]);
});

test("a film that would start on shut eyes starts on a picture", () => {
  const lines = [line(0, 10_000), line(10_000, 20_000)];
  expect(placesToCover(lines, { close: [], endMs: 20_000, startsShut: true })).toEqual([
    [0, 2400],
    [3700, 8700],
  ]);
});
