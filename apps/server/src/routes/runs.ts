import { Hono } from "hono";
import { z } from "zod";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const budgetUsd = z.number().positive().max(1000);

export const runRoutes = ({ runs }: Services) =>
  new Hono<AppEnv>()
    .get("/", valid("query", z.object({ projectId: z.string() })), async (c) =>
      c.json(await runs.list(c.get("userId"), c.req.valid("query").projectId)),
    )
    .get("/:id", async (c) => c.json(await runs.get(c.req.param("id"), c.get("userId"))))
    .get("/:id/tasks/:key", async (c) =>
      c.json(await runs.task(c.req.param("id"), c.get("userId"), c.req.param("key"))),
    )
    .post("/:id/cancel", async (c) => c.json(await runs.cancel(c.req.param("id"), c.get("userId"))))
    .post("/:id/resume", valid("json", z.object({ budgetUsd: budgetUsd.optional() })), async (c) =>
      c.json(await runs.resume(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
    )
    .post(
      "/:id/redo",
      valid(
        "json",
        z.object({
          tasks: z
            .array(z.object({ key: z.string().max(100) }))
            .min(1)
            .max(200),
          budgetUsd: budgetUsd.optional(),
        }),
      ),
      async (c) => c.json(await runs.redo(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
    );
