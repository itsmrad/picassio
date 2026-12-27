import type { Ai } from "../ai/ai.ts";
import { tokenCost } from "../ai/catalog.ts";
import type { Generate } from "../generate/service.ts";
import { needsOutline } from "./director.ts";
import type { Setup } from "./mode.ts";
import { estimateScenes, type StudioRequest, wordsFor } from "./plan.ts";

/**
 * What a run will probably cost and how long it takes, from the averages of the runs in
 * `docs/benchmarks/results.md`. Scripts and repairs differ, so the cost is a range.
 */
const CHEAPER = 0.7;
const DEARER = 1.8;
/** Small models think longer about a script. */
const SCRIPT_TOKENS_PER_WORD = { strong: 18, balanced: 18, fast: 35 };
const RULES_TOKENS = 2500;
const SCENE = { input: 1700, cacheRead: 2800, output: 500 };
/** One model draws more scenes in a call, so it is told about the video less often. */
const SINGLE = 0.6;
const REVIEW = { input: 350, output: 60 };
const CHARACTERS_PER_WORD = 6;
/** Of the scenes, when pictures from a model are allowed. */
const PICTURES = 0.2;

export async function estimateRun(
  request: StudioRequest,
  setup: Setup,
  ownerId: string,
  { ai, generate }: { ai: Ai; generate: Generate },
) {
  const words = wordsFor(request.durationMs);
  const scenes = estimateScenes(request.durationMs);
  const drawn = scenes * (setup.mode === "single" ? SINGLE : 1);
  const lead = ai.info(setup.lead);
  const none = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let usd =
    tokenCost(lead, {
      ...none,
      // Each chapter is written by someone who has read the ones before it.
      cacheWrite: RULES_TOKENS + (needsOutline(request) ? words * 2 : 0),
      output: words * SCRIPT_TOKENS_PER_WORD[lead.tier],
    }) +
    tokenCost(ai.info(setup.scenes), {
      ...none,
      cacheRead: drawn * SCENE.cacheRead,
      cacheWrite: drawn * SCENE.input,
      output: drawn * SCENE.output,
    });
  if (setup.reviewer)
    usd += tokenCost(ai.info(setup.reviewer), {
      ...none,
      input: RULES_TOKENS + scenes * REVIEW.input,
      output: 300 + scenes * REVIEW.output,
    });
  // These are priced by the piece, so there is little doubt about them.
  let media = 0;
  if (request.voice !== "none") {
    const prompt = "a".repeat(Math.round((words / scenes) * CHARACTERS_PER_WORD));
    const input = { kind: "voice" as const, prompt, ...request.voice };
    media += scenes * (await generate.estimate(input, ownerId)).usd;
  }
  if (request.media !== "none") {
    const kind = request.media === "video" ? ("video" as const) : ("image" as const);
    const each = await generate.estimate({ kind, prompt: "a" }, ownerId);
    media += Math.ceil(scenes * PICTURES) * each.usd;
  }
  const cents = (value: number) => Math.ceil(value * 100) / 100;
  return {
    mode: setup.mode,
    reason: setup.reason,
    lowUsd: cents(usd * CHEAPER + media),
    highUsd: cents(usd * DEARER + media),
    minutes: Math.max(1, Math.ceil((15 + words * 0.17 + scenes) / 60)),
    budgetUsd: request.budgetUsd,
  };
}
