import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownJob } from "../shown.ts";
import {
  ClipsRequest,
  estimateClips,
  estimateHighlights,
  estimatePublishText,
  HighlightProjects,
  HighlightsRequest,
  newestClips,
  SMART_EDITS,
  startClips,
  startHighlightProjects,
  startHighlights,
  startPublishText,
  startSmartEdit,
} from "../smart/index.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Publish = z.object({ projectId: z.string().max(64), model: z.string().max(220) });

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
    .get("/clips", requireScope("read"), async (c) =>
      c.json((await newestClips(services, c.get("userId"))).map(shownJob)),
    )
    .post("/clips/estimate", requireScope("read"), valid("json", ClipsRequest), async (c) =>
      c.json(await estimateClips(services, c.get("userId"), c.req.valid("json"))),
    )
    .post("/clips", requireScope(["edit", "generate"]), valid("json", ClipsRequest), async (c) => {
      const job = await startClips(services, c.get("userId"), c.req.valid("json"));
      return c.json(shownJob(job), 202);
    })
    .post(
      "/highlights/estimate",
      requireScope("read", { body: "assetId" }),
      valid("json", HighlightsRequest),
      async (c) => c.json(await estimateHighlights(services, c.get("userId"), c.req.valid("json"))),
    )
    .post(
      "/highlights",
      requireScope("generate", { body: "assetId" }),
      valid("json", HighlightsRequest),
      async (c) => {
        const job = await startHighlights(services, c.get("userId"), c.req.valid("json"));
        return c.json(shownJob(job), 202);
      },
    )
    .post(
      "/highlights/projects",
      requireScope("edit"),
      valid("json", HighlightProjects),
      async (c) => {
        const started = await startHighlightProjects(
          services,
          c.get("userId"),
          c.req.valid("json"),
        );
        return c.json(started.map(shownJob), 202);
      },
    )
    .post(
      "/publish/estimate",
      requireScope("read", { body: "projectId" }),
      valid("json", Publish),
      async (c) =>
        c.json(await estimatePublishText(services, c.get("userId"), c.req.valid("json"))),
    )
    .post(
      "/publish",
      requireScope("generate", { body: "projectId" }),
      valid("json", Publish),
      async (c) => {
        const job = await startPublishText(services, c.get("userId"), c.req.valid("json"));
        return c.json(shownJob(job), 202);
      },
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
