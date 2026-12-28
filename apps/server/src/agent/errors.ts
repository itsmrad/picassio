import { APICallError } from "ai";
import { AppError } from "../errors.ts";

/** After several tries, the error says only that, and holds the real one. */
export const causeOf = (error: unknown) =>
  error instanceof Error && "lastError" in error ? error.lastError : error;

/** Errors carry whole requests and database rows, so only what cannot hold a user's words is kept. */
export function forLog(error: unknown) {
  const cause = causeOf(error);
  if (!(cause instanceof Error)) return { name: typeof cause };
  return {
    name: cause.name,
    ...(APICallError.isInstance(cause) && { status: cause.statusCode }),
    ...(cause instanceof AppError && { code: cause.code }),
    at: cause.stack?.match(/^\s+at .*$/gm)?.slice(0, 8),
  };
}
