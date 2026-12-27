import { generateText, type ModelMessage } from "ai";
import type { z } from "zod";
import type { Ai } from "../ai/ai.ts";
import type { SpendContext } from "../ai/spending.ts";
import { AppError } from "../errors.ts";

export type Effort = "low" | "medium" | "high";

export interface Question<T> {
  ai: Ai;
  spend: SpendContext;
  model: string;
  effort: Effort;
  /** The same for every call of its kind, so providers can cache it. Nothing about one scene. */
  rules: string;
  /** Shared by the calls of one run. Cached too. */
  context?: string;
  request: string;
  /** JPEG files. */
  images?: Uint8Array[];
  schema: z.ZodType<T>;
  /** Problems that a schema cannot express. Each says what is wrong and what would be right. */
  check?: (value: T) => string[];
  /** Asks for the part to send again. The default is all of it. */
  again?: string;
  /** Puts a part that was sent again into the last good answer. */
  merge?: (before: T, part: unknown) => unknown;
  maxOutputTokens: number;
  signal: AbortSignal;
}
export interface Answer<T> {
  /** Null when the last answer did not even have the right shape. */
  value: T | null;
  /** What is still wrong after the last try. */
  problems: string[];
  /** What was wrong with each try. Empty lists are good ones. */
  tries: string[][];
}

const CACHED = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;

/**
 * Asks a model for JSON, checks it, and sends the exact problems back up to `repairs` times.
 * The conversation only grows, so the provider's cache covers all of it but the new part.
 */
export async function ask<T>(question: Question<T>, repairs = 1): Promise<Answer<T>> {
  const { ai, spend, model, rules, context, request, images = [], signal } = question;
  const messages: ModelMessage[] = [
    { role: "system", content: rules, providerOptions: CACHED },
    ...(context ? [{ role: "system" as const, content: context, providerOptions: CACHED }] : []),
    {
      role: "user",
      content: [
        ...images.map((data) => ({ type: "file" as const, mediaType: "image/jpeg", data })),
        { type: "text", text: request },
      ],
    },
  ];
  const tries: string[][] = [];
  let before: T | null = null;
  for (;;) {
    const result = await generateText({
      model: await ai.model(spend, model),
      messages,
      allowSystemInMessages: true,
      maxOutputTokens: question.maxOutputTokens,
      abortSignal: signal,
      providerOptions: { anthropic: { effort: question.effort } },
    });
    if (result.finishReason === "content-filter")
      throw new AppError(422, "declined", "The model declined this request. Change the brief.");
    const { value, problems }: { value: T | null; problems: string[] } =
      result.finishReason === "length"
        ? { value: null, problems: ["The answer was cut off. Write a shorter one."] }
        : read(result.text, question, before);
    tries.push(problems);
    before = value ?? before;
    if (!problems.length || tries.length > repairs) return { value: before, problems, tries };
    messages.push(...result.response.messages, {
      role: "user",
      content: `Fix these problems. ${(before && question.again) || "Return the whole JSON again."}\n${problems.map((p) => `- ${p}`).join("\n")}`,
    });
  }
}

const MAX_PROBLEMS = 12;

export function read<T>(
  text: string,
  { schema, check, merge }: Pick<Question<T>, "schema" | "check" | "merge">,
  before: T | null = null,
): { value: T | null; problems: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch (error) {
    return { value: null, problems: [`This is not valid JSON: ${(error as Error).message}`] };
  }
  if (before && merge) json = merge(before, json);
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (i) => `${i.path.join(".") || "answer"}: ${i.message}`,
    );
    return { value: null, problems: problems.slice(0, MAX_PROBLEMS) };
  }
  return { value: parsed.data, problems: (check?.(parsed.data) ?? []).slice(0, MAX_PROBLEMS) };
}
