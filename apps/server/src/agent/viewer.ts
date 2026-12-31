import type { SpendContext } from "../ai/spending.ts";
import type { Viewer } from "../films/possible.ts";
import type { Services } from "../services.ts";
import { ask, read } from "../studio/ask.ts";
import { type OwnToken, type Program, runProgram } from "./programs.ts";

const MAX_OUTPUT_TOKENS = 6000;

/**
 * Somebody who looks at pictures and knows nothing of the chat, so that nobody judges their own work. It is the
 * model that the person chose, in a run of its own. Undefined for a program that cannot be given pictures.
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
  return async ({ rules, request, images, schema, signal }) => {
    let answer = "";
    await runProgram(program.program, config, {
      ...{ own: program.own, instructions: rules, prompt: request, images, signal },
      say: (text) => {
        answer += text;
      },
    });
    return (await read(answer, { schema })).value ?? undefined;
  };
}
