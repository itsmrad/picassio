import { zValidator } from "@hono/zod-validator";
import { Canvas, Op } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

const name = z.string().trim().min(1).max(200);
const clientId = z.string().max(64).optional();

export const projectRoutes = ({ projects, jobs }: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => c.json(await projects.list(c.get("userId"))))
    .get("/removed", async (c) => c.json(await projects.listRemoved(c.get("userId"))))
    .post(
      "/",
      zValidator("json", z.object({ name, canvas: Canvas.partial().optional() })),
      async (c) => {
        const body = c.req.valid("json");
        const project = await projects.create(c.get("userId"), body.name, body.canvas);
        return c.json(project, 201);
      },
    )
    .get("/:id", async (c) => c.json(await projects.get(c.req.param("id"), c.get("userId"))))
    .patch("/:id", zValidator("json", z.object({ name })), async (c) => {
      await projects.rename(c.req.param("id"), c.get("userId"), c.req.valid("json").name);
      return c.json({ ok: true });
    })
    .delete("/:id", async (c) => {
      await projects.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/restore", async (c) => {
      await projects.restore(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/duplicate", async (c) =>
      c.json(await projects.duplicate(c.req.param("id"), c.get("userId")), 201),
    )
    .post(
      "/:id/commits",
      zValidator(
        "json",
        z.object({
          ops: z.array(Op).min(1).max(2000),
          label: z.string().min(1).max(200),
          clientId,
        }),
      ),
      async (c) => {
        const result = await projects.commit({
          projectId: c.req.param("id"),
          ownerId: c.get("userId"),
          author: "user",
          ...c.req.valid("json"),
        });
        return c.json(result);
      },
    )
    .get(
      "/:id/changes",
      zValidator("query", z.object({ after: z.coerce.number().int().min(0) })),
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
      zValidator("json", z.object({ clientId, groupId: z.string().max(64).optional() })),
      async (c) =>
        c.json(await projects.undo(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
    )
    .post("/:id/redo", zValidator("json", z.object({ clientId })), async (c) =>
      c.json(await projects.redo(c.req.param("id"), c.get("userId"), c.req.valid("json").clientId)),
    )
    .get("/:id/history", async (c) =>
      c.json(await projects.history(c.req.param("id"), c.get("userId"))),
    )
    .get("/:id/versions", async (c) =>
      c.json(await projects.listVersions(c.req.param("id"), c.get("userId"))),
    )
    .post("/:id/versions", zValidator("json", z.object({ name })), async (c) =>
      c.json(
        await projects.saveVersion(c.req.param("id"), c.get("userId"), c.req.valid("json").name),
        201,
      ),
    )
    .post(
      "/:id/versions/:versionId/restore",
      zValidator("json", z.object({ clientId })),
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
    .get("/:id/jobs", zValidator("query", z.object({ type: z.string().optional() })), async (c) =>
      c.json(await jobs.list(c.get("userId"), c.req.param("id"), c.req.valid("query").type)),
    );
