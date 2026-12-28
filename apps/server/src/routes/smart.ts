import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownJob } from "../shown.ts";
import { SMART_EDITS, startSmartEdit } from "../smart/index.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

export const smartRoutes = (services: Services) =>
  new Hono<AppEnv>()
    .get(
      "/",
      requireScope("read", { query: "projectId" }),
      valid("query", z.object({ projectId: z.string().max(64).optional() })),
      (c) =>
        c.json(
          Object.entries(SMART_EDITS).map(([name, { title, description, note, input }]) => ({
            name,
            title,
            description,
            note,
            input: z.toJSONSchema(input, { io: "input" }),
          })),
        ),
    )
    .post(
      "/:name",
      requireScope("edit", { body: "projectId" }),
      valid(
        "json",
        z.object({
          projectId: z.string().max(64),
          input: z.record(z.string(), z.unknown()).default({}),
        }),
      ),
      async (c) => {
        const job = await startSmartEdit(services, c.req.param("name"), {
          ownerId: c.get("userId"),
          ...c.req.valid("json"),
        });
        return c.json(shownJob(job), 202);
      },
    );
