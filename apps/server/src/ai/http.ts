import { setTimeout as sleep } from "node:timers/promises";
import { Agent, Dispatcher1Wrapper } from "undici";
import { AppError } from "../errors.ts";
import { PROVIDERS, type ProviderId } from "./providers.ts";

type Reason =
  "bad_key" | "no_credit" | "plan" | "rate_limit" | "refused" | "invalid" | "unavailable";

/** A provider said no, or did not answer. */
export class ProviderError extends AppError {
  readonly reason: Reason;
  /** True when the call was cut off, so the provider may have done the work and charged for it. */
  readonly maybeCharged: boolean;
  /** What the provider answered with, if it did. */
  readonly answered: number | undefined;
  /** What it cost all the same, when the provider says so. */
  readonly costUsd: number | undefined;
  constructor(
    reason: Reason,
    message: string,
    maybeCharged = false,
    answered?: number,
    costUsd?: number,
  ) {
    super(STATUS[reason], reason, message);
    this.name = "ProviderError";
    this.reason = reason;
    this.maybeCharged = maybeCharged;
    this.answered = answered;
    this.costUsd = costUsd;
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
const PLAN =
  /paid_plan|missing_permission|limited_access|feature_not_available|subscription|must be verified/i;
/** In a code, such as "PROHIBITED_CONTENT", one word is enough. In a sentence it could be about anything. */
const REFUSED_CODE =
  /content_policy|content_filter|moderation|safety|nsfw|prohibited|jailbreak|blocklist/i;
const REFUSED =
  /content.(policy|filter|moderation)|moderation (system|filter|policy)|nsfw|safety (system|filter|check|policy|setting|reason)|prohibited (content|use)|violat\w+ .{0,40}(polic|terms|guideline)/i;
const BAD_KEY =
  /invalid_api_key|API_KEY_INVALID|invalid or missing api key|authentication|authorization_error/i;

/** Some providers repeat the key in their error, also written in another way. */
function withoutKey(text: string, key: string): string {
  if (key.length < 8) return text;
  return text
    .replaceAll("\\/", "/")
    .replaceAll(key, "[key]")
    .replaceAll(encodeURIComponent(key), "[key]");
}

/** Turns a provider's own error into one a person can act on, without the key. */
export function providerError(
  provider: ProviderId,
  status: number,
  answer: string,
  key: string,
): ProviderError {
  // It had begun to answer, so it may have done all of the work.
  if (status < 400) {
    const { label } = PROVIDERS[provider];
    return new ProviderError(
      "unavailable",
      `${label} stopped in the middle. Try again.`,
      true,
      status,
    );
  }
  const said = errorTexts(answer, key);
  const body = said.join("\n");
  const refused = said.some((text) => (/\s/.test(text) ? REFUSED : REFUSED_CODE).test(text));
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
  if (status === 403 && refused) return refusal(label);
  if (status === 401 || status === 403 || BAD_KEY.test(body)) {
    if (PLAN.test(body)) return planError(label);
    return new ProviderError("bad_key", `${label} did not accept the key. Check it in Settings.`);
  }
  if (status === 429) {
    return new ProviderError("rate_limit", `${label} is busy. Try again in a minute.`);
  }
  if (refused) return refusal(label, status);
  if (status >= 400 && status < 500) {
    const why = said.find((text) => /\s/.test(text)) ?? "";
    const message = `${label} could not use this request. ${why.slice(0, 300)}`;
    return new ProviderError("invalid", message, false, status);
  }
  const message = `${label} has a problem right now. Try again later.`;
  // Something in between may have answered, while the provider goes on with the work.
  return new ProviderError("unavailable", message, [502, 503, 504].includes(status), status);
}

/** True when a failed call cannot have been charged. An unknown error may have been. */
export const wasFree = (error: unknown) =>
  error instanceof AppError && !(error instanceof ProviderError && error.maybeCharged);

const refusal = (label: string, status?: number) =>
  new ProviderError("refused", `${label} refused this content. Change the prompt.`, false, status);
const planError = (label: string) =>
  new ProviderError("plan", `Your ${label} plan or key does not include this.`);

const ERROR_FIELDS = [
  "message",
  "msg",
  "detail",
  "error",
  "errors",
  "code",
  "type",
  "error_type",
  "status",
  "reason",
];

/**
 * The codes and sentences inside an error, sentences first. Providers put them in different
 * places. Leaves out everything else, because many send the person's own prompt back.
 */
function errorTexts(answer: string, key: string): string[] {
  const found: string[] = [];
  const look = (value: unknown) => {
    if (typeof value === "string") found.push(withoutKey(value, key));
    else if (Array.isArray(value)) value.forEach(look);
    else if (value && typeof value === "object") {
      for (const field of ERROR_FIELDS) look((value as Record<string, unknown>)[field]);
    }
  };
  try {
    look(JSON.parse(answer));
  } catch {
    // Not a web page from something in between.
    if (!answer.trimStart().startsWith("<")) found.push(withoutKey(answer, key).slice(0, 300));
  }
  return found;
}

const NEVER_SENT = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/;
const LONGEST_TEXT = 1024 * 1024;
/** A limit on tokens a minute, as new accounts have, is over after a minute. */
const LONGEST_WAIT_MS = 60_000;
const MOST_TRIES = 4;

/** The connection failed. Unless it was never made, the provider may have the request. */
export function noAnswer(provider: ProviderId, cause: unknown): ProviderError {
  const code = (cause as { code?: string } | undefined)?.code ?? "";
  const message = `${PROVIDERS[provider].label} did not answer. Try again.`;
  return new ProviderError("unavailable", message, !NEVER_SENT.test(code));
}

/**
 * How long to wait before asking again, or null to give up. Only 429 and 529 say for certain that
 * a request was not taken, so asking again cannot be paid for twice. Asking for news is always safe.
 */
export function waitBeforeRetry(
  status: number,
  headers: Headers,
  attempt: number,
  onlyAsks = false,
): number | null {
  const busy = status === 429 || status === 529 || (onlyAsks && status === 503);
  if (!busy || attempt >= MOST_TRIES) return null;
  const wait = retryAfter(headers) ?? 1000 * 2 ** attempt;
  return wait <= LONGEST_WAIT_MS ? wait : null;
}

/** The same answer, but it ends after so many bytes. A huge one would stop the whole server. */
export function cutShort(response: Response, longest = LONGEST_TEXT): Response {
  let room = longest;
  const body = response.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(chunk.subarray(0, room));
        room -= chunk.length;
        if (room <= 0) controller.terminate();
      },
    }),
  );
  const { status, headers } = response;
  return new Response(body ?? null, { status, headers });
}

