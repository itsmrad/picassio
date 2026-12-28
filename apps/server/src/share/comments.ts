import { newId } from "@picassio/core";
import { and, eq, isNull, not } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type Limits, network, tooMany } from "../access/limits.ts";
import { isThere } from "../access/project.ts";
import { assets, comments, projects, shares } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { AppEnv } from "../routes/context.ts";
import { valid } from "../routes/valid.ts";
import type { Services } from "../services.ts";
import { takesComments } from "./comment-form.ts";
import { hidden } from "./reports.ts";

/** Anyone with a link can write, so these are tight. A link keeps no more than `EVER`. */
const TEN_MINUTES = 600_000;
const PER_ADDRESS = 20;
const PER_LINK = 40;
const EVER = 200;

const Words = z.object({
  name: z.string().trim().min(1).max(60),
  text: z.string().trim().min(1).max(1000),
  atMs: z.number().int().min(0).max(2_147_483_647),
});

/** Takes comments from people without an account, when the owner allows it for the link. */
export const linkComments = (
  { database: { db }, events }: Pick<Services, "database" | "events">,
  limits: Limits,
  addressOf: (c: Context) => string,
) =>
  // Only as JSON, which a page of someone else cannot send here.
  new Hono<AppEnv>().post("/:id/comments", valid("json", Words), async (c) => {
    const hold = (name: string, most: number) => {
      const seconds = limits.take(name, most, TEN_MINUTES);
      if (!seconds) return;
      c.header("retry-after", String(seconds));
      throw tooMany(seconds);
    };
    hold(`comment:${network(addressOf(c))}`, PER_ADDRESS);
    const id = c.req.param("id");
    const { name, text, atMs } = c.req.valid("json");
    await db.transaction(async (tx) => {
      // Locked, so that nothing arrives after the owner has said no or removed the link.
      const [found] = await tx
        .select({
          allowed: shares.comments,
          asset: assets,
          project: { id: projects.id, ownerId: projects.ownerId },
        })
        .from(shares)
        .innerJoin(assets, eq(assets.id, shares.assetId))
        .innerJoin(projects, eq(projects.id, assets.projectId))
        .where(and(eq(shares.id, id), isNull(assets.deletedAt), isThere(projects.id), not(hidden)))
        .for("update", { of: shares });
      if (!found) throw notFound("This video");
      if (!found.allowed || !takesComments(found.asset)) {
        throw new AppError(409, "no_comments", "This video does not take comments now.");
      }
      hold(`comment:${id}`, PER_LINK);
      if ((await tx.$count(comments, eq(comments.shareId, id))) >= EVER) {
        throw new AppError(
          409,
          "too_many_comments",
          "This video has all the comments it can take.",
        );
      }
      const { asset, project } = found;
      const { startMs = 0 } = (asset.generation?.export ?? {}) as { startMs?: number };
      await tx.insert(comments).values({
        ...{ id: newId("cmt"), projectId: project.id, shareId: id, name, text },
        atMs: startMs + Math.min(atMs, asset.durationMs ?? 0),
      });
      const about = { ownerId: project.ownerId, projectId: project.id };
      await events.publish({ ...about, type: "comments", data: {} }, tx);
    });
    return c.json({ ok: true }, 201);
  });
