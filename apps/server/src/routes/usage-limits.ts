import { Hono } from "hono";
import { z } from "zod";
import { choiceOf, saveUsageLimits, USAGE_LEVELS, UsageChoice } from "../access/usage-limits.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Saved = z.object({ choice: UsageChoice, spendsRealMoney: z.boolean().default(false) });

/** Without scopes, so that no API key can raise what it may spend. */
export const usageLimitRoutes = ({ config, database }: Services) => {
  const shown = async (ownerId: string) => ({
    choice: await choiceOf(database.db, ownerId),
    levels: USAGE_LEVELS,
    hasPrograms: config.LOCAL_AGENTS,
  });
  return new Hono<AppEnv>()
    .get("/", async (c) => c.json(await shown(c.get("userId"))))
    .put("/", valid("json", Saved), async (c) => {
      const { choice, spendsRealMoney } = c.req.valid("json");
      await saveUsageLimits(database, c.get("asker"), choice, spendsRealMoney);
      return c.json(await shown(c.get("userId")));
    });
};
