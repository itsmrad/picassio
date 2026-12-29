import { setTimeout as sleep } from "node:timers/promises";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  APICallError,
  EmptyResponseBodyError,
  InvalidResponseDataError,
  JSONParseError,
  type LanguageModelMiddleware,
  TypeValidationError,
  wrapLanguageModel,
} from "ai";
import { eq } from "drizzle-orm";
import { type Asker, lockAsker } from "../access/asker.ts";
import type { Database } from "../db/client.ts";
import { aiSettings } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import {
  LANGUAGE_MODELS,
  type LanguageModelInfo,
  type TokenPrice,
  type Tokens,
  tokenCost,
} from "./catalog.ts";
import {
  callProvider,
  cutShort,
  noAnswer,
  providerError,
  waitBeforeRetry,
  wasFree,
} from "./http.ts";
import { type FoundKey, ProviderKeys } from "./keys.ts";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "./providers.ts";
import type { Reservation, SpendContext, Spending } from "./spending.ts";

type LanguageModel = ReturnType<typeof wrapLanguageModel>;
interface Connected {
  model: LanguageModel;
  paidBy: FoundKey["paidBy"];
}
type Middleware = Required<LanguageModelMiddleware>;
type CallOptions = Parameters<Middleware["wrapGenerate"]>[0]["params"];
type Usage = Awaited<ReturnType<Middleware["wrapGenerate"]>>["usage"];

/** Bounds what one call can cost when the caller does not say. */
const DEFAULT_MAX_OUTPUT = 16_000;
/** Problems that another model may not have. A refused or wrong request would fail there too. */
const WORTH_ANOTHER_MODEL = [
  "no_key",
  "platform_limit",
  "bad_key",
  "no_credit",
  "plan",
  "rate_limit",
  "unavailable",
];
const UNREADABLE = [
  EmptyResponseBodyError,
  InvalidResponseDataError,
  JSONParseError,
  TypeValidationError,
];
const OPENROUTER = "https://openrouter.ai/api/v1";
/** Claude under the names of OpenRouter, such as "anthropic/claude-opus-5.6". */
const ROUTED_CLAUDE = /^anthropic\/(claude-[\w.-]+)$/;
/** Claude from 4.6 on decides by itself how much to think, inside the length of its answer. */
const THINKS_FREELY = /claude-[a-z]+-(4[.-][6-9]|[5-9])(?!\d)/;

export interface Answering {
  info: LanguageModelInfo;
  paidBy: "user" | "platform";
}

/** Language models for the rest of the app. Every call is priced, limited, and recorded. */
export class Ai {
  readonly keys: ProviderKeys;
  private readonly database: Database;
  private readonly spending: Spending;
  private openrouter?: { until: number; models: Promise<LanguageModelInfo[]> };

  constructor(database: Database, config: Config, spending: Spending) {
    this.database = database;
    this.keys = new ProviderKeys(database, config);
    this.spending = spending;
  }

  /** A model from our own list. For models from OpenRouter or a user's own service: `describe`. */
  info(modelId: string): LanguageModelInfo {
    return LANGUAGE_MODELS.find((m) => m.id === modelId) ?? unknownModel(modelId);
  }

  async describe(ownerId: string, modelId: string): Promise<LanguageModelInfo> {
    const known = LANGUAGE_MODELS.find((m) => m.id === modelId);
    if (known) return known;
    const { provider } = split(modelId);
    const more = provider === "openrouter" ? await this.openrouterModels() : [];
    const own = provider === "custom" ? customModels(await this.keys.find(ownerId, "custom")) : [];
    const found = [...more, ...own].find((m) => m.id === modelId) ?? unknownModel(modelId);
    if (found.usesTools === false) {
      const message = `${found.label} cannot use tools, so it cannot edit videos. Pick another model.`;
      throw new AppError(422, "no_tools", message);
    }
    return found;
  }

