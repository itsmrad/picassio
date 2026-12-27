import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { readLink } from "../style/import-link.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Checks a pasted link before anything is fetched. */
export const importRoutes = () =>
  new Hono<AppEnv>().post(
    "/check",
    requireScope("read"),
    valid("json", z.object({ url: z.string().max(2000) })),
    (c) => c.json(readLink(c.req.valid("json").url)),
  );
