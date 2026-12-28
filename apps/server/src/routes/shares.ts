import { randomBytes } from "node:crypto";

import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { lockAsker } from "../access/asker.ts";
import { requireScope } from "../access/scope.ts";
import { shares } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

export const shareRoutes = ({ assets, config, database: { db } }: Services) => {
  const link = ({ id, assetId, title }: typeof shares.$inferSelect) => ({
    ...{ id, assetId, title },
    url: `${config.SHARE_URL ?? `${config.APP_URL}/s`}/${id}`,
  });
  /** Whoever may see the video may see its link. */
  const find = async (assetId: string, userId: string) => {
    if (!(await assets.getMany([assetId], userId)).length) return;
    const [share] = await db.select().from(shares).where(eq(shares.assetId, assetId));
    return share;
  };
  return new Hono<AppEnv>()
    .get(
      "/",
      requireScope("read", { query: "assetId" }),
      valid("query", z.object({ assetId: z.string() })),
      async (c) => {
        const share = await find(c.req.valid("query").assetId, c.get("userId"));
        return c.json(share ? link(share) : null);
      },
    )
    .post(
      "/",
      requireScope("export", { body: "assetId" }),
      valid("json", z.object({ assetId: z.string(), title: z.string().trim().min(1).max(200) })),
      async (c) => {
        const { assetId, title } = c.req.valid("json");
        const asset = await assets.get(assetId, c.get("userId"));
        await assets.checkMayPublish(asset, c.get("userId"));
        if (asset.status !== "ready" || asset.kind !== "video") {
          throw new AppError(422, "not_shareable", "Only a finished video can be shared.");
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
            })
            .onConflictDoUpdate({ target: shares.assetId, set: { title } })
            .returning();
        });
        return c.json(link(share!), 201);
      },
    )
    .delete("/:id", requireScope("export"), async (c) => {
      const [share] = await db
        .select()
        .from(shares)
        .where(eq(shares.id, c.req.param("id")));
      const [asset] = share ? await assets.getMany([share.assetId], c.get("userId")) : [];
      if (!share || !asset) throw notFound("Link");
      await assets.checkMayPublish(asset, c.get("userId"));
      await db.delete(shares).where(eq(shares.id, share.id));
      return c.json({ ok: true });
    });
};