  /** Every language model, and whether this person can use it now. */
  async models(ownerId: string): Promise<(LanguageModelInfo & { available: boolean })[]> {
    const providers = await this.keys.list(ownerId);
    const available = new Set<ProviderId>(
      providers.filter((p) => p.saved || p.shared).map((p) => p.id),
    );
    // Their list is long and theirs to change, so it is only fetched for people who use it.
    const all = available.has("openrouter") ? await this.openrouterModels().catch(() => []) : [];
    const more = all.filter((m) => m.usesTools !== false);
    // A key that cannot be read any more is reported when it is used, and must not hide the rest.
    const own = await this.keys.find(ownerId, "custom").then(customModels, () => []);
    return [...LANGUAGE_MODELS, ...own, ...more].map((model) => ({
      ...model,
      available: available.has(split(model.id).provider),
    }));
  }

  /** The key to use for a provider: the user's own if they saved one, else this server's. */
  async keyFor(ownerId: string, provider: ProviderId): Promise<FoundKey> {
    const found = await this.keys.find(ownerId, provider);
    if (found) return found;
    if (provider === "server") {
      const message = "This server makes no free pictures any more. Choose another model.";
      throw new AppError(422, "not_possible", message);
    }
    const { label } = PROVIDERS[provider];
    throw new AppError(422, "no_key", `Add a key for ${label} in Settings to use this model.`);
  }

  /** The model that `model` would ask first, and whose key pays: a fallback when the chosen one has none. */
  async answering(ownerId: string, modelId: string): Promise<Answering> {
    let problem: unknown;
    for (const id of new Set([modelId, ...(await this.fallbacks(ownerId))])) {
      try {
        const info = await this.describe(ownerId, id);
        return { info, paidBy: (await this.keyFor(ownerId, split(id).provider)).paidBy };
      } catch (error) {
        problem ??= error;
        if (!canFallBack(error)) break;
      }
    }
    throw problem;
  }

  async hasKey(ownerId: string, provider: ProviderId): Promise<boolean> {
    return this.keys.has(ownerId, provider);
  }

  /** The keys this server shares with everybody, and how much of each one's limit is used. */
  serverKeys() {
    return Promise.all(
      PROVIDER_IDS.filter((provider) => this.keys.shared(provider)).map(async (provider) => ({
        provider,
        ...(await this.spending.allowance(provider)),
      })),
    );
  }

  async fallbacks(ownerId: string): Promise<string[]> {
    const [row] = await this.database.db
      .select()
      .from(aiSettings)
      .where(eq(aiSettings.ownerId, ownerId));
    return row?.fallbacks ?? [];
  }

