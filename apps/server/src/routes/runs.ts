import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownRun, shownTask } from "../shown.ts";
import { Plan, StudioRequest } from "../studio/plan.ts";
import { SceneChange } from "../studio/studio.ts";
import type { AppEnv } from "./context.ts";
import { before, valid } from "./valid.ts";

const budgetUsd = z.number().min(0.01).max(1000);

export const runRoutes = ({ runs, studio }: Services) =>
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
    .post(
      "/",
      requireScope(["edit", "generate"], { body: "projectId" }),
      valid("json", StudioRequest),
      async (c) =>
        c.json(
          shownRun(
            await studio.create(
              c.get("userId"),
              c.req.valid("json"),
              c.req.header("idempotency-key"),
            ),
          ),
          201,
        ),
    )
    .post(
      "/estimate",
      requireScope("read", { body: "projectId" }),
      valid("json", StudioRequest),
      async (c) => c.json(await studio.estimate(c.get("userId"), c.req.valid("json"))),
    )
    .put("/:id/plan", requireScope("edit", { param: "id" }), valid("json", Plan), async (c) =>
      c.json(
        shownRun(await studio.savePlan(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
      ),
    )
    .post(
      "/:id/scenes",
      requireScope(["edit", "generate"], { param: "id" }),
      valid(
        "json",
        z.strictObject({
          scenes: z.array(SceneChange).min(1).max(100),
          budgetUsd: budgetUsd.optional(),
        }),
      ),
      async (c) =>
        c.json(
          shownRun(
            await studio.redoScenes(c.req.param("id"), c.get("userId"), c.req.valid("json")),
          ),
        ),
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
      requireScope(["edit", "generate"], { param: "id" }),
      valid("json", z.object({ version: z.int().optional(), budgetUsd: budgetUsd.optional() })),
      async (c) =>
        c.json(
          shownRun(await studio.resume(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
        ),
    )
    .post(
      "/:id/redo",
      requireScope(["edit", "generate"], { param: "id" }),
      valid(
        "json",
        z.object({
          tasks: z.array(z.string().max(100)).min(1).max(200),
          note: SceneChange.shape.note,
          budgetUsd: budgetUsd.optional(),
        }),
      ),
      async (c) =>
        c.json(
          shownRun(await studio.redo(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
        ),
    );
