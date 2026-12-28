import type { AppType } from "@picassio/server/app";
import { createAuthClient } from "better-auth/react";
import { hc } from "hono/client";

/** Typed client for the server: `await read(api.projects.$get())`. */
export const api = hc<AppType>("/").api;
export const auth = createAuthClient({ basePath: "/api/auth" });

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** The files it is about, when the server named them. */
  readonly files: string[];
  constructor(status: number, code: string, message: string, files: string[] = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.files = files;
  }
}

interface JsonResponse<T> {
  ok: boolean;
  status: number;
  json(): Promise<T>;
}

/**
 * The key of a paid request cannot be used again. After any other error it must be: an earlier
 * attempt may have started, and a refusal speaks only for the last one.
 */
export const needsNewKey = (error: unknown) =>
  error instanceof ApiError && error.code === "key_used";

export const unreachable = () =>
  new ApiError(0, "offline", "Can't reach the server. Check your connection.");

/** The answer's data, or an ApiError whose message can be shown as it is. */
export async function read<T>(request: Promise<JsonResponse<T>>): Promise<T> {
  let response: JsonResponse<T>;
  try {
    response = await request;
  } catch {
    throw unreachable();
  }
  if (response.ok) {
    // Cut off on the way, or not from our server at all.
    return response.json().catch(() => {
      throw unreachable();
    });
  }
  // The session ended. Asking for it again shows the way to sign in.
  if (response.status === 401) auth.$store.notify("$sessionSignal");
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string; files?: string[] };
  } | null;
  throw new ApiError(
    response.status,
    body?.error?.code ?? "unknown",
    body?.error?.message ?? "Something went wrong. Please try again.",
    body?.error?.files,
  );
}
