import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import {
  importProject,
  ProjectFile,
  projectFiles,
  projectPackage,
  TextFile,
} from "../projects/package.ts";
import type { Services } from "../services.ts";
import { shownProject } from "../shown.ts";
import { contentDisposition } from "../storage.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Part of `/projects`: taking a project out, and reading one back. */
export const projectFileRoutes = (services: Services) =>
  new Hono<AppEnv>()
    .get("/:id/package", requireScope("export", { param: "id" }), async (c) => {
      const project = await services.projects.get(c.req.param("id"), c.get("userId"));
      const { body, size } = await projectPackage(services, project, c.get("userId"));
      return c.body(body, 200, {
        "content-type": "application/zip",
        "content-length": size,
        "content-disposition": contentDisposition(`${project.name}.zip`),
      });
    })
    .get(
      "/:id/package/:file",
      requireScope("export", { param: "id" }),
      valid("param", z.object({ id: z.string(), file: TextFile })),
      async (c) => {
        const { id, file } = c.req.valid("param");
        const project = await services.projects.get(id, c.get("userId"));
        const { texts } = await projectFiles(services, project, c.get("userId"));
        const ending = file.split(".").pop();
        return c.body(texts[file], 200, {
          "content-type": ending === "fcpxml" ? "application/xml" : "application/json",
          "content-disposition": contentDisposition(`${project.name}.${ending}`),
        });
      },
    )
    .post("/import", requireScope("edit"), valid("json", ProjectFile), async (c) =>
      c.json(
        shownProject(await importProject(services, c.get("userId"), c.req.valid("json"))),
        201,
      ),
    );
