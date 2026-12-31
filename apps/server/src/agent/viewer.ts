import type { SpendContext } from "../ai/spending.ts";
import type { Viewer } from "../films/possible.ts";
import type { Services } from "../services.ts";
import { ask, read } from "../studio/ask.ts";
import { type OwnToken, type Program, runProgram } from "./programs.ts";

const MAX_OUTPUT_TOKENS = 6000;
/** Of Claude Code. In 24 clips, Haiku missed 2 of 12 faults and Sonnet none. Opus uses a plan faster. */
const LOOKS_BEST = "sonnet";

/**
 * Somebody who looks at pictures and knows nothing of the chat, so that nobody judges their own work. It is a run
 * of its own, paid as the chat is. Undefined for a program that cannot be given pictures.
 */
export function viewerOf(
  { ai, config }: Pick<Services, "ai" | "config">,
  spend: SpendContext,
  model: string,
  program?: { program: Program; own: OwnToken | null },
): Viewer | undefined {
  if (!program)
    return async ({ rules, request, images, schema, signal }) => {
      const question = { ai, spend, model, rules, request, images, schema, signal };
      const { value } = await ask({
        ...{ ...question, effort: "medium", maxOutputTokens: MAX_OUTPUT_TOKENS },
      });
      return value ?? undefined;
    };
  if (!program.program.withPictures) return undefined;
  const viewer = { ...program.program, model: LOOKS_BEST };
  return async ({ rules, request, images, schema, signal }) => {
    let answer = "";
    await runProgram(viewer, config, {
      ...{ own: program.own, instructions: rules, prompt: request, images, signal },
      say: (text) => {
        answer += text;
      },
    });
    return (await read(answer, { schema })).value ?? undefined;
  };
}
