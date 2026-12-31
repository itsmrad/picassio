import type { Ai } from "../ai/ai.ts";
import { LANGUAGE_MODELS } from "../ai/catalog.ts";
import { AppError } from "../errors.ts";
import { estimateScenes, type StudioRequest } from "./plan.ts";

/** How a run is made. Only this differs between one model and a team: the steps are the same. */
export interface Setup {
  mode: "single" | "team";
  /** Shown to the person. */
  reason: string;
  /** Writes the plan and the script. */
  lead: string;
  /** Fills in the pictures of each scene. */
  scenes: string;
  /** Looks at the finished video. Null: nobody does. */
  reviewer: string | null;
  /** Most scenes given to one call. */
  scenesPerCall: number;
  /** Each call sees what earlier ones made, so they cannot run side by side. */
  inOrder: boolean;
  /** The models that make the parts of a video like a reference. */
  makers?: Makers;
}
export interface Makers {
  picture: string;
  /** Null without a key for one. Then all pictures stay still. */
  clip: string | null;
  /** Null when the captions carry the words. */
  voice: string | null;
  /** Null without a key for one. Then only the sounds that come with the app are used. */
  sound: string | null;
}

const byTier = (tier: "strong" | "balanced" | "fast") =>
  LANGUAGE_MODELS.find((m) => m.tier === tier)!.id;

/**
 * Up to this many scenes, about a minute, a team saves little time, and a judge preferred one strong model.
 * Beyond it a team costs half as much: see `docs/benchmarks/swarm-evaluation.md`.
 */
const FEW_SCENES = 8;

export async function chooseSetup(
  request: StudioRequest,
  ownerId: string,
  ai: Pick<Ai, "describe" | "canUse" | "standIn">,
): Promise<Setup> {
  const scenes = estimateScenes(request.durationMs);
  const lead = await ai.standIn(ownerId, request.models.lead ?? byTier("strong"));
  const { tier } = await ai.describe(ownerId, lead);
  const [mode, reason] = pick(request.mode, scenes, tier);
  const team = mode === "team";
  /** The usual one, or `other` when this person has no key for it. */
  const usual = async <T>(tier: "balanced" | "fast", other: T) => {
    const id = await ai.standIn(ownerId, byTier(tier));
    return (await ai.canUse(ownerId, id)) ? id : other;
  };
  // The reviewer looks at pictures, and a model that is not in our list may not be able to.
  const canSee = LANGUAGE_MODELS.some((m) => m.id === lead);
  const setup: Setup = {
    mode,
    reason,
    lead,
    scenes: request.models.scenes
      ? await ai.standIn(ownerId, request.models.scenes)
      : team
        ? await usual("fast", lead)
        : lead,
    reviewer:
      request.models.reviewer === undefined
        ? team
          ? await usual("balanced", canSee ? lead : null)
          : null
        : request.models.reviewer,
    scenesPerCall: team ? 3 : 12,
    inOrder: !team,
  };
  for (const model of [setup.scenes, setup.reviewer]) if (model) await ai.describe(ownerId, model);
  if (request.media !== "none" && request.budgetUsd < 0.5)
    throw new AppError(
      422,
      "budget_too_low",
      "Pictures and clips need a budget of at least $0.50.",
    );
  return setup;
}

function pick(
  asked: StudioRequest["mode"],
  scenes: number,
  tier: "strong" | "balanced" | "fast",
): [Setup["mode"], string] {
  if (asked !== "auto") return [asked, "You chose this."];
  if (scenes <= FEW_SCENES)
    return [
      "single",
      `About ${scenes} scenes: for a video this short, one model does as well as a team.`,
    ];
  if (tier === "fast") return ["single", "A team needs a strong model to lead it."];
  return [
    "team",
    `About ${scenes} scenes: a strong model writes, and small ones draw side by side.`,
  ];
}