  /** Models to try, in this order, when the chosen one cannot answer. */
  async setFallbacks(asker: Asker, fallbacks: string[]) {
    const ownerId = asker.userId;
    await Promise.all(fallbacks.map((id) => this.describe(ownerId, id)));
    await this.database.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      await tx
        .insert(aiSettings)
        .values({ ownerId, fallbacks })
        .onConflictDoUpdate({ target: aiSettings.ownerId, set: { fallbacks } });
    });
  }

  /**
   * A model for the AI SDK's `generateText` and `streamText`. If it cannot answer, the user's
   * fallback models are tried, but never once it has started to answer. `fallbacks` names
   * other models to try instead, for an answer that nobody else may give.
   */
  async model(context: SpendContext, modelId: string, options: { fallbacks?: string[] } = {}) {
    const chosen = options.fallbacks ?? (await this.fallbacks(context.ownerId));
    const others = chosen.filter((id) => id !== modelId);
    const queue = [modelId, ...others];
    const next = async (): Promise<Connected> => {
      for (let problem: unknown; ; ) {
        const id = queue.shift();
        if (!id) throw problem;
        try {
          return await this.single(context, id);
        } catch (error) {
          problem ??= error;
          if (!queue.length || !canFallBack(error)) throw problem;
        }
      }
    };
    const first = await next();
    if (!queue.length) return first.model;
    const attempt = async <T>(call: (model: LanguageModel) => PromiseLike<T>): Promise<T> => {
      const left = [...queue];
      let now: Connected | undefined = first;
      let problem: unknown;
      let ownKeysOnly = false;
      while (now) {
        try {
          return await call(now.model);
        } catch (error) {
          if (!canFallBack(error)) throw error;
          problem ??= error;
          // Their own key was refused. They must hear that, and not go on with ours unknowingly.
          ownKeysOnly ||= (error as AppError).code === "bad_key" && now.paidBy === "user";
          now = undefined;
          while (left.length && !now) {
            const other = await this.single(context, left.shift()!).catch(() => undefined);
            if (!ownKeysOnly || other?.paidBy === "user") now = other;
          }
        }
      }
      throw problem;
    };
    return wrapLanguageModel({
      model: first.model,
      middleware: {
        specificationVersion: "v4",
        wrapGenerate: ({ params }) => attempt((model) => model.doGenerate(params)),
        wrapStream: ({ params }) => attempt((model) => model.doStream(params)),
      },
    });
  }

  private async single(context: SpendContext, modelId: string): Promise<Connected> {
    const info = await this.describe(context.ownerId, modelId);
    const { provider, name } = split(modelId);
    const found = await this.keyFor(context.ownerId, provider);
    const reserve = async (params: CallOptions) => {
      const now = await this.keyFor(context.ownerId, provider);
      if (now.key !== found.key || now.baseUrl !== found.baseUrl) {
        throw new AppError(409, "key_changed", "The key for this model changed. Try again.");
      }
      if (estimateTokens(params) > info.contextTokens) {
        const message = `This is too long for ${info.label}. Make it shorter, or choose another model.`;
        throw new AppError(422, "too_long", message);
      }
      return this.spending.reserve(context, {
        provider,
        model: name,
        paidBy: found.paidBy,
        maxUsd: tokenCost(info, {
          input: 0,
          cacheRead: 0,
          // The dearest way the prompt can be charged.
          cacheWrite: estimateTokens(params),
          output: longestAnswer(params),
        }),
      });
    };
    const model = wrapLanguageModel({
      model: this.connect(provider, name, found),
      middleware: metered(info, provider, found.key, reserve, fitted(info, provider, name)),
    });
    return { model, paidBy: found.paidBy };
  }

  /** Addresses are written out, or a variable such as OPENAI_BASE_URL could send keys elsewhere. */
  private connect(provider: ProviderId, name: string, { key, baseUrl }: FoundKey) {
    switch (provider) {
      case "anthropic":
        return createAnthropic({ apiKey: key, baseURL: "https://api.anthropic.com/v1" })(name);
      case "openai":
        return createOpenAI({ apiKey: key, baseURL: "https://api.openai.com/v1" })(name);
      case "google":
        return createGoogleGenerativeAI({ apiKey: key })(name);
      case "openrouter":
        return ROUTED_CLAUDE.test(name)
          ? routedClaude(name, key)
          : openAiLike({
              ...{ name: provider, baseURL: OPENROUTER, apiKey: key },
              // Other makers keep what repeats by themselves. Claude does so only when it is asked.
              transformRequestBody: (body) =>
                name.includes("anthropic/")
                  ? { ...body, cache_control: { type: "ephemeral" } }
                  : body,
            })(name);
      case "custom":
        return openAiLike({
          name: provider,
          baseURL: baseUrl!,
          apiKey: key,
          fetch: this.keys.customFetch,
        })(name);
      default:
        return unknownModel(`${provider}/${name}`);
    }
  }

  /** OpenRouter's own list, with its prices. Kept for an hour. */
  /** Kept for an hour. While it does not answer, it is asked once a minute, so nobody else waits. */
  private openrouterModels(): Promise<LanguageModelInfo[]> {
    if (this.openrouter && Date.now() < this.openrouter.until) return this.openrouter.models;
    const before = this.openrouter?.models;
    const models: Promise<LanguageModelInfo[]> = this.askOpenrouter().catch((error) => {
      kept.until = Date.now() + 60_000;
      // An old list is better than none: a model someone chose must not be gone for a minute.
      if (before) return before;
      throw error;
    });
    const kept = { until: Date.now() + 3600_000, models };
    this.openrouter = kept;
    return models;
  }

  private async askOpenrouter(): Promise<LanguageModelInfo[]> {
    const response = await callProvider("openrouter", `${OPENROUTER}/models`, {
      timeoutMs: 5000,
    });
    // Already 1 MB in December 2026.
    const { data } = (await cutShort(response, 10e6).json()) as { data: OpenRouterModel[] };
    return data
      .filter((m) => Number(m.pricing.prompt) >= 0)
      .map((m): LanguageModelInfo => {
        return {
          id: `openrouter/${m.id}`,
          label: m.name,
          tier: "balanced",
          contextTokens: m.context_length,
          usesTools: !!m.supported_parameters?.includes("tools"),
          sees: m.architecture?.input_modalities?.includes("image"),
          maxOutput: m.top_provider?.max_completion_tokens ?? undefined,
          ...openrouterPrice(m.pricing),
        };
      });
  }
}

