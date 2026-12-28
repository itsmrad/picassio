import { createCanvas, loadImage } from "@napi-rs/canvas";

/** What people see and hear before they decide to stay, for every kind of video. */

/** When the second picture is looked at, in milliseconds. */
export const SOON_MS = 500;
/** A first word later than this is late. */
const LATE_MS = 600;
const [WIDE, HIGH] = [48, 48];
/** Of 255. Darker than this is black on a phone. */
const LIT = 40;
/** With less of the picture lit, there is nothing to see. */
const LEAST_LIT = 0.02;
/** The usual change of a place in the picture, of 255. Packing a picture changes it by less than one. */
const MOVED = 1;

/** What is wrong with the first second, in words. `pictures` are of its start and of `SOON_MS`. */
export async function openingProblems(
  [first, soon]: [Buffer, Buffer],
  words: { startMs: number }[],
): Promise<string[]> {
  const [a, b] = await Promise.all([greyOf(first), greyOf(soon)]);
  const problems: string[] = [];
  const lit = a.filter((value) => value > LIT).length / a.length;
  const moved = a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;
  if (lit < LEAST_LIT) problems.push("The first picture is black. Begin with a picture.");
  else if (moved < MOVED)
    problems.push("Nothing moves in the first half second. Begin with something that happens.");
  const speaks = Math.min(...words.map(({ startMs }) => startMs));
  if (Number.isFinite(speaks) && speaks > LATE_MS)
    problems.push(
      `The first word comes after ${(speaks / 1000).toFixed(1)}s. Let it come at once.`,
    );
  return problems;
}

async function greyOf(jpeg: Buffer): Promise<number[]> {
  const pen = createCanvas(WIDE, HIGH).getContext("2d");
  pen.drawImage(await loadImage(jpeg), 0, 0, WIDE, HIGH);
  const { data } = pen.getImageData(0, 0, WIDE, HIGH);
  return Array.from(
    { length: WIDE * HIGH },
    (_, i) => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3,
  );
}
