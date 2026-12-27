/** An error whose message is safe and useful to show to the person who made the request. */
export class AppError extends Error {
  readonly status: 400 | 401 | 402 | 403 | 404 | 405 | 409 | 413 | 422 | 429 | 502 | 503;
  readonly code: string;
  constructor(status: AppError["status"], code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

export const notFound = (what: string) => new AppError(404, "not_found", `${what} was not found.`);
