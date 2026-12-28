import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FilmPlan } from "@picassio/scenes";
import { afterAll, expect, test, vi } from "vitest";
import type { Services } from "../src/services.ts";

/** How many films have their music made at this moment, and the most there were. */
const now = vi.hoisted(() => ({ count: 0, most: 0 }));
vi.mock("@picassio/scenes/score", async (load) => ({
  ...(await load<object>()),
  *playScore() {
    now.most = Math.max(now.most, ++now.count);
    for (let i = 0; i < 5; i++) yield;
    now.count--;
    return [new Float32Array(480), new Float32Array(480)];
  },
}));
const { musicFor } = await import("../src/scenes/sounds.ts");

const folder = mkdtempSync(join(tmpdir(), "picassio-test-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test("the sound of one film is made at a time, so that many cannot fill the memory", async () => {
  const run = vi.fn(async () => {
    throw new Error("far enough");
  });
  const from = () => ({ where: async () => [] });
  const services = {
    config: { DATA_DIR: folder },
    database: { db: { select: () => ({ from }) } },
    ffmpeg: { run },
  } as unknown as Services;
  const plan = { score: { parts: [] }, seconds: 1, shots: [], sound: { lines: [], noises: [] } };
  const { signal } = new AbortController();
  const films = [1, 2, 3].map((n) => {
    const place = { ownerId: `o${n}`, projectId: `p${n}`, library: [] };
    return musicFor(services, place, `${n}`, plan as unknown as FilmPlan, signal);
  });
  await Promise.allSettled(films);
  expect(run).toHaveBeenCalledTimes(3);
  expect(now.most).toBe(1);
});
