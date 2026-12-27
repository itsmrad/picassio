import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { usageReport } from "../ai/usage.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Filter = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30).describe("How far to look back."),
  projectId: z.string().optional(),
});

export const usageRoutes = ({ ai, database }: Services) =>
  new Hono<AppEnv>().get(
    "/",
    requireScope("read", { query: "projectId" }),
    valid("query", Filter),
    async (c) => {
      const report = await usageReport(database, c.get("userId"), c.req.valid("query"));
      return c.json({ ...report, serverKeys: await ai.serverKeys() });
    },
  );
