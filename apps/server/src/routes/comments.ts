import { newId } from "@picassio/core";

import { and, asc, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";

import { z } from "zod";
import { requireRight } from "../access/project.ts";
import { requireScope } from "../access/scope.ts";
import type { Tx } from "../db/client.ts";
import { comments } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Project } from "../projects/service.ts";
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

  const asker = (c: Context<AppEnv>, { role }: Project) => ({ userId: c.get("userId"), role });
  /** A removal waits for this, so nobody writes after it. */
  const write = <T>(c: Context<AppEnv>, { id }: Project, run: (tx: Tx) => Promise<T>) =>
    db.transaction(async (tx) => {
      await requireRight(tx, c.get("userId"), id, "edit");
      return run(tx);
    });

  return new Hono<AppEnv>()
    .get("/:id/comments", requireScope("read", { param: "id" }), async (c) => {
      const project = await projects.get(c.req.param("id"), c.get("userId"));
      const rows = await db
        .select()
        .from(comments)
        .where(eq(comments.projectId, project.id))
        .orderBy(asc(comments.atMs), asc(comments.createdAt));
      return c.json(rows.map((row) => shownComment(row, asker(c, project))));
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
        const project = await projects.get(c.req.param("id"), c.get("userId"), "edit");
        const own = and(eq(comments.projectId, project.id), isNull(comments.shareId));
        if ((await db.$count(comments, own)) >= MAX_COMMENTS) {
          throw new AppError(
            409,
            "too_many_comments",
            `A project can have ${MAX_COMMENTS} comments. Delete some first.`,
          );
        }
        const values = { projectId: project.id, userId: c.get("userId"), ...c.req.valid("json") };
        const [row] = await write(c, project, (tx) =>
          tx
            .insert(comments)
            .values({ id: newId("cmt"), ...values })
            .returning(),
        );
        await changed(project);
        return c.json(shownComment(row!, asker(c, project)), 201);
      },
    )
    .patch(
      "/:id/comments/:commentId",
      requireScope("edit", { param: "id" }),
      valid("json", z.object({ done: z.boolean() })),
      async (c) => {
        const project = await projects.get(c.req.param("id"), c.get("userId"), "edit");
        const { done } = c.req.valid("json");
        const which = one(project.id, c.req.param("commentId"));
        const [row] = await write(c, project, (tx) =>
          tx.update(comments).set({ done }).where(which).returning(),
        );
        if (!row) throw notFound("Comment");
        await changed(project);
        return c.json(shownComment(row, asker(c, project)));
      },
    )
    .delete("/:id/comments/:commentId", requireScope("edit", { param: "id" }), async (c) => {
      const project = await projects.get(c.req.param("id"), c.get("userId"), "edit");
      const which = one(project.id, c.req.param("commentId"));
      await write(c, project, async (tx) => {
        const [row] = await tx.select().from(comments).where(which);
        if (!row) throw notFound("Comment");
        if (!shownComment(row, asker(c, project)).mayDelete) {
          const text =
            "You can only delete your own comments. Ask the project's owner to delete it.";
          throw new AppError(403, "not_yours", text);
        }
        await tx.delete(comments).where(which);
      });
      await changed(project);
      return c.json({ ok: true });
    });
};
