import { setTimeout as sleep } from "node:timers/promises";
import { expect, test } from "vitest";
import { Line } from "../src/films/line.ts";

test("a line lets in only as many as it has places, in the order they came", async () => {
  const line = new Line(2);
  let [inside, most] = [0, 0];
  const order: number[] = [];
  const told: number[] = [];
  const work = (i: number) => async () => {
    order.push(i);
    most = Math.max(most, ++inside);
    await sleep(5);
    inside--;
    if (i === 1) throw new Error("broken");
  };
  const all = [0, 1, 2, 3, 4, 5].map((i) => line.in(work(i), { waits: () => told.push(i) }));
  const ends = await Promise.allSettled(all);
  expect(most).toBe(2);
  expect(order).toEqual([0, 1, 2, 3, 4, 5]);
  expect(told).toEqual([2, 3, 4, 5]);
  expect(ends.filter(({ status }) => status === "rejected")).toHaveLength(1);
});

test("whoever stops waiting leaves the line, and takes no place from the others", async () => {
  const line = new Line(1);
  let done = () => {};
  const first = line.in(() => new Promise<void>((resolve) => (done = resolve)));
  const stop = new AbortController();
  const stopped = line.in(async () => "in", { signal: stop.signal });
  const impatient = line.in(async () => "in", { patience: AbortSignal.timeout(5) });
  const patient = line.in(async () => "in");
  stop.abort(new Error("stopped"));
  await expect(stopped).rejects.toThrow("stopped");
  await expect(impatient).rejects.toThrow("busy with other films");
  done();
  await first;
  expect(await patient).toBe("in");
  // The place is free again.
  expect(await line.in(async () => "in", { patience: AbortSignal.abort() })).toBe("in");
});
