import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { z } from "zod";
import { findProgram } from "../src/agent/programs.ts";
import { viewerOf } from "../src/agent/viewer.ts";
import { loadConfig } from "../src/env.ts";
import { type CloseLook, impossibleIn, lookClosely, momentsOf } from "../src/films/possible.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";

const NEVER = new AbortController().signal;
const config = loadConfig({
  CLAUDE_PATH: join(import.meta.dirname, "fixtures/fake-program.mjs"),
  LOCAL_AGENTS: "true",
});
const ffmpeg = new Ffmpeg(config);
let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "picassio-possible-"));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

test("pictures stand close where much changes, and right before and after something sudden", () => {
  const calm = momentsOf(Array(48).fill(0.001), 12);
  expect(calm.slice(1).every((now, i) => now - calm[i]! <= 5)).toBe(true);
  expect(calm).toEqual(expect.arrayContaining([0, 47]));

  const sudden = Array(48).fill(0.001);
  for (const i of [20, 23]) sudden[i] = 0.03;
  expect(momentsOf(sudden, 12)).toEqual(expect.arrayContaining([19, 20, 22, 23]));

  const wild = momentsOf(Array(48).fill(0.3), 12);
  expect(wild).toHaveLength(12);
  // Long ones get more pictures, and never more than four sheets.
  expect(momentsOf(Array(120).fill(0.3), 4)).toHaveLength(48);
});

test("what is there for a quarter of a second is on a sheet", async () => {
  const path = join(folder, "flash.mp4");
  const flash = "drawbox=x=60:y=100:w=30:h=40:c=red:t=fill:enable='between(t,2.05,2.3)'";
  const source = ["-f", "lavfi", "-i", "color=white:s=180x320:d=4:r=30", "-vf", flash];
  await ffmpeg.run([...source, "-pix_fmt", "yuv420p", path]);
  const { times, sheets } = await lookClosely(ffmpeg, path, {
    ...{ width: 180, height: 320, durationMs: 4000 },
  });
  expect(sheets).toHaveLength(1);
  expect(times.filter((s) => s >= 2.05 && s <= 2.3).length).toBeGreaterThanOrEqual(2);
});

test("a fault is told with its seconds, also when the numbers of its pictures are wrong", async () => {
  const look: CloseLook = { sheets: [Buffer.from("jpeg")], times: [0, 0.5, 1] };
  const faults = [
    { from: 2, to: 9, what: " Two\n chairs. ", sure: true },
    { from: -3, to: 1, what: "Odd.", sure: false },
  ];
  const found = await impossibleIn(
    async ({ schema, request }) => {
      expect(request).toContain("The pictures: 1 at 0s, 2 at 0.5s, 3 at 1s.");
      return schema.parse({ things: [], faults });
    },
    look,
    { line: "She moves her chair." },
    NEVER,
  );
  expect(found).toEqual([
    { from: 0.5, to: 1, what: "Two chairs.", isSure: true },
    { from: 0, to: 0, what: "Odd.", isSure: false },
  ]);
  expect(await impossibleIn(async () => undefined, look, {}, NEVER)).toBeUndefined();
});

test("Claude Code gets the pictures in a run of its own, with the model that sees best", async () => {
  const viewer = (id: string) =>
    viewerOf({ config } as never, {} as never, id, {
      ...{ program: findProgram(config, id)!, own: null },
    });
  const seen = await viewer("local/claude-code/haiku")!({
    ...{ rules: "Look.", request: "What is it?", images: [Buffer.from("a"), Buffer.from("b")] },
    schema: z.object({ pictures: z.number(), asked: z.string(), model: z.string() }),
    signal: NEVER,
  });
  expect(seen).toEqual({ pictures: 2, asked: "What is it?", model: "sonnet" });
  expect(viewer("local/codex")).toBeUndefined();
});