interface OpenRouterModel {
  id: string;
  name: string;
  context_length: number;
  supported_parameters?: string[];
  architecture?: { input_modalities?: string[] };
  top_provider?: { max_completion_tokens?: number | null };
  pricing: OpenRouterPrice & { overrides?: OpenRouterPrice[] };
}
/** Dollars for one token, as text. */
interface OpenRouterPrice {
  prompt: string;
  completion: string;
  input_cache_read?: string;
  input_cache_write?: string;
  /** In an override: for prompts of at least this length. Without it, for some hours of the day. */
  min_prompt_tokens?: number;
}

export function openrouterPrice({ overrides = [], ...usual }: OpenRouterModel["pricing"]) {
  const perMillion = (price: OpenRouterPrice): TokenPrice => ({
    input: Number(price.prompt) * 1e6,
    cacheRead: Number(price.input_cache_read ?? price.prompt) * 1e6,
    // Some list only what storing costs, on top of the prompt. A prompt never costs less than its price.
    cacheWrite: Math.max(Number(price.prompt), Number(price.input_cache_write ?? 0)) * 1e6,
    output: Number(price.completion) * 1e6,
  });
  const dearest = (a: TokenPrice, b: TokenPrice): TokenPrice => ({
    input: Math.max(a.input, b.input),
    cacheRead: Math.max(a.cacheRead, b.cacheRead),
    cacheWrite: Math.max(a.cacheWrite, b.cacheWrite),
    output: Math.max(a.output, b.output),
  });
  const byHour = overrides.filter((o) => !o.min_prompt_tokens).map(perMillion);
  const byLength = overrides.filter((o) => o.min_prompt_tokens);
  return {
    // shortcut: the dearest hour counts all day. Read the hours when somebody misses the discount.
    price: byHour.reduce(dearest, perMillion(usual)),
    longPrice: byLength
      .map((o) => ({ from: o.min_prompt_tokens!, price: perMillion(o) }))
      .sort((a, b) => a.from - b.from),
  };
}

const openAiLike = (settings: Parameters<typeof createOpenAICompatible>[0]) =>
  createOpenAICompatible({ includeUsage: true, supportsStructuredOutputs: true, ...settings });

/**
 * OpenRouter takes requests for Claude as Anthropic does. So the model gets its pictures, its cache
 * marks, and its own thinking back, all as with a key of Anthropic.
 */
function routedClaude(name: string, key: string) {
  const ask: typeof fetch = (url, init) => {
    // The SDK knows what a model can do by the name that Anthropic gives it.
    const body = { ...JSON.parse(String(init?.body)), model: name };
    return fetch(url, { ...init, body: JSON.stringify(body) });
  };
  const known = ROUTED_CLAUDE.exec(name)![1]!.replaceAll(".", "-");
  return createAnthropic({ authToken: key, baseURL: OPENROUTER, fetch: ask })(known);
}

/** With its thinking, which the SDK adds to the length that was asked for. */
function longestAnswer({ maxOutputTokens = DEFAULT_MAX_OUTPUT, providerOptions }: CallOptions) {
  const thinking = providerOptions?.anthropic?.thinking as { budgetTokens?: number } | undefined;
  return maxOutputTokens + (thinking?.budgetTokens ?? 0);
}

