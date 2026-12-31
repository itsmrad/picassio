import type { Ai } from "../ai/ai.ts";
import type { SpendContext } from "../ai/spending.ts";
import type { Viewer } from "../films/possible.ts";
import { ask } from "../studio/ask.ts";
import { CLAUDE_CODE } from "./programs.ts";

const MAX_OUTPUT_TOKENS = 6000;
/** In 24 clips, Haiku missed 2 of 12 faults and Sonnet none. Opus uses a plan faster. */
const SEES_BEST = `${CLAUDE_CODE}/sonnet`;

/**
 * Somebody who looks at pictures and knows nothing of the chat, so that nobody judges their own work. It is a run
 * of its own, paid as the chat is. Undefined for a program that cannot be given pictures.
 */
export function viewerOf(ai: Ai, spend: SpendContext, chosen: string): Viewer | undefined {
  const isClaude = chosen === CLAUDE_CODE || chosen.startsWith(`${CLAUDE_CODE}/`);
  if (chosen.startsWith("local/") && !isClaude) return undefined;
  const model = isClaude ? SEES_BEST : chosen;
  return async (question) => {
    const settings = {
      effort: "medium" as const,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      fallbacks: [],
    };
    return (await ask({ ai, spend, model, ...settings, ...question })).value ?? undefined;
  };
}
