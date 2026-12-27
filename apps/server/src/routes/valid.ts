import type { MiddlewareHandler, ValidationTargets } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { AppError } from "../errors.ts";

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
    return result.data;
  });
  checks.set(check, { target, schema });
  return check as unknown as MiddlewareHandler<
    object,
    string,
    { in: Record<Target, z.input<Schema>>; out: Record<Target, z.output<Schema>> }
  >;
};
