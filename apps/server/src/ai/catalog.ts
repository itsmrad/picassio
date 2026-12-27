/** Dollars per million tokens. */
interface TokenPrice {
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
  contextTokens: number;
  price: TokenPrice;
}

// Prices checked 2026-12-27, see docs/research/providers.md.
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
    // Longer prompts cost more, so we stay below that point.
    contextTokens: 100_000,
    price: { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
  },
];

export interface Tokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export const tokenCost = ({ price }: LanguageModelInfo, tokens: Tokens) =>
  (tokens.input * price.input +
    tokens.cacheRead * price.cacheRead +
    tokens.cacheWrite * price.cacheWrite +
    tokens.output * price.output) /
  1e6;
