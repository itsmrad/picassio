import { Hono } from "hono";
import { z } from "zod";
import type { Services } from "../services.ts";
import {
  HighlightProjects,
  SMART_EDITS,
  startHighlightProjects,
  startHighlights,
  startSmartEdit,
} from "../smart/index.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

export const smartRoutes = (services: Services) =>
  new Hono<AppEnv>()
    .get("/", (c) =>
      c.json(
        Object.entries(SMART_EDITS).map(([name, { title, description, input }]) => ({
          name,
          title,
          description,
          input: z.toJSONSchema(input, { io: "input" }),
        })),
      ),
    )
    .post("/highlights", valid("json", z.object({ assetId: z.string().max(64) })), async (c) => {
      const { assetId } = c.req.valid("json");
      return c.json(await startHighlights(services, { ownerId: c.get("userId"), assetId }), 202);
    })
    .post("/highlights/projects", valid("json", HighlightProjects), async (c) =>
      c.json(await startHighlightProjects(services, c.get("userId"), c.req.valid("json")), 202),
    )
    .post(
      "/:name",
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
        return c.json(job, 202);
      },
    );
