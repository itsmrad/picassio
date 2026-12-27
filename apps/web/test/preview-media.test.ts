import { expect, test } from "vitest";
import { DecodedStream } from "../src/preview/media.ts";

/** A video of 30 frames a second. Each picture carries its number, and reading can break at one. */
function video(frames: number, brokenAt = Number.POSITIVE_INFINITY) {
  const open = new Set<number>();
  let made = 0;
  async function* samples(from = 0) {
    for (let number = Math.floor(from * 30 + 1e-6); number < frames; number++) {
      if (number === brokenAt) throw new Error("Broken");
      const id = made++;
      open.add(id);
      yield {
        timestamp: number / 30,
        duration: 1 / 30,
        displayWidth: number,
        displayHeight: 1,
        toCanvasImageSource: () => ({}),
        close: () => open.delete(id),
      };
    }
  }
  return { sink: { samples } as never, open };
}
const shown = (stream: DecodedStream, frame: number) => {
  const { picture, late } = stream.at((frame * 1000) / 30);
  return late ? "late" : picture?.width;
};
const soon = () => new Promise((resolve) => setTimeout(resolve));

test("a clip slowed down while it plays goes on from the earlier place", async () => {
  const { sink, open } = video(600);
  const stream = new DecodedStream(
    sink,
    0,
    () => {},
    () => {},
  );
  // Four seconds at twice the speed.
  for (let frame = 0; frame <= 240; frame += 2) {
    await stream.ready((frame * 1000) / 30);
    expect(shown(stream, frame)).toBe(frame);
  }
  // At normal speed the same moment is half as far into the file.
  expect(shown(stream, 120)).toBe("late");
  await soon();
  for (let frame = 121; frame < 150; frame++) {
    expect(shown(stream, frame)).toBe(frame);
    await soon();
  }
  stream.close();
  await soon();
  expect(open.size).toBe(0);
});

test("the clock may go back a little without reading again", async () => {
  const { sink } = video(60);
  let reads = 0;
  const counted = {
    samples: (from: number) => {
      reads++;
      return (sink as { samples(from: number): unknown }).samples(from);
    },
  };
  const stream = new DecodedStream(
    counted as never,
    0,
    () => {},
    () => {},
  );
  await stream.ready(500);
  stream.at(500);
  stream.at(490);
  stream.at(500);
  expect(reads).toBe(1);
  stream.close();
});

test("says when a part of a file cannot be read, and when another part can", async () => {
  const { sink } = video(600, 10);
  const told: string[] = [];
  const stream = new DecodedStream(
    sink,
    0,
    (error) => told.push(error ? "fault" : "fine"),
    () => {},
  );
  for (let frame = 0; frame < 12; frame++) {
    stream.at((frame * 1000) / 30);
    await soon();
  }
  // The last good picture stays.
  expect(shown(stream, 12)).toBe(9);
  expect(told).toEqual(["fine", "fault"]);
  stream.at(0);
  await soon();
  expect(told.at(-1)).toBe("fine");
  stream.close();
});
