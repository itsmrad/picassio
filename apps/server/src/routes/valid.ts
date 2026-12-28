import type { Context, MiddlewareHandler, ValidationTargets } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { AppError } from "../errors.ts";
import { holdsZero } from "../text.ts";

/** The largest number a revision can be in the database. */
export const MAX_REVISION = 2_147_483_647;

/** Continues a list. Every list that is cut off takes it. */
export const before = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe("The id of the last one you have. The next ones follow.");

const checks = new WeakMap<object, { target: keyof ValidationTargets; schema: z.ZodType }>();
/** What a handler made by `valid` checks, for the API reference. */
export const checkedBy = (handler: object) => checks.get(handler);

const KEY_LENGTH = 200;
/** The same for every attempt at one request, so that it is done and paid for once. */
export function idempotencyKey(c: Context): string | undefined {
  const key = c.req.header("idempotency-key");
  if (key === undefined || (key && key.length <= KEY_LENGTH)) return key;
  throw new AppError(400, "invalid", `An Idempotency-Key has 1 to ${KEY_LENGTH} characters.`);
}

/** Without this, a misspelled field would be dropped in silence, and with it a limit or a check. */
const strict = <Schema extends z.ZodType>(schema: Schema): Schema =>
  schema instanceof z.ZodObject && !schema.def.catchall
    ? (schema.strict() as unknown as Schema)
    : schema;

const IS_JSON = /^application\/([\w.-]+\+)?json\b/i;
/** Hono reads a body with another type as if it were empty. */
function missesType(c: Context) {
  const type = c.req.header("content-type");
  const hasBody = !!type || Number(c.req.header("content-length")) > 0;
  return hasBody && !IS_JSON.test(type ?? "");
}

/**
 * Checks a request part, and refuses JSON with fields it does not know. A mistake answers like
 * every other error, so clients need one path.
 */
export const valid = <Target extends keyof ValidationTargets, Schema extends z.ZodType>(
  target: Target,
  loose: Schema,
) => {
  const schema = target === "json" ? strict(loose) : loose;
  const check = validator(target, (value, c) => {
    if (target === "json" && missesType(c)) {
      throw new AppError(400, "invalid", "Send the header Content-Type: application/json.");
    }
    const result = schema.safeParse(value);
    if (!result.success) throw new AppError(400, "invalid", z.prettifyError(result.error));
    if (holdsZero(result.data)) {
      throw new AppError(400, "invalid", "A text or an id has a character that cannot be saved.");
    }
    return result.data;
  });
  checks.set(check, { target, schema });
  return check as unknown as MiddlewareHandler<
    object,
    string,
    { in: Record<Target, z.input<Schema>>; out: Record<Target, z.output<Schema>> }
  >;
};
