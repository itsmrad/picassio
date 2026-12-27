import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { AppError } from "../errors.ts";
import { captionFile } from "../media/captions.ts";
import { requestExport } from "../media/export.ts";
import { ExportSettings } from "../media/export-settings.ts";
import type { Services } from "../services.ts";
import { contentDisposition } from "../storage.ts";
import type { AppEnv } from "./context.ts";

const optionalMs = z.coerce.number().int().min(0).optional();

/** Part of `/projects`. Cancel and retry are the ones of `/jobs/:id`. */
export const exportRoutes = (services: Services) =>
  new Hono<AppEnv>()
    .post(
      "/:id/exports",
      requireScope("export", { param: "id" }),
      zValidator("json", ExportSettings),
      async (c) => {
        const job = await requestExport(services, {
          projectId: c.req.param("id"),
          ownerId: c.get("userId"),
          settings: c.req.valid("json"),
        });
        return c.json(job, 201);
      },
    )
    .get("/:id/exports", requireScope("read", { param: "id" }), async (c) => {
      const { projects, jobs } = services;
      await projects.get(c.req.param("id"), c.get("userId"));
      const rows = await jobs.list(c.get("userId"), c.req.param("id"), "export");
      return c.json(
        rows.map(({ id, status, progress, message, error, result, payload, ...times }) => ({
          ...{ id, status, progress, message, error },
          settings: payload.settings as ExportSettings,
          assetId: (result?.assetId as string | undefined) ?? null,
          createdAt: times.createdAt,
          finishedAt: times.finishedAt,
        })),
      );
    })
    .get(
      "/:id/captions/:format",
      requireScope("export", { param: "id" }),
      zValidator("param", z.object({ id: z.string(), format: z.enum(["srt", "vtt"]) })),
      zValidator("query", z.object({ startMs: optionalMs, endMs: optionalMs })),
      async (c) => {
        const { id, format } = c.req.valid("param");
        const project = await services.projects.get(id, c.get("userId"));
        const text = captionFile(project.doc, format, c.req.valid("query"));
        if (!text.includes("-->")) {
          throw new AppError(422, "no_captions", "There are no captions here. Add captions first.");
        }
        return c.body(text, 200, {
          "content-type": `${format === "srt" ? "application/x-subrip" : "text/vtt"}; charset=utf-8`,
          "content-disposition": contentDisposition(`${project.name}.${format}`),
        });
      },
    );
