import { setImmediate } from "node:timers/promises";

const LONGEST_MS = 25;
let since = performance.now();

/** Call this inside long calculations, so that the server goes on answering other people meanwhile. */
export async function breathe() {
  if (performance.now() - since < LONGEST_MS) return;
  await setImmediate();
  since = performance.now();
}

/** Goes through a list one by one, with room to breathe between the items. */
export async function eachCalmly<T, R>(items: T[], use: (item: T, index: number) => R) {
  const results: Array<Awaited<R>> = [];
  for (const [i, item] of items.entries()) {
    await breathe();
    results.push(await use(item, i));
  }
  return results;
}
