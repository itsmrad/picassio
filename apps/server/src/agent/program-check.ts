import type { Config } from "../env.ts";
import type { FreeChecker } from "../generate/people.ts";
import type { ProgramTokens } from "./program-tokens.ts";
import { findProgram, runProgram, whyUnavailable } from "./programs.ts";

/** Its smallest model, because each picture, clip, and voice waits for this. */
const PROGRAM = "local/claude-code/haiku";

/**
 * Reads what is to be made for real people with Claude Code, for whoever has no key that can. It is a
 * run of its own, without our tools and without the chat, so the chat cannot answer for it.
 */
export function programCheck(config: Config, tokens: ProgramTokens): FreeChecker {
  const program = findProgram(config, PROGRAM);
  return {
    async isReady(ownerId) {
      if (!program) return false;
      const tokenOf = (await tokens.has(ownerId, program)) ? ownerId : null;
      return !(await whyUnavailable(program, config, tokenOf));
    },
    async answer(ownerId, instructions, prompt, signal) {
      let answer = "";
      await runProgram(program!, config, {
        own: await tokens.find(ownerId, program!),
        ...{ instructions, prompt, signal },
        say: (text) => {
          answer += text;
        },
      });
      return answer;
    },
  };
}
