import type { Ai } from "../ai/ai.ts";
import { type LanguageModelInfo, tokenCost } from "../ai/catalog.ts";
import type { priceOfCheck } from "../generate/people.ts";
import type { Generate } from "../generate/service.ts";
import { needsOutline, SCRIPT_MAX_TOKENS } from "./director.ts";
import type { Setup } from "./mode.ts";
import { estimateScenes, type StudioRequest, wordsFor } from "./plan.ts";

/**
 * What a run will probably cost and how long it takes, from the averages of the runs in
 * `docs/benchmarks/results.md`. Scripts and repairs differ, so the cost is a range.
 */
const CHEAPER = 0.65;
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

/** Seconds, from three films with a narrator by a team and one by a single model, which draws in turn. */
const SCRIPT_S = { start: 25, word: 0.16 };
const REST_S = { single: { start: 20, scene: 8 }, team: { start: 50, scene: 0.5 } };

export async function estimateRun(
  request: StudioRequest,
  setup: Setup,
  ownerId: string,
  { ai, generate }: { ai: Ai; generate: Generate },
) {
  const words = wordsFor(request.durationMs);
  const scenes = estimateScenes(request.durationMs);
  const drawn = scenes * (setup.mode === "single" ? SINGLE : 1);
  const lead = await ai.describe(ownerId, setup.lead);
  const artist = await ai.describe(ownerId, setup.scenes);
  const reviewer = setup.reviewer ? await ai.describe(ownerId, setup.reviewer) : null;
  const none = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let usd =
    tokenCost(lead, {
      ...none,
      // Each chapter is written by someone who has read the ones before it.
      cacheWrite: RULES_TOKENS + (needsOutline(request) ? words * 2 : 0),
      output: words * SCRIPT_TOKENS_PER_WORD[lead.tier],
    }) +
    tokenCost(artist, {
      ...none,
      cacheRead: drawn * SCENE.cacheRead,
      cacheWrite: drawn * SCENE.input,
      output: drawn * SCENE.output,
    });
  if (reviewer)
    usd += tokenCost(reviewer, {
      ...none,
      input: RULES_TOKENS + scenes * REVIEW.input,
      output: 300 + scenes * REVIEW.output,
    });
  // These are priced by the piece, so there is little doubt about them.
  let media = 0;
  // Reading the words for real people nearly always costs far less than it could.
  const checks = { usual: 0, most: 0 };
  const addChecks = (price: Awaited<ReturnType<typeof priceOfCheck>>, times = 1) => {
    checks.usual += price.usualUsd * times;
    checks.most += price.mostUsd * times;
  };
  if (request.voice !== "none") {
    const prompt = "a".repeat(Math.round((words / scenes) * CHARACTERS_PER_WORD));
    const params = { language: request.language };
    const input = { kind: "voice" as const, prompt, params, ...request.voice };
    media += scenes * (await generate.price(input, ownerId)).usd;
    // The whole script is read once.
    const script = { kind: "voice" as const, prompt: prompt.repeat(scenes), params: {} };
    addChecks(await generate.priceOfCheck(script, ownerId));
  }
  if (request.media !== "none") {
    const input =
      request.media === "video"
        ? { kind: "video" as const, ...clipOf(request.durationMs / scenes) }
        : { kind: "image" as const };
    const each = await generate.price({ ...input, prompt: "a" }, ownerId);
    const pictures = Math.ceil(scenes * PICTURES);
    media += pictures * each.usd;
    addChecks(each.check, pictures);
  }
  const leastUsd = leastBudget(request, lead);
  const rest = REST_S[setup.mode];
  const seconds = SCRIPT_S.start + words * SCRIPT_S.word + rest.start + scenes * rest.scene;
  return {
    mode: setup.mode,
    reason: setup.reason,
    lowUsd: cents(usd * CHEAPER + media + checks.usual),
    highUsd: Math.max(leastUsd, cents(usd * DEARER + media + checks.most)),
    minutes: Math.ceil(seconds / 60),
    budgetUsd: request.budgetUsd,
    leastUsd,
    priceUnknown: [lead, artist, reviewer].some((model) => model?.priceUnknown),
  };
}

const cents = (value: number) => Math.ceil(value * 100) / 100;

/** The first call sets aside the most it could cost, so a lower budget could not even start. */
export const leastBudget = (request: StudioRequest, lead: LanguageModelInfo) =>
  cents(
    tokenCost(lead, {
      input: 0,
      cacheRead: 0,
      cacheWrite:
        RULES_TOKENS * 2 +
        Buffer.byteLength(JSON.stringify([request.brief, request.recreate?.recipe])) / 3,
      output: SCRIPT_MAX_TOKENS,
    }),
  );

/** How a clip for a scene of this length is ordered. */
export const clipOf = (durationMs: number) => ({
  durationMs: Math.round(Math.min(8000, Math.max(5000, durationMs))),
  params: { sound: false },
});
