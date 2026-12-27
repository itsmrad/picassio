import { randomBytes } from "node:crypto";
import { zValidator } from "@hono/zod-validator";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { shares } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

export const shareRoutes = ({ assets, config, database: { db } }: Services) => {
  const link = (share: typeof shares.$inferSelect) => ({
    ...share,
    url: `${config.SHARE_URL ?? `${config.APP_URL}/s`}/${share.id}`,
  });
  const find = async (assetId: string, ownerId: string) => {
    const [share] = await db
      .select()
      .from(shares)
      .where(and(eq(shares.assetId, assetId), eq(shares.ownerId, ownerId)));
    return share;
  };
  return new Hono<AppEnv>()
    .get("/", zValidator("query", z.object({ assetId: z.string() })), async (c) => {
      const share = await find(c.req.valid("query").assetId, c.get("userId"));
      return c.json(share ? link(share) : null);
    })
    .post(
      "/",
      zValidator(
        "json",
        z.object({ assetId: z.string(), title: z.string().trim().min(1).max(200) }),
      ),
      async (c) => {
        const { assetId, title } = c.req.valid("json");
        const asset = await assets.get(assetId, c.get("userId"));
        if (asset.status !== "ready" || asset.kind !== "video") {
          throw new AppError(422, "not_shareable", "Only a finished video can be shared.");
        }
        const [share] = await db
          .insert(shares)
          .values({
            id: randomBytes(16).toString("base64url"),
            ownerId: c.get("userId"),
            assetId,
            title,
          })
          .onConflictDoUpdate({ target: shares.assetId, set: { title } })
          .returning();
        return c.json(link(share!), 201);
      },
    )
    .delete("/:id", async (c) => {
      const [gone] = await db
        .delete(shares)
        .where(and(eq(shares.id, c.req.param("id")), eq(shares.ownerId, c.get("userId"))))
        .returning({ id: shares.id });
      if (!gone) throw notFound("Link");
      return c.json({ ok: true });
    });
};
