import { APICallError, type ModelMessage, streamText } from "ai";
import { z } from "zod";
import type { Ai } from "../ai/ai.ts";
import { providerError } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import type { SpendContext } from "../ai/spending.ts";
import { AppError, PlainError } from "../errors.ts";
import { appErrorIn } from "./runs.ts";

export type Effort = "low" | "medium" | "high";

export interface Question<T> {
  ai: Ai;
  spend: SpendContext;
  model: string;
  /** The only others that may answer. Left out: the ones that the person chose. */
  fallbacks?: string[];
  effort: Effort;
  /** The same for every call of its kind, so providers can cache it. Nothing about one scene. */
  rules: string;
  /** Shared by the calls of one run, and cached too. People and models wrote it, so it is no rule. */
  context?: string;
  request: string;
  /** JPEG files. */
  images?: Uint8Array[];
  schema: z.ZodType<T>;
  /**
   * Problems that a schema cannot express. Each says what is wrong and what would be right. `tries` is
   * how many answers came before this one.
   */
  check?: (value: T, tries: number) => string[] | Promise<string[]>;
  /** Asks for the part to send again. The default is all of it. */
  again?: string;
  /** Puts a part that was sent again into the last good answer. Throws a `ZodError` if it cannot. */
  merge?: (before: T, part: unknown) => unknown;
  maxOutputTokens: number;
  signal: AbortSignal;
}
export interface Answer<T> {
  /** The last answer that had the right shape. Null when none had. */
  value: T | null;
  /** What is still wrong with it. */
  problems: string[];
  /** What was wrong with each try. Empty lists are good ones. */
  tries: string[][];
}

export const CACHED = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;

/**
 * Asks a model for JSON, checks it, and sends the exact problems back up to `repairs` times.
 * The conversation only grows, so the provider's cache covers all of it but the new part.
 */
export async function ask<T>(question: Question<T>, repairs = 1): Promise<Answer<T>> {
  const { ai, spend, model, fallbacks, rules, context, request, images = [], signal } = question;
  const messages: ModelMessage[] = [
    { role: "system", content: rules, providerOptions: CACHED },
    {
      role: "user",
      content: [
        ...(context ? [{ type: "text" as const, text: context, providerOptions: CACHED }] : []),
        ...images.map((data) => ({ type: "file" as const, mediaType: "image/jpeg", data })),
        { type: "text", text: request },
      ],
    },
  ];
  const tries: string[][] = [];
  let best: { value: T; problems: string[] } | undefined;
  for (;;) {
    let answer: Awaited<ReturnType<typeof stream>>;
    try {
      answer = await stream({
        model: await ai.model(spend, model, { fallbacks }),
        messages,
        allowSystemInMessages: true,
        maxOutputTokens: question.maxOutputTokens,
        abortSignal: signal,
        providerOptions: { anthropic: { effort: question.effort } },
      });
    } catch (caught) {
      const error = await explained(caught, question);
      // Whatever stops a repair, the answer that was paid for is worth keeping.
      const over = signal.aborted || appErrorIn(error)?.code === "stopped";
      if (best && !over) return { ...best, tries };
      throw error;
    }
    if (answer.finishReason === "content-filter") {
      if (best) return { ...best, tries };
      throw new AppError(422, "declined", "The model declined this request. Change the brief.");
    }
    const { value, problems } =
      answer.finishReason === "length"
        ? { value: null, problems: ["The answer was cut off. Write a shorter one."] }
        : await read(answer.text, question, best?.value, tries.length);
    tries.push(problems);
    if (value) best = { value, problems };
    if (!problems.length || tries.length > repairs)
      return { value: null, problems, ...best, tries };
    messages.push(...answer.messages, {
      role: "user",
      content: `Fix these problems. ${(best && question.again) || "Return the whole JSON again."}\n${problems.map((p) => `- ${p}`).join("\n")}`,
    });
  }
}

/** A provider's refusal in words for a person. The run pauses at an empty balance. */
async function explained(
  error: unknown,
  { ai, spend, model }: Pick<Question<unknown>, "ai" | "spend" | "model">,
) {
  const cause = error instanceof Error && "lastError" in error ? error.lastError : error;
  if (!APICallError.isInstance(cause) || !cause.statusCode) return error;
  const provider = model.split("/")[0] as ProviderId;
  const { key } = await ai.keyFor(spend.ownerId, provider);
  return providerError(provider, cause.statusCode, cause.responseBody ?? cause.message, key);
}

/** Waits for a whole answer. Streamed, because a request that is silent for five minutes is cut off. */
async function stream(call: Parameters<typeof streamText>[0]) {
  const errors: unknown[] = [];
  const result = streamText({ ...call, onError: ({ error }) => void errors.push(error) });
  try {
    const [text, finishReason, { messages }] = await Promise.all([
      result.text,
      result.finishReason,
      result.response,
    ]);
    if (!errors.length) return { text, finishReason, messages };
  } catch (error) {
    errors.push(error);
  }
  // The first one says what went wrong. Later ones only say that there is no answer.
  const [first] = errors;
  if (first instanceof Error) throw first;
  throw new PlainError("The model stopped in the middle of its answer. Try again.", {
    cause: first,
  });
}

const MAX_PROBLEMS = 12;
const MAX_BRACKETS = 5;

/**
 * Reads JSON with a bracket too many or too few. Models that make this mistake repeat it when they are
 * asked again. The schema still decides whether the result makes sense.
 */
function parse(text: string): unknown {
  let json = text;
  for (let fixed = 0; ; fixed++) {
    try {
      return JSON.parse(json);
    } catch (error) {
      const { message } = error as Error;
      const at = Number(/at position (\d+)/.exec(message)?.[1] ?? Number.NaN);
      const after = /^Expected ',' or '([}\]])'/.exec(message)?.[1];
      if (fixed >= MAX_BRACKETS || !after || !"}]".includes(json[at] ?? " ")) throw error;
      // In a list, a stray "}" goes. In an object, "]" means that its "}" was forgotten.
      json =
        json.slice(0, at) + (after === "}" ? "}" : "") + json.slice(after === "}" ? at : at + 1);
    }
  }
}

export async function read<T>(
  text: string,
  { schema, check, merge }: Pick<Question<T>, "schema" | "check" | "merge">,
  before?: T,
  tries = 0,
): Promise<{ value: T | null; problems: string[] }> {
  try {
    const json = parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const value = schema.parse(before && merge ? merge(before, json) : json);
    return { value, problems: ((await check?.(value, tries)) ?? []).slice(0, MAX_PROBLEMS) };
  } catch (error) {
    const problems =
      error instanceof z.ZodError
        ? error.issues.map((i) => `${i.path.join(".") || "answer"}: ${i.message}`)
        : [`This is not valid JSON: ${(error as Error).message}`];
    return { value: null, problems: problems.slice(0, MAX_PROBLEMS) };
  }
}