/** By itself, `fetch` gives up when an answer has not begun after this long. */
const FETCH_WAITS_MS = 300_000;
/** Leaves it to `timeoutMs` when to give up. Wrapped, because Node's own `fetch` is of an older kind. */
const patient = new Dispatcher1Wrapper(
  new Agent({ headersTimeout: 0, bodyTimeout: 0, allowH2: false }),
);

/** Calls a provider, and waits when it is busy. Never repeats a request it may have taken. */
export async function callProvider(
  provider: ProviderId,
  url: string,
  /** `key` is needed only when it is not in a header, so that it can be taken out of errors. */
  init: RequestInit & { timeoutMs?: number; fetch?: typeof fetch; key?: string },
): Promise<Response> {
  const { timeoutMs = 60_000, signal, fetch: send = fetch, key, ...rest } = init;
  for (let attempt = 1; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await send(url, {
        ...rest,
        // The key must not travel to wherever a redirect points.
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        ...(timeoutMs > FETCH_WAITS_MS && { dispatcher: patient }),
      } as RequestInit);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof AppError) throw error;
      throw noAnswer(provider, (error as { cause?: unknown }).cause);
    }
    if (response.ok) return response;
    const error = providerError(
      provider,
      response.status,
      await cutShort(response).text(),
      key ?? keyIn(new Headers(rest.headers)),
    );
    const wait =
      error.reason === "no_credit"
        ? null
        : waitBeforeRetry(
            response.status,
            response.headers,
            attempt,
            (rest.method ?? "GET") === "GET",
          );
    if (wait === null) throw error;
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
