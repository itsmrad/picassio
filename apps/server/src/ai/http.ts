import { setTimeout as sleep } from "node:timers/promises";
import { AppError } from "../errors.ts";
import { PROVIDERS, type ProviderId } from "./providers.ts";
import type { Reservation } from "./spending.ts";

type Reason =
  "bad_key" | "no_credit" | "plan" | "rate_limit" | "refused" | "invalid" | "unavailable";

/** A provider said no, or did not answer. */
export class ProviderError extends AppError {
  readonly reason: Reason;
  /** True when the call was cut off, so the provider may have done the work and charged for it. */
  readonly maybeCharged: boolean;
  constructor(reason: Reason, message: string, maybeCharged = false) {
    super(STATUS[reason], reason, message);
    this.name = "ProviderError";
    this.reason = reason;
    this.maybeCharged = maybeCharged;
  }
}

// Not 401: the browser would take that as being signed out.
const STATUS: Record<Reason, AppError["status"]> = {
  bad_key: 422,
  no_credit: 402,
  plan: 422,
  rate_limit: 429,
  refused: 422,
  invalid: 422,
  unavailable: 502,
};
const NO_CREDIT =
  /insufficient.{0,3}(quota|credit|fund|balance)|quota_exceeded|credit.balance|exhausted balance|spend_limit|spend_budget|no credits|payment_required/i;
const PLAN = /paid_plan|missing_permission|limited_access|feature_not_available|subscription/i;
const REFUSED =
  /content_policy|content.filter|moderation|safety|nsfw|prohibited|terms.of.(use|service)/i;
const BAD_KEY = /invalid_api_key|API_KEY_INVALID|authentication|authorization_error/i;

/**
 * Turns a provider's own error into one a person can act on. Some providers repeat the key in
 * their error, so it is taken out first.
 */
export function providerError(
  provider: ProviderId,
  status: number,
  answer: string,
  key: string,
): ProviderError {
  const body = key.length < 8 ? answer : answer.replaceAll(key, "[key]");
  const { label } = PROVIDERS[provider];
  if (status === 402 || NO_CREDIT.test(body)) {
    return PLAN.test(body)
      ? planError(label)
      : new ProviderError(
          "no_credit",
          `Your ${label} balance is empty. Add credit at ${label}, then try again.`,
        );
  }
  // Some answer 403 to refused content. That is not a problem with the key.
  if (status === 403 && REFUSED.test(body)) return refusal(label);
  if (status === 401 || status === 403 || BAD_KEY.test(body)) {
    if (PLAN.test(body)) return planError(label);
    return new ProviderError("bad_key", `${label} did not accept the key. Check it in Settings.`);
  }
  if (status === 429) {
    return new ProviderError("rate_limit", `${label} is busy. Try again in a minute.`);
  }
  if (REFUSED.test(body)) return refusal(label);
  if (status >= 400 && status < 500) {
    return new ProviderError("invalid", `${label} could not use this request. ${detail(body)}`);
  }
  const message = `${label} has a problem right now. Try again later.`;
  // 504: something in between stopped waiting, but the provider may go on with the work.
  return new ProviderError("unavailable", message, status === 504);
}

/** True when a failed call cannot have been charged. An unknown error may have been. */
export const wasFree = (error: unknown) =>
  error instanceof AppError && !(error instanceof ProviderError && error.maybeCharged);

/**
 * Books a call whose answer never came at its full price, so that no limit is passed unseen.
 * shortcut: marked in the units, until `Reservation` can say "unknown" itself (runs change).
 */
export const countUnknown = (
  reservation: Reservation,
  costUsd: number,
  units: Record<string, number>,
) => reservation.settle(costUsd, { ...units, unknown: 1 });

const refusal = (label: string) =>
  new ProviderError("refused", `${label} refused this content. Change the prompt.`);
const planError = (label: string) =>
  new ProviderError("plan", `Your ${label} plan or key does not include this.`);

/** The sentence inside an error body. Providers put it in different places. */
function detail(body: string): string {
  const find = (value: unknown): string | undefined => {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return find(value[0]);
    if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      return find(o.message ?? o.msg ?? o.detail ?? o.error);
    }
  };
  try {
    return (find(JSON.parse(body)) ?? "").slice(0, 300);
  } catch {
    return "";
  }
}

const NEVER_SENT = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/;
const LONGEST_WAIT_MS = 30_000;

/**
 * Calls a provider. Waits and repeats when it says it is busy, which means it did not take the
 * request. Never repeats a request it may have taken, because that could be paid for twice.
 */
export async function callProvider(
  provider: ProviderId,
  url: string,
  init: RequestInit & { timeoutMs?: number },
): Promise<Response> {
  const { timeoutMs = 60_000, signal, ...rest } = init;
  for (let attempt = 1; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, {
        ...rest,
        // The key must not travel to wherever a redirect points.
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      signal?.throwIfAborted();
      const cause = (error as { cause?: { code?: string } }).cause?.code ?? "";
      const { label } = PROVIDERS[provider];
      throw new ProviderError(
        "unavailable",
        `${label} did not answer. Try again.`,
        !NEVER_SENT.test(cause),
      );
    }
    if (response.ok) return response;
    const error = providerError(
      provider,
      response.status,
      await response.text(),
      keyIn(new Headers(rest.headers)),
    );
    // Only 429 says for certain that a request was not taken. Asking for news is always safe.
    const busy =
      error.reason === "rate_limit" ||
      (response.status === 503 && (rest.method ?? "GET") === "GET");
    const wait = retryAfter(response) ?? 1000 * 2 ** attempt;
    if (!busy || attempt >= 4 || wait > LONGEST_WAIT_MS) throw error;
    // Stopped while waiting: this error says that nothing was taken, and so nothing charged.
    await sleep(wait, undefined, { signal: signal ?? undefined }).catch(() => {
      throw error;
    });
  }
}

/** Every provider takes its key in a header with one of these names. */
const keyIn = (headers: Headers) =>
  [...headers]
    .find(([name]) => /key|authorization/.test(name))?.[1]
    .split(" ")
    .at(-1) ?? "";

function retryAfter({ headers }: Response): number | undefined {
  const ms = Number(headers.get("retry-after-ms"));
  if (ms) return ms;
  const value = headers.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isNaN(seconds)
    ? Math.max(0, Date.parse(value) - Date.now()) || undefined
    : seconds * 1000;
}
