import { CAPTION_LANGUAGES } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { AppError } from "../errors.ts";
import { captionFile } from "../media/captions.ts";
import { requestExport } from "../media/export.ts";
import { ExportSettings } from "../media/export-settings.ts";
import type { Services } from "../services.ts";
import { shownJob } from "../shown.ts";
import {
  estimateTranslation,
  startTranslation,
  Translation,
  TranslationPrice,
} from "../smart/translate.ts";
import { contentDisposition } from "../storage.ts";
import type { AppEnv } from "./context.ts";
import { before, valid } from "./valid.ts";

const optionalMs = z.coerce.number().int().min(0).optional();

/** Part of `/projects`. Cancel and retry are the ones of `/jobs/:id`. */
export const exportRoutes = (services: Services) =>
  new Hono<AppEnv>()
    .post(
      "/:id/exports",
      requireScope("export", { param: "id" }),
      valid("json", ExportSettings),
      async (c) => {
        const job = await requestExport(services, {
          projectId: c.req.param("id"),
          ownerId: c.get("userId"),
          settings: c.req.valid("json"),
        });
        return c.json(shownJob(job), 201);
      },
    )
    .get(
      "/:id/exports",
      requireScope("read", { param: "id" }),
      valid("query", z.object({ before })),
      async (c) => {
        const { projects, jobs } = services;
        const [projectId, userId] = [c.req.param("id"), c.get("userId")];
        await projects.get(projectId, userId);
        const rows = await jobs.list(userId, projectId, "export", c.req.valid("query").before);
        return c.json(
          rows.map(({ id, status, progress, message, error, result, payload, ...times }) => ({
            ...{ id, status, progress, message, error },
            settings: payload.settings as ExportSettings,
            assetId: (result?.assetId as string | undefined) ?? null,
            createdAt: times.createdAt,
            finishedAt: times.finishedAt,
          })),
        );
      },
    )
    .post(
      "/:id/captions/translate/estimate",
      requireScope("read", { param: "id" }),
      valid("json", TranslationPrice),
      async (c) => {
        const userId = c.get("userId");
        const { doc } = await services.projects.get(c.req.param("id"), userId);
        return c.json(await estimateTranslation(services, userId, doc, c.req.valid("json")));
      },
    )
    .post(
      "/:id/captions/translate",
      // It edits the project and costs money, so a key needs both.
      requireScope(["edit", "generate"], { param: "id" }),
      valid("json", Translation),
      async (c) => {
        const input = c.req.valid("json");
        const job = await startTranslation(services, c.get("userId"), c.req.param("id"), input);
        return c.json(shownJob(job), 202);
      },
    )
    .get(
      "/:id/captions/:format",
      requireScope("export", { param: "id" }),
      valid("param", z.object({ id: z.string(), format: z.enum(["srt", "vtt"]) })),
      valid(
        "query",
        z.object({
          ...{ startMs: optionalMs, endMs: optionalMs },
          language: z.enum(CAPTION_LANGUAGES).optional(),
        }),
      ),
      async (c) => {
        const { id, format } = c.req.valid("param");
        const project = await services.projects.get(id, c.get("userId"));
        const query = c.req.valid("query");
        const text = captionFile(project.doc, format, query);
        if (!text.includes("-->")) {
          throw new AppError(422, "no_captions", "There are no captions here. Add captions first.");
        }
        return c.body(text, 200, {
          "content-type": `${format === "srt" ? "application/x-subrip" : "text/vtt"}; charset=utf-8`,
          "content-disposition": contentDisposition(
            [project.name, query.language, format].filter(Boolean).join("."),
          ),
        });
      },
    );
