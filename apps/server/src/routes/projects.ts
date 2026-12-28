import { Canvas, MAX_OPS, Op, TOO_MANY_OPS } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { notFound } from "../errors.ts";
import { checkEdit } from "../projects/check-edit.ts";
import type { Services } from "../services.ts";
import { shownCommit, shownJob, shownProject } from "../shown.ts";
import { storable } from "../text.ts";
import type { AppEnv } from "./context.ts";
import { before, MAX_REVISION, valid } from "./valid.ts";

const name = z.string().trim().min(1).max(200);
const clientId = z.string().max(64).optional();
/** Stays the same when a request is sent again, so that it is done once. */
const commitId = z.string().min(1).max(64).optional();

export const projectRoutes = ({ assets, projects, jobs, scenes }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read", "filtered"), async (c) => {
      const only = c.get("grant")?.projectId;
      return c.json(await projects.list(c.get("userId"), only ?? undefined));
    })
    .get("/removed", requireScope("read"), async (c) =>
      c.json(await projects.listRemoved(c.get("userId"))),
    )
    .post(
      "/",
      requireScope("edit"),
      valid("json", z.object({ name, canvas: Canvas.partial().strict().optional() })),
      async (c) => {
        const body = c.req.valid("json");
        const project = await projects.create(c.get("userId"), body.name, body.canvas);
        return c.json(shownProject(project), 201);
      },
    )
    .get("/:id", requireScope("read", { param: "id" }), async (c) =>
      c.json(shownProject(await projects.get(c.req.param("id"), c.get("userId")))),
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
      c.json(shownProject(await projects.duplicate(c.req.param("id"), c.get("userId"))), 201),
    )
    .post(
      "/:id/commits",
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        z
          .strictObject({
            ops: z.array(Op).min(1).max(MAX_OPS, TOO_MANY_OPS),
            label: z.string().min(1).max(200),
            clientId,
            commitId,
            /** Refuses the edit if a person has changed the same things since this revision. */
            baseRevision: z.number().int().min(0).optional(),
          })
          .transform(storable),
      ),
      async (c) => {
        const [projectId, ownerId, edit] = [
          c.req.param("id"),
          c.get("userId"),
          c.req.valid("json"),
        ];
        await checkEdit({ assets, projects }, projectId, ownerId, edit);
        const result = await projects.commit({
          projectId,
          ownerId,
          author: c.get("grant") ? "agent" : "user",
          ...edit,
        });
        return c.json(shownCommit(result));
      },
    )
    .get(
      "/:id/changes",
      requireScope("read", { param: "id" }),
      valid("query", z.object({ after: z.coerce.number().int().min(0).max(MAX_REVISION) })),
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
        z.strictObject({
          clientId,
          revision: z
            .number()
            .int()
            .min(1)
            .max(MAX_REVISION)
            .optional()
            .describe(
              "The edit to undo, with the rest of its group. Use the revision your commit answered only if its effects were not empty. Otherwise it may be somebody else's edit: find yours in the history.",
            ),
          commitId,
          groupId: z.string().max(64).optional(),
          /** Passes over edits that cannot be undone because later ones are in the way. */
          skip: z.boolean().optional(),
        }),
      ),
      async (c) =>
        c.json(
          shownCommit(await projects.undo(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
        ),
    )
    .post(
      "/:id/redo",
      requireScope("edit", { param: "id" }),
      valid("json", z.strictObject({ clientId, commitId })),
      async (c) =>
        c.json(
          shownCommit(await projects.redo(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
        ),
    )
    .get(
      "/:id/history",
      requireScope("read", { param: "id" }),
      valid(
        "query",
        z.object({
          before: z.coerce
            .number()
            .int()
            .min(1)
            .max(MAX_REVISION)
            .optional()
            .describe("The revision of the last entry you have. The next ones follow."),
        }),
      ),
      async (c) =>
        c.json(
          await projects.history(c.req.param("id"), c.get("userId"), c.req.valid("query").before),
        ),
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
          shownCommit(
            await projects.restoreVersion(
              c.req.param("id"),
              c.get("userId"),
              c.req.param("versionId"),
              c.req.valid("json").clientId,
            ),
          ),
        ),
    )
    .get(
      "/:id/jobs",
      requireScope("read", { param: "id" }),
      valid(
        "query",
        z.object({
          type: z.string().optional(),
          unfinished: z.enum(["true", "false"]).optional(),
          before,
        }),
      ),
      async (c) => {
        const { type, unfinished, before } = c.req.valid("query");
        const only = unfinished === "true";
        const rows = await jobs.list(c.get("userId"), c.req.param("id"), type, before, only);
        return c.json(rows.map(shownJob));
      },
    )
    .get("/:id/stills/:scene/:shot", requireScope("read", { param: "id" }), async (c) => {
      const { id, scene, shot } = c.req.param();
      const picture = await scenes.still(c.get("userId"), id, scene, shot);
      if (!picture) throw notFound("Picture");
      // The address of a newer picture has another end. See `Scenes.keepStill`.
      const headers = { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" };
      return c.body(new Uint8Array(Buffer.from(picture, "base64")), 200, headers);
    });
