import { Hono } from "hono";
import { requireScope } from "../access/scope.ts";
import { importProject, ProjectFile, projectPackage } from "../projects/package.ts";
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
      const zip = await projectPackage(services, project, c.req.raw.signal);
      return c.body(zip.body!, 200, {
        "content-type": "application/zip",
        "content-length": zip.headers.get("content-length")!,
        "content-disposition": contentDisposition(`${project.name}.zip`),
      });
    })
    .post("/import", requireScope("edit"), valid("json", ProjectFile), async (c) =>
      c.json(
        shownProject(await importProject(services, c.get("userId"), c.req.valid("json"))),
        201,
      ),
    );
