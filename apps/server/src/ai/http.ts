import { setTimeout as sleep } from "node:timers/promises";
import { AppError } from "../errors.ts";
import { PROVIDERS, type ProviderId } from "./providers.ts";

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

/** Turns a provider's own error into one a person can act on. */
export function providerError(provider: ProviderId, status: number, body: string): ProviderError {
  const { label } = PROVIDERS[provider];
  if (status === 402 || NO_CREDIT.test(body)) {
    return PLAN.test(body)
      ? planError(label)
      : new ProviderError(
          "no_credit",
          `Your ${label} balance is empty. Add credit at ${label}, then try again.`,
        );
  }
  if (status === 401 || status === 403 || BAD_KEY.test(body)) {
    if (PLAN.test(body)) return planError(label);
    return new ProviderError("bad_key", `${label} did not accept the key. Check it in Settings.`);
  }
  if (status === 429) {
    return new ProviderError("rate_limit", `${label} is busy. Try again in a minute.`);
  }
  if (REFUSED.test(body)) {
    return new ProviderError("refused", `${label} refused this content. Change the prompt.`);
  }
  if (status >= 400 && status < 500) {
    return new ProviderError("invalid", `${label} could not use this request. ${detail(body)}`);
  }
  const message = `${label} has a problem right now. Try again later.`;
  // 504: something in between stopped waiting, but the provider may go on with the work.
  return new ProviderError("unavailable", message, status === 504);
}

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
const MOST_TRIES = 4;

/**
 * How long to wait before asking again, or null to give up. A provider that says it is busy did
 * not take the request, so asking again cannot be paid for twice.
 */
export function waitBeforeRetry(status: number, headers: Headers, attempt: number): number | null {
  if (![429, 503, 529].includes(status) || attempt >= MOST_TRIES) return null;
  const wait = retryAfter(headers) ?? 1000 * 2 ** attempt;
  return wait <= LONGEST_WAIT_MS ? wait : null;
}

/** Calls a provider, and waits when it is busy. Never repeats a request it may have taken. */
export async function callProvider(
  provider: ProviderId,
  url: string,
  init: RequestInit & { timeoutMs?: number; fetch?: typeof fetch },
): Promise<Response> {
  const { timeoutMs = 60_000, signal, fetch: send = fetch, ...rest } = init;
  for (let attempt = 1; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await send(url, {
        ...rest,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof AppError) throw error;
      const cause = (error as { cause?: { code?: string } }).cause?.code ?? "";
      const { label } = PROVIDERS[provider];
      throw new ProviderError(
        "unavailable",
        `${label} did not answer. Try again.`,
        !NEVER_SENT.test(cause),
      );
    }
    if (response.ok) return response;
    const error = providerError(provider, response.status, await response.text());
    const wait =
      error.reason === "no_credit"
        ? null
        : waitBeforeRetry(response.status, response.headers, attempt);
    if (wait === null) throw error;
    // Stopped while waiting: this error says that nothing was taken, and so nothing charged.
    await sleep(wait, undefined, { signal: signal ?? undefined }).catch(() => {
      throw error;
    });
  }
}

function retryAfter(headers: Headers): number | undefined {
  const ms = Number(headers.get("retry-after-ms"));
  if (ms) return ms;
  const value = headers.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isNaN(seconds)
    ? Math.max(0, Date.parse(value) - Date.now()) || undefined
    : seconds * 1000;
}