/** The least that a provider takes. */
const LEAST_THINKING = 1024;
/** For older Claude models: thinks in half of the answer, so that all of it is in what is set aside. */
function thinkingInside(params: CallOptions, most: number) {
  const { reasoning = "provider-default" } = params;
  if (["none", "provider-default"].includes(reasoning)) return { maxOutputTokens: most };
  const budgetTokens = Math.floor(most / 2);
  return budgetTokens < LEAST_THINKING
    ? { maxOutputTokens: most, thinking: { type: "disabled" } }
    : { maxOutputTokens: most - budgetTokens, thinking: { type: "enabled", budgetTokens } };
}

/** Changes a call into what this model can take. */
function fitted({ sees, maxOutput }: LanguageModelInfo, provider: ProviderId, name: string) {
  const isRouted = provider === "openrouter" && ROUTED_CLAUDE.test(name);
  const isLikeOpenAi = !isRouted && (provider === "openrouter" || provider === "custom");
  return (params: CallOptions): CallOptions => {
    const most = Math.min(
      params.maxOutputTokens ?? DEFAULT_MAX_OUTPUT,
      maxOutput ?? Number.POSITIVE_INFINITY,
    );
    const { maxOutputTokens, ...thinking } =
      isRouted && !THINKS_FREELY.test(name)
        ? thinkingInside(params, most)
        : { maxOutputTokens: most };
    return {
      ...params,
      maxOutputTokens,
      ...(isLikeOpenAi && { prompt: picturesAfterTools(params.prompt, sees) }),
      // OpenRouter does not list this setting of tools.
      ...(isRouted && {
        providerOptions: {
          ...params.providerOptions,
          anthropic: { ...params.providerOptions?.anthropic, ...thinking, toolStreaming: false },
        },
      }),
    };
  };
}

/**
 * In the common chat format the answer of a tool is text only, and a picture in it would be sent as
 * hundreds of thousands of letters. So its pictures follow in a message of their own.
 */
export function picturesAfterTools(prompt: CallOptions["prompt"], sees = true) {
  return prompt.flatMap((message): CallOptions["prompt"] => {
    if (message.role !== "tool") return [message];
    const pictures: Extract<CallOptions["prompt"][number], { role: "user" }>["content"] = [];
    const content = message.content.map((part) => {
      if (part.type !== "tool-result" || part.output.type !== "content") return part;
      const [first, ...rest] = part.output.value;
      const text = first?.type === "text" ? first.text : "";
      const shown = rest.filter((one) => one.type === "text" || one.type === "file");
      if (sees) pictures.push({ type: "text", text: `Pictures of ${part.toolName}` }, ...shown);
      const where = sees ? "The pictures are in the next message." : "You cannot see its pictures.";
      return { ...part, output: { type: "text" as const, value: `${text}\n${where}` } };
    });
    const answer = { ...message, content };
    return pictures.length ? [answer, { role: "user", content: pictures }] : [answer];
  });
}

const customPrice = (input = 0, output = 0): TokenPrice => ({
  input,
  cacheRead: input,
  cacheWrite: input,
  output,
});

function customModels(found: FoundKey | null): LanguageModelInfo[] {
  return (found?.models ?? []).map(({ name, contextTokens = 32_000, inputUsd, outputUsd }) => ({
    id: `custom/${name}`,
    label: name,
    tier: "balanced",
    contextTokens,
    price: customPrice(inputUsd, outputUsd),
    priceUnknown: inputUsd === undefined || outputUsd === undefined,
  }));
}

/** Model names can contain slashes; provider names cannot. */
function split(modelId: string): { provider: ProviderId; name: string } {
  const slash = modelId.indexOf("/");
  const provider = modelId.slice(0, slash);
  if (!Object.hasOwn(PROVIDERS, provider)) return unknownModel(modelId);
  return { provider: provider as ProviderId, name: modelId.slice(slash + 1) };
}

function unknownModel(modelId: string): never {
  throw new AppError(422, "unknown_model", `There is no model called ${modelId}.`);
}

const canFallBack = (error: unknown) =>
  error instanceof AppError && WORTH_ANOTHER_MODEL.includes(error.code);

