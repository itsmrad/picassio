import { setTimeout as sleep } from "node:timers/promises";
import type { wrapLanguageModel } from "ai";
import { AppError } from "../errors.ts";
import type { LanguageModelInfo } from "./catalog.ts";

type LanguageModel = ReturnType<typeof wrapLanguageModel>;
type CallOptions = Parameters<LanguageModel["doGenerate"]>[0];
type Result = Awaited<ReturnType<LanguageModel["doGenerate"]>>;
type Message = CallOptions["prompt"][number];

/** Words, or a JPEG file, in the order in which they are read. */
export type Shown = string | Uint8Array;

/** One question that knows of nothing else: no chat, no project, and no tools. */
export interface LinkedQuestion {
  /** One of `models`. */
  model: string;
  rules: string;
  request: Shown[];
  effort?: "low" | "medium" | "high";
  signal?: AbortSignal;
}

/**
 * A program that a person linked, which answers with their own subscription. Only the program itself
 * talks to its provider: nothing here has a key or a sign-in.
 */
export interface Linked {
  /** They cost nothing by the call. */
  models: LanguageModelInfo[];
  /** Null when it can answer now. Otherwise what to do, or undefined when it is not there at all. */
  problem(ownerId: string): Promise<string | null | undefined>;
  answer(ownerId: string, question: LinkedQuestion): Promise<string>;
}

const UNKNOWN: Result["usage"] = {
  inputTokens: {
    total: undefined,
    noCache: undefined,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

/** The linked program as a model for the AI SDK, for a single answer. `say` sends the question. */
export function linkedModel(
  modelId: string,
  say: (question: LinkedQuestion) => Promise<string>,
): LanguageModel {
  const generate = async ({
    prompt,
    tools,
    responseFormat,
    providerOptions,
    abortSignal,
  }: CallOptions): Promise<Result> => {
    if (tools?.length) throw new Error("A linked program gets no tools here.");
    const rules = prompt.flatMap((m) => (m.role === "system" ? [m.content] : []));
    const schema = responseFormat?.type === "json" ? responseFormat.schema : undefined;
    if (schema) {
      rules.push(`Answer with JSON only, of this JSON schema:\n${JSON.stringify(schema)}`);
    }
    const text = await say({
      model: modelId,
      rules: rules.join("\n\n"),
      request: prompt.flatMap(shown),
      effort: providerOptions?.anthropic?.effort as LinkedQuestion["effort"],
      signal: abortSignal,
    });
    // People see no harm in a word before the JSON, but the SDK does.
    const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    return {
      content: [{ type: "text", text: (schema && json) || text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: UNKNOWN,
      warnings: [],
    };
  };
  return {
    specificationVersion: "v4",
    provider: "linked",
    modelId,
    supportedUrls: {},
    doGenerate: generate,
    doStream: async (options) => {
      const { content, finishReason, usage } = await generate(options);
      const [answer] = content;
      const id = "answer";
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            controller.enqueue({ type: "text-start", id });
            const delta = answer?.type === "text" ? answer.text : "";
            controller.enqueue({ type: "text-delta", id, delta });
            controller.enqueue({ type: "text-end", id });
            controller.enqueue({ type: "finish", finishReason, usage });
            controller.close();
          },
        }),
      };
    },
  };
}

/** It remembers nothing, so its own earlier answer is sent along when it has to be corrected. */
function shown({ role, content }: Message): Shown[] {
  if (role === "system" || role === "tool") return [];
  const parts = content.flatMap((part): Shown[] => {
    if (part.type === "text") return [part.text];
    if (part.type !== "file" || part.data.type !== "data") return [];
    const { data } = part.data;
    return [typeof data === "string" ? Buffer.from(data, "base64") : data];
  });
  return role === "assistant" ? ["<your_last_answer>", ...parts, "</your_last_answer>"] : parts;
}

/** Lets so many work at once. The others wait for their turn, or until they are stopped. */
export function inLine(places: number) {
  let taken = 0;
  return async <T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> => {
    while (taken >= places) await sleep(100, undefined, { signal });
    taken++;
    try {
      return await work();
    } finally {
      taken--;
    }
  };
}

export const linkedElsewhere = (name = "Claude Code") =>
  new AppError(
    403,
    "other_computer",
    `${name} answers only on the computer that runs Picassio. If this is that computer, try again. If not, pick another model.`,
  );
