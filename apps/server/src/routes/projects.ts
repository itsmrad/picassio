import { Canvas, Op } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const name = z.string().trim().min(1).max(200);
const clientId = z.string().max(64).optional();

export const projectRoutes = ({ projects, jobs }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read", "filtered"), async (c) => {
      const only = c.get("grant")?.projectId;
      const all = await projects.list(c.get("userId"));
      return c.json(only ? all.filter((p) => p.id === only) : all);
    })
    .get("/removed", requireScope("read"), async (c) =>
      c.json(await projects.listRemoved(c.get("userId"))),
    )
    .post(
      "/",
      requireScope("edit"),
      valid("json", z.object({ name, canvas: Canvas.partial().optional() })),
      async (c) => {
        const body = c.req.valid("json");
        const project = await projects.create(c.get("userId"), body.name, body.canvas);
        return c.json(project, 201);
      },
    )
    .get("/:id", requireScope("read", { param: "id" }), async (c) =>
      c.json(await projects.get(c.req.param("id"), c.get("userId"))),
    )
    .patch(
      "/:id",
      requireScope("edit", { param: "id" }),
      valid("json", z.object({ name })),
      async (c) => {
        await projects.rename(c.req.param("id"), c.get("userId"), c.req.valid("json").name);
        return c.json({ ok: true });
      },
    )
    .delete("/:id", requireScope("edit", { param: "id" }), async (c) => {
      await projects.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/restore", requireScope("edit", { param: "id" }), async (c) => {
      await projects.restore(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/duplicate", requireScope("edit"), async (c) =>
      c.json(await projects.duplicate(c.req.param("id"), c.get("userId")), 201),
    )
    .post(
      "/:id/commits",
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        z.object({
          ops: z.array(Op).min(1).max(2000),
          label: z.string().min(1).max(200),
          clientId,
          commitId: z.string().min(1).max(64).optional(),
          /** Refuses the edit if a person has changed the same things since this revision. */
          baseRevision: z.number().int().min(0).optional(),
        }),
      ),
      async (c) => {
        const result = await projects.commit({
          projectId: c.req.param("id"),
          ownerId: c.get("userId"),
          author: c.get("grant") ? "agent" : "user",
          ...c.req.valid("json"),
        });
        return c.json(result);
      },
    )
    .get(
      "/:id/changes",
      requireScope("read", { param: "id" }),
      valid("query", z.object({ after: z.coerce.number().int().min(0) })),
      async (c) =>
        c.json(
          await projects.changesSince(
            c.req.param("id"),
            c.get("userId"),
            c.req.valid("query").after,
          ),
        ),
    )
    .post(
      "/:id/undo",
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        z.object({
          clientId,
          groupId: z.string().max(64).optional(),
          /** Passes over edits that cannot be undone because later ones are in the way. */
          skip: z.boolean().optional(),
        }),
      ),
      async (c) =>
        c.json(await projects.undo(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
    )
    .post(
      "/:id/redo",
      requireScope("edit", { param: "id" }),
      valid("json", z.object({ clientId })),
      async (c) =>
        c.json(
          await projects.redo(c.req.param("id"), c.get("userId"), c.req.valid("json").clientId),
        ),
    )
    .get("/:id/history", requireScope("read", { param: "id" }), async (c) =>
      c.json(await projects.history(c.req.param("id"), c.get("userId"))),
    )
    .get("/:id/versions", requireScope("read", { param: "id" }), async (c) =>
      c.json(await projects.listVersions(c.req.param("id"), c.get("userId"))),
    )
    .post(
      "/:id/versions",
      requireScope("edit", { param: "id" }),
      valid("json", z.object({ name })),
      async (c) =>
        c.json(
          await projects.saveVersion(c.req.param("id"), c.get("userId"), c.req.valid("json").name),
          201,
        ),
    )
    .post(
      "/:id/versions/:versionId/restore",
      requireScope("edit", { param: "id" }),
      valid("json", z.object({ clientId })),
      async (c) =>
        c.json(
          await projects.restoreVersion(
            c.req.param("id"),
            c.get("userId"),
            c.req.param("versionId"),
            c.req.valid("json").clientId,
          ),
        ),
    )
    .get(
      "/:id/jobs",
      requireScope("read", { param: "id" }),
      valid("query", z.object({ type: z.string().optional() })),
      async (c) =>
        c.json(await jobs.list(c.get("userId"), c.req.param("id"), c.req.valid("query").type)),
    );
