import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownRun, shownTask } from "../shown.ts";
import type { AppEnv } from "./context.ts";
import { before, valid } from "./valid.ts";

const budgetUsd = z.number().positive().max(1000);

export const runRoutes = ({ runs }: Services) =>
  new Hono<AppEnv>()
    .get(
      "/",
      requireScope("read", { query: "projectId" }),
      valid("query", z.object({ projectId: z.string(), before })),
      async (c) => {
        const { projectId, before } = c.req.valid("query");
        return c.json(await runs.list(c.get("userId"), projectId, before));
      },
    )
    .get("/:id", requireScope("read", { param: "id" }), async (c) =>
      c.json(shownRun(await runs.get(c.req.param("id"), c.get("userId")))),
    )
    .get("/:id/tasks/:key", requireScope("read", { param: "id" }), async (c) =>
      c.json(shownTask(await runs.task(c.req.param("id"), c.get("userId"), c.req.param("key")))),
    )
    .post("/:id/cancel", requireScope("generate", { param: "id" }), async (c) =>
      c.json(shownRun(await runs.cancel(c.req.param("id"), c.get("userId")))),
    )
    .post(
      "/:id/resume",
      requireScope("generate", { param: "id" }),
      valid("json", z.object({ budgetUsd: budgetUsd.optional() })),
      async (c) =>
        c.json(
          shownRun(await runs.resume(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
        ),
    )
    .post(
      "/:id/redo",
      requireScope("generate", { param: "id" }),
      valid(
        "json",
        z.object({
          tasks: z.array(z.string().max(100)).min(1).max(200),
          budgetUsd: budgetUsd.optional(),
        }),
      ),
      async (c) =>
        c.json(shownRun(await runs.redo(c.req.param("id"), c.get("userId"), c.req.valid("json")))),
    );
