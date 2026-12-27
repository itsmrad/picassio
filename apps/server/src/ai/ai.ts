import { createAnthropic } from "@ai-sdk/anthropic";
import { APICallError, type LanguageModelMiddleware, wrapLanguageModel } from "ai";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import { LANGUAGE_MODELS, type LanguageModelInfo, type Tokens, tokenCost } from "./catalog.ts";
import { PROVIDERS, type ProviderId } from "./providers.ts";
import type { Reservation, SpendContext, Spending } from "./spending.ts";

type Middleware = Required<LanguageModelMiddleware>;
type CallOptions = Parameters<Middleware["wrapGenerate"]>[0]["params"];
type Usage = Awaited<ReturnType<Middleware["wrapGenerate"]>>["usage"];

/** Bounds what one call can cost when the caller does not say. */
const DEFAULT_MAX_OUTPUT = 16_000;

/** Language models for the rest of the app. Every call is priced, limited, and recorded. */
export class Ai {
  private readonly config: Config;
  private readonly spending: Spending;

  constructor(config: Config, spending: Spending) {
    this.config = config;
    this.spending = spending;
  }

  info(modelId: string): LanguageModelInfo {
    const info = LANGUAGE_MODELS.find((m) => m.id === modelId);
    if (!info) throw new AppError(422, "unknown_model", `There is no model called ${modelId}.`);
    return info;
  }

  /** The key to use for a provider: the user's own if they saved one, else this server's. */
  async keyFor(
    ownerId: string,
    provider: ProviderId,
  ): Promise<{ key: string; paidBy: "user" | "platform" }> {
    const found = await this.findKey(ownerId, provider);
    if (found) return found;
    const { label } = PROVIDERS[provider];
    throw new AppError(422, "no_key", `Add a key for ${label} in Settings to use this model.`);
  }

  async hasKey(ownerId: string, provider: ProviderId): Promise<boolean> {
    return (await this.findKey(ownerId, provider)) !== null;
  }

  private async findKey(_ownerId: string, provider: ProviderId) {
    const key = this.config[PROVIDERS[provider].envKey];
    return key ? { key, paidBy: "platform" as const } : null;
  }

  /** A model for the AI SDK's `generateText` and `streamText`. */
  async model(context: SpendContext, modelId: string) {
    const info = this.info(modelId);
    const [provider, name] = modelId.split("/") as [ProviderId, string];
    const { key, paidBy } = await this.keyFor(context.ownerId, provider);
    const reserve = (params: CallOptions) =>
      this.spending.reserve(context, {
        provider,
        model: name,
        paidBy,
        maxUsd: tokenCost(info, {
          input: 0,
          cacheRead: 0,
          // The dearest way the prompt can be charged.
          cacheWrite: estimateTokens(params),
          output: params.maxOutputTokens ?? DEFAULT_MAX_OUTPUT,
        }),
      });
    return wrapLanguageModel({
      model: createAnthropic({ apiKey: key })(name),
      middleware: metered(info, reserve),
    });
  }
}

const NEVER_CONNECTED = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)$/;

/**
 * False when the provider refused the call or never got it. A gateway that stopped waiting (504)
 * did not refuse: the provider behind it may have done the work.
 */
export function mayBeCharged(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (APICallError.isInstance(e) && (e.statusCode ?? 0) >= 300) return e.statusCode === 504;
    if ("code" in e && NEVER_CONNECTED.test(String(e.code))) return false;
  }
  return true;
}

function metered(
  info: LanguageModelInfo,
  reserve: (params: CallOptions) => Promise<Reservation>,
): LanguageModelMiddleware {
  /** Makes the call with money set aside. If it fails, that is given back or counted in full. */
  const send = async <T>(params: CallOptions, call: () => PromiseLike<T>) => {
    params.abortSignal?.throwIfAborted();
    const reservation = await reserve(params);
    let sent = false;
    try {
      await reservation.sent();
      sent = true;
      return { reservation, result: await call() };
    } catch (error) {
      const close = sent && mayBeCharged(error) ? reservation.writeOff() : reservation.release();
      // If this cannot be written down, the money stays set aside and goes on counting.
      await close.catch(() => {});
      throw error;
    }
  };
  // The same here, and the caller still gets the answer that was paid for.
  const settle = (reservation: Reservation, tokens: Tokens) =>
    reservation.settle(tokenCost(info, tokens), { ...tokens }).catch(() => {});
  return {
    specificationVersion: "v4",
    transformParams: async ({ params }) => ({
      ...params,
      maxOutputTokens: params.maxOutputTokens ?? DEFAULT_MAX_OUTPUT,
    }),
    wrapGenerate: async ({ doGenerate, params }) => {
      const { reservation, result } = await send(params, doGenerate);
      await settle(reservation, readUsage(result.usage));
      return result;
    },
    wrapStream: async ({ doStream, params }) => {
      const { reservation, result } = await send(params, doStream);
      let usage: Usage | undefined;
      let input: Omit<Tokens, "output"> | undefined;
      const finish = async () => {
        if (usage?.outputTokens.total !== undefined) return settle(reservation, readUsage(usage));
        // Cut off or stopped. What it wrote is not known, because thinking can be hidden.
        const output = params.maxOutputTokens ?? DEFAULT_MAX_OUTPUT;
        await reservation.writeOff(input && tokenCost(info, { ...input, output })).catch(() => {});
      };
      const meter: Transformer<StreamPart, StreamPart> & { cancel: () => Promise<void> } = {
        transform(part, controller) {
          if (part.type === "finish") usage = part.usage;
          input ??= readFirstUsage(part);
          controller.enqueue(part);
        },
        flush: finish,
        cancel: finish,
      };
      return { ...result, stream: result.stream.pipeThrough(new TransformStream(meter)) };
    },
  };
}
type StreamPart =
  Awaited<ReturnType<Middleware["wrapStream"]>>["stream"] extends ReadableStream<infer T>
    ? T
    : never;

/** What the prompt cost, which this provider says before it answers. */
function readFirstUsage(part: StreamPart): Omit<Tokens, "output"> | undefined {
  if (part.type !== "custom" || part.kind !== "anthropic.message_start") return;
  const usage = part.providerMetadata?.anthropic?.usage as Record<string, number> | undefined;
  if (typeof usage?.input_tokens !== "number") return;
  return {
    input: usage.input_tokens,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  };
}

const readUsage = ({ inputTokens, outputTokens }: Usage): Tokens => ({
  input: inputTokens.noCache ?? inputTokens.total ?? 0,
  cacheRead: inputTokens.cacheRead ?? 0,
  cacheWrite: inputTokens.cacheWrite ?? 0,
  output: outputTokens.total ?? 0,
});

/**
 * Errs on the high side: three bytes to a token, and 2000 tokens to an image. Bytes, because a
 * character of Hindi or Japanese is three of them and often a whole token.
 */
export function estimateTokens({ prompt, tools }: Pick<CallOptions, "prompt" | "tools">): number {
  let files = 0;
  const text = JSON.stringify([prompt, tools], (_, value) => {
    if (value && typeof value === "object" && value.type === "file") {
      files++;
      return undefined;
    }
    return value;
  });
  return Math.ceil(Buffer.byteLength(text) / 3) + files * 2000 + 500;
}
