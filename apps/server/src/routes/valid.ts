import type { MiddlewareHandler, ValidationTargets } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { AppError } from "../errors.ts";

/** Checks a request part. A mistake answers like every other error, so clients need one path. */
export const valid = <Target extends keyof ValidationTargets, Schema extends z.ZodType>(
  target: Target,
  schema: Schema,
) =>
  validator(target, (value) => {
    const result = schema.safeParse(value);
    if (!result.success) throw new AppError(400, "invalid", z.prettifyError(result.error));
    return result.data;
  }) as unknown as MiddlewareHandler<
    object,
    string,
    { in: Record<Target, z.input<Schema>>; out: Record<Target, z.output<Schema>> }
  >;
