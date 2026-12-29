/** Dollars per million tokens. */
export interface TokenPrice {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}
export interface LanguageModelInfo {
  /** `provider/model`, as used everywhere in the app. */
  id: string;
  label: string;
  /** `strong` plans and judges. `fast` does small, well-described tasks. */
  tier: "strong" | "balanced" | "fast";
  /** The most it is given at once. A longer prompt is refused. */
  contextTokens: number;
  price: TokenPrice;
  /** A service of their own whose price they did not give, so its calls count as free. */
  priceUnknown?: boolean;
  /** The whole call costs this once the prompt has `from` tokens. Shortest first. */
  longPrice?: { from: number; price: TokenPrice }[];
  /** False when it takes no pictures. Not given: it does, or nobody knows. */
  sees?: boolean;
  /** False when it cannot use tools, so it is no use here. */
  usesTools?: boolean;
  /** The longest answer it can give, where that is known. */
  maxOutput?: number;
}

/** What a film leaves in the conversation at its end, with room for the next answer. */
const FILM_NEEDS = 120_000;
/** One of its steps, on average. Counted in docs/benchmarks/film-on-a-key.md. */
const FILM_STEP = { input: 0, cacheRead: 58_000, cacheWrite: 3100, output: 950 };
const FILM_STEPS = 30;

/** Why it cannot make a 3D film, in one sentence for people. Null when it can. */
export function whyNoFilm({ label, sees, contextTokens }: LanguageModelInfo): string | null {
  if (sees === false) return `${label} cannot see pictures, so it cannot make 3D films.`;
  if (contextTokens < FILM_NEEDS)
    return `${label} cannot keep a whole 3D film in mind, so it cannot make one.`;
  return null;
}

/** What a 3D film of 40 seconds usually costs in words. */
export const filmCost = (model: LanguageModelInfo) => FILM_STEPS * tokenCost(model, FILM_STEP);
/** Set aside for the last step of a film, as if nothing of it came from the cache. */
const LAST_STEP = { input: 0, cacheRead: 0, cacheWrite: 95_000, output: 12_500 };

/** The limit that a film needs, with a tenth to spare, in steps of half a dollar. */
export const filmLimit = (model: LanguageModelInfo) => limitFor(model, filmCost(model));
const limitFor = (model: LanguageModelInfo, usd: number) =>
  Math.ceil((usd + tokenCost(model, LAST_STEP)) * 1.1 * 2) / 2;

/** To finish one that stopped at its limit. Nobody knows how much is left, so half of it. */
export function filmRest(model: LanguageModelInfo) {
  const usd = filmCost(model) / 2;
  return { usd, mostUsd: limitFor(model, usd) };
}

/** Set aside for the first step of an answer that goes on with a film. */
export const filmStep = (model: LanguageModelInfo) =>
  tokenCost(model, { input: 0, cacheRead: 0, cacheWrite: 40_000, output: 8000 });

// Prices checked 2026-12-27, those of Anthropic 2026-12-28.
export const LANGUAGE_MODELS: LanguageModelInfo[] = [
  {
    id: "anthropic/claude-opus-5-6",
    label: "Claude Opus 5.6",
    tier: "strong",
    contextTokens: 1_000_000,
    price: { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
  },
  {
    id: "anthropic/claude-sonnet-5-6",
    label: "Claude Sonnet 5.6",
    tier: "balanced",
    contextTokens: 1_000_000,
    price: { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
  },
  {
    id: "anthropic/claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    tier: "fast",
    // Prompts from 100,000 tokens cost five times as much. The last steps of a film can need that.
    contextTokens: 200_000,
    price: { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
    longPrice: [
      { from: 100_000, price: { input: 0.5, cacheRead: 0.05, cacheWrite: 0.625, output: 2.5 } },
    ],
  },
  {
    id: "openai/gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    tier: "strong",
    // Longer prompts cost twice as much, so we stay below that point.
    contextTokens: 272_000,
    price: { input: 8, cacheRead: 0.4, cacheWrite: 10, output: 40 },
    longPrice: [
      { from: 272_000, price: { input: 16, cacheRead: 0.8, cacheWrite: 20, output: 60 } },
    ],
  },
  {
    id: "openai/gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    tier: "balanced",
    contextTokens: 272_000,
    price: { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
    longPrice: [{ from: 272_000, price: { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 15 } }],
  },
  {
    id: "openai/gpt-6-luna",
    label: "GPT-6 Luna",
    tier: "fast",
    contextTokens: 272_000,
    price: { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
    longPrice: [
      { from: 272_000, price: { input: 0.2, cacheRead: 0.02, cacheWrite: 0.25, output: 0.75 } },
    ],
  },
  {
    id: "google/gemini-4-carbon",
    label: "Gemini 4 Carbon",
    tier: "strong",
    contextTokens: 1_000_000,
    price: { input: 4, cacheRead: 0.2, cacheWrite: 4, output: 20 },
  },
  {
    id: "google/gemini-helium",
    label: "Gemini Helium",
    tier: "balanced",
    contextTokens: 1_000_000,
    price: { input: 1.5, cacheRead: 0.075, cacheWrite: 1.5, output: 7.5 },
  },
  {
    id: "google/gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    tier: "fast",
    // The price from 2027-01-01. It is half of this until then.
    contextTokens: 1_000_000,
    price: { input: 1.5, cacheRead: 0.15, cacheWrite: 1.5, output: 7.5 },
  },
];

export interface Tokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export function tokenCost(model: LanguageModelInfo, tokens: Tokens): number {
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const price = model.longPrice?.findLast(({ from }) => prompt >= from)?.price ?? model.price;
  return (
    (tokens.input * price.input +
      tokens.cacheRead * price.cacheRead +
      tokens.cacheWrite * price.cacheWrite +
      tokens.output * price.output) /
    1e6
  );
}
