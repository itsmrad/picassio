import type { MiddlewareHandler, ValidationTargets } from "hono";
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

/** Checks a request part. A mistake answers like every other error, so clients need one path. */
export const valid = <Target extends keyof ValidationTargets, Schema extends z.ZodType>(
  target: Target,
  schema: Schema,
) => {
  const check = validator(target, (value) => {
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
