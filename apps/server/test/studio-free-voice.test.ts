import { expect, test, vi } from "vitest";
import type * as freeVoice from "../src/speech/free-voice.ts";
import { until } from "./helpers.ts";
import { studioWorld } from "./studio-world.ts";

/** Which lines were begun, and which were told to stop. A line here never ends by itself. */
const begun: string[] = [];
const stopped: string[] = [];
vi.mock("../src/speech/free-voice.ts", async (load) => {
  const real = await load<typeof freeVoice>();
  const speaker: freeVoice.Speaker = ({ text }, signal) => {
    begun.push(text);
    return new Promise((_, stop) =>
      signal.addEventListener("abort", () => stop(stopped.push(text)), { once: true }),
    );
  };
  const voiceMaker: typeof real.voiceMaker = (folder, ffmpeg) =>
    real.voiceMaker(folder, ffmpeg, speaker);
  return { ...real, voiceMaker };
});
const world = studioWorld();
const { ana, reach, start } = world;

test("stopping a run stops the free voice that speaks, and no line of it goes on", {
  timeout: 60_000,
}, async () => {
  world.services.config.LOCAL_VOICES = true;
  const { runId } = await start({ voice: { model: "server-voice/phonon", voice: "finn" } });
  await until(async () => begun.length === 1, 20_000);
  await ana("POST", `/api/runs/${runId}/cancel`);
  await reach(runId, "cancelled");
  // One that waited can still begin when the line before it ends, and is told to stop as well.
  await until(async () => stopped.length > 0 && stopped.length === begun.length);
  await new Promise((done) => setTimeout(done, 1000));
  expect(stopped).toEqual(begun);
});