/** Turns the AI SDK's error into one a person can act on. Leaves a stopped call alone. */
function explain(provider: ProviderId, key: string, error: unknown): unknown {
  if (!APICallError.isInstance(error)) {
    // An answer that made no sense may be charged, and the SDK's error repeats all of it.
    const unreadable = UNREADABLE.some((kind) => kind.isInstance(error));
    return unreadable ? providerError(provider, 200, "", key) : error;
  }
  if (error.cause instanceof AppError) return error.cause;
  if (!error.statusCode) return noAnswer(provider, error.cause);
  return providerError(provider, error.statusCode, error.responseBody ?? "", key);
}

/** An error in the middle of an answer. It can be anything the provider sent, even the key. */
function explainPart(provider: ProviderId, key: string, error: unknown): unknown {
  const known = explain(provider, key, error);
  if (known instanceof AppError || (known as Error | null)?.name === "AbortError") return known;
  const said = known instanceof Error ? known.message : JSON.stringify(known ?? "");
  return providerError(provider, 500, said, key);
}

/** Repeats a call while the provider says it is busy. */
async function patiently<T>(
  provider: ProviderId,
  key: string,
  { abortSignal }: CallOptions,
  call: () => PromiseLike<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const problem = explain(provider, key, error);
      const busy = APICallError.isInstance(error) && (problem as AppError).code !== "no_credit";
      const wait = busy
        ? waitBeforeRetry(error.statusCode ?? 0, new Headers(error.responseHeaders), attempt)
        : null;
      if (wait === null) throw problem;
      await sleep(wait, undefined, { signal: abortSignal }).catch(() => {
        throw problem;
      });
    }
  }
}

const NEVER_CONNECTED = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)$/;

/**
 * False when the provider refused the call or never got it. A gateway that stopped waiting (504)
 * did not refuse: the provider behind it may have done the work.
 */
export function mayBeCharged(error: unknown): boolean {
  if (error instanceof AppError) return !wasFree(error);
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (APICallError.isInstance(e) && (e.statusCode ?? 0) >= 300) return e.statusCode === 504;
    if ("code" in e && NEVER_CONNECTED.test(String(e.code))) return false;
  }
  return true;
}

function metered(
  info: LanguageModelInfo,
  provider: ProviderId,
  key: string,
  reserve: (params: CallOptions) => Promise<Reservation>,
  fit: (params: CallOptions) => CallOptions,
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
    reservation
      .settle(tokenCost(info, tokens), { ...tokens, ...(info.priceUnknown && { unpriced: 1 }) })
      .catch(() => {});
  return {
    specificationVersion: "v4",
    transformParams: async ({ params }) => fit(params),
    wrapGenerate: async ({ doGenerate, params }) => {
      const call = () => patiently(provider, key, params, doGenerate);
      const { reservation, result } = await send(params, call);
      // Somebody's own service may not say what it used. That does not make the call free.
      if (result.usage.outputTokens.total === undefined)
        await reservation.writeOff().catch(() => {});
      else await settle(reservation, readUsage(result.usage));
      return result;
    },
    wrapStream: async ({ doStream, params }) => {
      const call = () => patiently(provider, key, params, doStream);
      const { reservation, result } = await send(params, call);
      let usage: Usage | undefined;
      let input: Omit<Tokens, "output"> | undefined;
      const finish = async () => {
        if (usage?.outputTokens.total !== undefined) return settle(reservation, readUsage(usage));
        // Cut off or stopped. What it wrote is not known, because thinking can be hidden.
        const output = longestAnswer(params);
        await reservation.writeOff(input && tokenCost(info, { ...input, output })).catch(() => {});
      };
      const meter: Transformer<StreamPart, StreamPart> & { cancel: () => Promise<void> } = {
        transform(part, controller) {
          if (part.type === "finish") usage = part.usage;
          input ??= readFirstUsage(part);
          controller.enqueue(
            part.type === "error"
              ? { ...part, error: explainPart(provider, key, part.error) }
              : part,
          );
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
  const prompt = {
    input: usage.input_tokens,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  };
  // Somebody in between may begin with zeros, and tell the truth only at the end.
  return prompt.input + prompt.cacheRead + prompt.cacheWrite ? prompt : undefined;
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
