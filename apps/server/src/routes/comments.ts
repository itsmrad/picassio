import { newId } from "@picassio/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { comments } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import { shownComment } from "../shown.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** The list is read whole. Those from public links have limits of their own. */
const MAX_COMMENTS = 1000;

/** Not part of the project document, so no undo, copy, or export of a project has them. */
export const commentRoutes = ({ database: { db }, events, projects }: Services) => {
  /** Every open window of the project reads the list again. */
  const changed = (project: { id: string; ownerId: string }) =>
    events.publish({ ownerId: project.ownerId, projectId: project.id, type: "comments", data: {} });
  const one = (projectId: string, id: string) =>
    and(eq(comments.projectId, projectId), eq(comments.id, id));

  return new Hono<AppEnv>()
    .get("/:id/comments", requireScope("read", { param: "id" }), async (c) => {
      const project = await projects.get(c.req.param("id"), c.get("userId"));
      const rows = await db
        .select()
        .from(comments)
        .where(eq(comments.projectId, project.id))
        .orderBy(asc(comments.atMs), asc(comments.createdAt));
      return c.json(rows.map(shownComment));
    })
    .post(
      "/:id/comments",
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        z.object({
          atMs: z.number().int().min(0).max(2_147_483_647).describe("Where on the timeline."),
          text: z.string().trim().min(1).max(2000),
        }),
      ),
      async (c) => {
        const project = await projects.get(c.req.param("id"), c.get("userId"));
        const own = and(eq(comments.projectId, project.id), isNull(comments.shareId));
        if ((await db.$count(comments, own)) >= MAX_COMMENTS) {
          throw new AppError(
            409,
            "too_many_comments",
            `A project can have ${MAX_COMMENTS} comments. Delete some first.`,
          );
        }
        const [row] = await db
          .insert(comments)
          .values({ id: newId("cmt"), projectId: project.id, ...c.req.valid("json") })
          .returning();
        await changed(project);
        return c.json(shownComment(row!), 201);
      },
    )
    .patch(
      "/:id/comments/:commentId",
      requireScope("edit", { param: "id" }),
      valid("json", z.object({ done: z.boolean() })),
      async (c) => {
        const project = await projects.get(c.req.param("id"), c.get("userId"));
        const [row] = await db
          .update(comments)
          .set({ done: c.req.valid("json").done })
          .where(one(project.id, c.req.param("commentId")))
          .returning();
        if (!row) throw notFound("Comment");
        await changed(project);
        return c.json(shownComment(row));
      },
    )
    .delete("/:id/comments/:commentId", requireScope("edit", { param: "id" }), async (c) => {
      const project = await projects.get(c.req.param("id"), c.get("userId"));
      const [row] = await db
        .delete(comments)
        .where(one(project.id, c.req.param("commentId")))
        .returning({ id: comments.id });
      if (!row) throw notFound("Comment");
      await changed(project);
      return c.json({ ok: true });
    });
};
