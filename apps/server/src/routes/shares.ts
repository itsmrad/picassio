import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { lockAsker } from "../access/asker.ts";
import { requireScope } from "../access/scope.ts";
import { shares } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import { takesComments } from "../share/comment-form.ts";
import { isHidden } from "../share/reports.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

export const shareRoutes = ({ assets, config, database: { db } }: Services) => {
  const link = async ({ id, assetId, title, comments }: typeof shares.$inferSelect) => ({
    ...{ id, assetId, title, comments },
    // The pages at SHARE_URL can only be watched.
    url: `${(!comments && config.SHARE_URL) || `${config.APP_URL}/s`}/${id}`,
    hidden: await isHidden(db, assetId),
  });
  const find = async (assetId: string, ownerId: string) => {
    const [share] = await db
      .select()
      .from(shares)
      .where(and(eq(shares.assetId, assetId), eq(shares.ownerId, ownerId)));
    return share;
  };
  return new Hono<AppEnv>()
    .get(
      "/",
      requireScope("read", { query: "assetId" }),
      valid("query", z.object({ assetId: z.string() })),
      async (c) => {
        const share = await find(c.req.valid("query").assetId, c.get("userId"));
        return c.json(share ? await link(share) : null);
      },
    )
    .post(
      "/",
      requireScope("export", { body: "assetId" }),
      valid(
        "json",
        z.object({
          assetId: z.string(),
          title: z.string().trim().min(1).max(200),
          comments: z.boolean().optional(),
        }),
      ),
      async (c) => {
        const { assetId, title, comments } = c.req.valid("json");
        const asset = await assets.get(assetId, c.get("userId"));
        if (asset.status !== "ready" || asset.kind !== "video") {
          throw new AppError(422, "not_shareable", "Only a finished video can be shared.");
        }
        if (comments && !takesComments(asset)) {
          throw new AppError(
            422,
            "no_comments",
            "Only a video exported from a project can have comments, and not a GIF.",
          );
        }
        const [share] = await db.transaction(async (tx) => {
          await lockAsker(tx, c.get("asker"));
          return tx
            .insert(shares)
            .values({
              id: randomBytes(16).toString("base64url"),
              ownerId: c.get("userId"),
              assetId,
              title,
              comments,
            })
            .onConflictDoUpdate({ target: shares.assetId, set: { title, comments } })
            .returning();
        });
        return c.json(await link(share!), 201);
      },
    )
    .delete("/:id", requireScope("export", "filtered"), async (c) => {
      const mine = and(eq(shares.id, c.req.param("id")), eq(shares.ownerId, c.get("userId")));
      const [share] = await db.select().from(shares).where(mine);
      if (!share) throw notFound("Link");
      const grant = c.get("grant");
      if (grant) await c.get("access").requireInProject(grant, [share.assetId]);
      await db.delete(shares).where(mine);
      return c.json({ ok: true });
    });
};
