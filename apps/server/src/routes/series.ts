import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { MAX_SEASON } from "../series/store.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const name = z.string().trim().min(1).max(200);
const season = z.number().int().min(1).max(MAX_SEASON);

// A key for one project has none of these: every episode is another project.

/** Part of `/projects`: the series in one. */
export const projectSeriesRoutes = ({ series }: Services) =>
  new Hono<AppEnv>()
    .get("/:id/series", requireScope("read"), async (c) =>
      c.json(await series.list(c.req.param("id"), c.get("userId"))),
    )
    .post("/:id/series", requireScope("edit"), valid("json", z.strictObject({ name })), async (c) =>
      c.json(
        await series.create(c.req.param("id"), c.get("userId"), c.req.valid("json").name),
        201,
      ),
    );

/** An episode is a project: `/projects` renames, removes, and restores it. */
export const seriesRoutes = ({ series }: Services) =>
  new Hono<AppEnv>()
    .get("/removed", requireScope("read"), async (c) =>
      c.json(await series.listRemoved(c.get("userId"))),
    )
    .get("/:id", requireScope("read"), async (c) =>
      c.json(await series.get(c.req.param("id"), c.get("userId"))),
    )
    .patch("/:id", requireScope("edit"), valid("json", z.strictObject({ name })), async (c) => {
      await series.rename(c.req.param("id"), c.get("userId"), c.req.valid("json").name);
      return c.json({ ok: true });
    })
    .delete("/:id", requireScope("edit"), async (c) => {
      await series.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/restore", requireScope("edit"), async (c) => {
      await series.restore(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post(
      "/:id/episodes",
      requireScope("edit"),
      valid(
        "json",
        z.strictObject({
          name: name.optional(),
          season: season
            .optional()
            .describe("Without it, the last season. A number of its own starts a new season."),
        }),
      ),
      async (c) =>
        c.json(
          await series.addEpisode(c.req.param("id"), c.get("userId"), c.req.valid("json")),
          201,
        ),
    )
    .post(
      "/:id/episodes/:episodeId/move",
      requireScope("edit"),
      valid(
        "json",
        z.strictObject({
          season,
          before: z
            .string()
            .max(64)
            .nullable()
            .describe("The episode of that season that comes after it. null puts it at the end."),
        }),
      ),
      async (c) => {
        const { id, episodeId } = c.req.param();
        await series.move(id, c.get("userId"), episodeId, c.req.valid("json"));
        return c.json({ ok: true });
      },
    );
