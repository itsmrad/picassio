import type { Linked } from "../ai/linked.ts";
import type { Config } from "../env.ts";
import type { ProgramTokens } from "./program-tokens.ts";
import { findProgram, isMissing, runProgram, whyUnavailable } from "./programs.ts";

const PROGRAM = "local/claude-code";
const FREE = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
const TIERS = { opus: "strong", sonnet: "balanced", haiku: "fast" } as const;
/** Below what each of them reads at once, with room for its own words around ours. */
const CONTEXT_TOKENS = 150_000;

/**
 * Claude Code for single questions, or undefined where this server runs no programs. Each question is
 * a run of its own, without our tools and without the chat, so the chat cannot answer for it.
 */
export function linkedClaude(config: Config, tokens: ProgramTokens): Linked | undefined {
  const usual = findProgram(config, PROGRAM);
  if (!usual) return undefined;
  return {
    models: (usual.models ?? []).map(({ id, name }) => ({
      id: `${PROGRAM}/${id}`,
      label: `${usual.name}: ${name}`,
      tier: TIERS[id as keyof typeof TIERS],
      contextTokens: CONTEXT_TOKENS,
      price: FREE,
    })),
    async problem(ownerId) {
      const tokenOf = (await tokens.has(ownerId, usual)) ? ownerId : null;
      const why = await whyUnavailable(usual, config, tokenOf);
      // Whoever does not have the program is not told to use it.
      return isMissing(usual, why) ? undefined : why;
    },
    async answer(ownerId, { model, rules, request, effort, signal }) {
      const program = findProgram(config, model)!;
      let answer = "";
      await runProgram(program, config, {
        own: await tokens.find(ownerId, program),
        instructions: rules,
        prompt: request,
        effort,
        signal: signal ?? new AbortController().signal,
        say: (text) => {
          answer += text;
        },
      });
      return answer;
    },
  };
}
