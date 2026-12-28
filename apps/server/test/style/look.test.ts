import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { analyse } from "../../src/style/analyse.ts";
import { readLook } from "../../src/style/measure/look.ts";
import { testServer } from "../helpers.ts";
import { INK, makeReference } from "./references.ts";

/** One real call to a vision model, about one cent. */
const live = test.runIf(process.env.LIVE_AI === "1");
let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
  server.services.config.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
});
afterAll(() => server.close());

live(
  "a model describes the pictures, and the cost is written down",
  async () => {
    const { ai, config, ffmpeg, spending } = server.services;
    const dir = await mkdtemp(join(config.DATA_DIR, "made-"));
    const ownerId = (await server.signUp("ann")).userId;
    const context = { ownerId, purpose: "style", runId: "look", runLimitUsd: 0.1 };
    const { measures, notes } = await analyse(await makeReference(dir, "ink", INK), {
      ffmpeg,
      look: (sheet, about) => readLook(ai, context, sheet, about),
    });
    expect(notes).toEqual([]);
    expect(measures["look.kind"]).toMatchObject({ value: "animated", confidence: 0.95 });
    expect(measures["look.background"]!.value).toBe("plain");
    expect(measures["look.fill"]!.value).toBe("flat");
    const spent = await spending.runTotal("look");
    console.log(`spent $${spent.toFixed(4)}`, JSON.stringify(measures["story.tone"]));
    expect(spent).toBeLessThan(0.05);
  },
  90_000,
);
