/** An error whose message is safe and useful to show to the person who made the request. */
export class AppError extends Error {
  readonly status: 400 | 401 | 402 | 403 | 404 | 405 | 409 | 413 | 422 | 429 | 502 | 503;
  readonly code: string;
  /** The files it is about, for a program that can do something with their names. */
  readonly files?: string[];
  constructor(
    status: AppError["status"],
    code: string,
    message: string,
    options?: ErrorOptions & { files?: string[] },
  ) {
    super(message, options);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.files = options?.files;
  }
}

/** An error in words for people, about work that may succeed when it is tried again. */
export class PlainError extends Error {
  override name = "PlainError";
}

/** What a person may read about an error. What a library or a program said is only for the log. */
export const reasonFor = (error: unknown): string =>
  error instanceof AppError || error instanceof PlainError
    ? error.message
    : "Something went wrong on our side. Please try again.";

export const notFound = (what: string) => new AppError(404, "not_found", `${what} was not found.`);

/** A name inside a message that people and models both read. It cannot end its quotes or its line. */
export const inQuotes = (name: string) =>
  `"${name.replace(/[\s\u0085]+/g, " ").replaceAll('"', "'")}"`;

/** The code that Postgres gave an error, such as 23505. */
export function databaseCode(error: unknown): string | undefined {
  for (let e = error, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++)
    if ("code" in e && typeof e.code === "string") return e.code;
  return undefined;
}
