import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { readLink } from "../style/import-link.ts";
import type { AppEnv } from "./context.ts";

/** Checks a pasted link before anything is fetched. */
export const importRoutes = () =>
  new Hono<AppEnv>().post(
    "/check",
    zValidator("json", z.object({ url: z.string().max(2000) })),
    (c) => c.json(readLink(c.req.valid("json").url)),
  );
