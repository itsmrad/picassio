import { randomBytes } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Asker, lockAsker } from "../access/asker.ts";
import { requireScope } from "../access/scope.ts";
import { shares } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import { takesComments } from "../share/comment-form.ts";
import { isHidden } from "../share/reports.ts";
import { shownStyle } from "../shown.ts";
import { effective } from "../style/service.ts";
import type { AppEnv } from "./context.ts";
import { FIELD_LIST } from "./styles.ts";
import { valid } from "./valid.ts";

export const shareRoutes = ({ assets, styles, config, database: { db } }: Services) => {
  const link = async (
    { id, assetId, styleId, comments }: typeof shares.$inferSelect,
    title: string,
  ) => ({
    ...{ id, assetId, styleId, title, comments },
    url: styleId
      ? `${config.APP_URL}/shared-style/${id}`
      : // The pages at SHARE_URL can only be watched.
        `${(!comments && config.SHARE_URL) || `${config.APP_URL}/s`}/${id}`,
    hidden: !!assetId && (await isHidden(db, assetId)),
  });
  const make = (
    asker: Asker,
    what:
      | { assetId: string; title: string; comments?: boolean }
      | { styleId: string; title?: undefined; comments?: undefined },
  ) =>
    db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      const [share] = await tx
        .insert(shares)
        .values({ id: randomBytes(16).toString("base64url"), ownerId: asker.userId, ...what })
        .onConflictDoUpdate({
          target: "styleId" in what ? shares.styleId : shares.assetId,
          set: { title: what.title ?? null, comments: what.comments },
        })
        .returning();
      return share!;
    });
  return (
    new Hono<AppEnv>()
      .get(
        "/",
        requireScope("read", { query: "assetId" }),
        valid(
          "query",
          z
            .object({ assetId: z.string().optional(), styleId: z.string().optional() })
            .refine((q) => !q.assetId !== !q.styleId, "Name one assetId or one styleId."),
        ),
        async (c) => {
          const { assetId, styleId } = c.req.valid("query");
          const ownerId = c.get("userId");
          // Whoever may see the video may see its link. A style is for its owner only.
          if (assetId && !(await assets.getMany([assetId], ownerId)).length) return c.json(null);
          const [share] = await db
            .select()
            .from(shares)
            .where(
              styleId
                ? and(eq(shares.styleId, styleId), eq(shares.ownerId, ownerId))
                : eq(shares.assetId, assetId!),
            );
          if (!share) return c.json(null);
          const title = share.title ?? (await styles.get(share.styleId!, ownerId)).name;
          return c.json(await link(share, title));
        },
      )
      .post(
        "/",
        requireScope("export", { body: "assetId" }),
        valid(
          "json",
          // Strict, because a key for one project is checked by the asset. A style is not in a project.
          z.union([
            z.strictObject({
              assetId: z.string(),
              title: z.string().trim().min(1).max(200),
              comments: z.boolean().optional(),
            }),
            z.strictObject({ styleId: z.string() }),
          ]),
        ),
        async (c) => {
          const what = c.req.valid("json");
          if ("styleId" in what) {
            const { name } = await styles.get(what.styleId, c.get("userId"));
            return c.json(await link(await make(c.get("asker"), what), name), 201);
          }
          const asset = await assets.get(what.assetId, c.get("userId"));
          await assets.checkMayPublish(asset, c.get("userId"));
          if (asset.status !== "ready" || asset.kind !== "video") {
            throw new AppError(422, "not_shareable", "Only a finished video can be shared.");
          }
          if (what.comments && !takesComments(asset)) {
            throw new AppError(
              422,
              "no_comments",
              "Only a video exported from a project can have comments, and not a GIF.",
            );
          }
          return c.json(await link(await make(c.get("asker"), what), what.title), 201);
        },
      )
      /** Takes a copy of the style that somebody shared. */
      .post("/:id/copy", requireScope("edit"), async (c) =>
        c.json(shownStyle(await styles.copyShared(c.req.param("id"), c.get("userId"))), 201),
      )
      .delete("/:id", requireScope("export", "filtered"), async (c) => {
        const userId = c.get("userId");
        const [share] = await db
          .select()
          .from(shares)
          .where(eq(shares.id, c.req.param("id")));
        const [asset] = share?.assetId ? await assets.getMany([share.assetId], userId) : [];
        if (!share || !(asset || (share.styleId && share.ownerId === userId)))
          throw notFound("Link");
        const grant = c.get("grant");
        // One of the two is set. A style is in no project, so a key for one project cannot end its link.
        if (grant)
          await c.get("access").requireInProject(grant, [(share.assetId ?? share.styleId)!]);
        if (asset) await assets.checkMayPublish(asset, userId);
        await db.delete(shares).where(eq(shares.id, share.id));
        return c.json({ ok: true });
      })
  );
};

/** What a shared style does. Readable without an account, by whoever has the link. */
export const sharedStyleRoutes = ({ styles }: Services) =>
  new Hono<AppEnv>().get("/:id", async (c) => {
    const style = await styles.shared(c.req.param("id"));
    const values = effective(style);
    c.header("cache-control", "no-store");
    return c.json({
      name: style.name,
      values,
      /** Values that few pictures show. */
      guesses: Object.keys(style.measured),
      fields: FIELD_LIST.filter(({ key }) => key in values),
    });
  });
