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

export const notFound = (what: string) => new AppError(404, "not_found", `${what} was not found.`);

/** A name inside a message that people and models both read. It cannot end its quotes or its line. */
export const inQuotes = (name: string) =>
  `"${name.replace(/[\s\u0085]+/g, " ").replaceAll('"', "'")}"`;
